package jobs

import (
	"context"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/sync/errgroup"
)

type salaryInsightsQuerier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
	QueryRow(context.Context, string, ...any) pgx.Row
}

// SalaryInsights fans out independent analytics queries concurrently. Market
// stats tolerate tiny cross-query skew better than a 5–7s serial round-trip.
// It searches titles live; the page is served from SalaryInsightsSnapshot.
func (r *Repository) SalaryInsights(ctx context.Context, filter SalaryInsightsFilter) (SalaryInsights, error) {
	return r.salaryInsightsParallel(ctx, r.db.Pool(), filter, nil)
}

// SalaryInsightsSnapshot computes one market's default page plus its full
// title index (TitleQuery is ignored): the same figures SalaryInsights gives,
// with every title group kept so searches never rerun the aggregation.
func (r *Repository) SalaryInsightsSnapshot(
	ctx context.Context,
	filter SalaryInsightsFilter,
) (salaryInsightsSnapshot, error) {
	filter.TitleQuery = ""
	index := []SalaryTitleInsight{}
	insights, err := r.salaryInsightsParallel(ctx, r.db.Pool(), filter, &index)
	if err != nil {
		return salaryInsightsSnapshot{}, err
	}
	return salaryInsightsSnapshot{Insights: insights, TitleIndex: index}, nil
}

// salaryInsightsParallel computes the page. With titleIndex set it reads every
// title group into it and derives the default title list from that index;
// otherwise it runs the live title query for filter.TitleQuery.
func (r *Repository) salaryInsightsParallel(
	ctx context.Context,
	q salaryInsightsQuerier,
	filter SalaryInsightsFilter,
	titleIndex *[]SalaryTitleInsight,
) (SalaryInsights, error) {
	filter.Country = strings.TrimSpace(filter.Country)
	filter.Currency = strings.ToUpper(strings.TrimSpace(filter.Currency))
	filter.TitleQuery = strings.TrimSpace(filter.TitleQuery)
	filter.Role = strings.TrimSpace(filter.Role)
	if filter.Currency == "" {
		filter.Currency = "USD"
	}
	if !validSalaryInsightsWindow(filter.WindowDays) {
		filter.WindowDays = defaultSalaryInsightsWindow
	}
	var generatedAt time.Time
	if err := q.QueryRow(ctx, "select clock_timestamp()").Scan(&generatedAt); err != nil {
		return SalaryInsights{}, fmt.Errorf("salary insights snapshot time: %w", err)
	}
	generatedAt = generatedAt.UTC()
	out := SalaryInsights{
		GeneratedAt:  generatedAt,
		Country:      filter.Country,
		Currency:     filter.Currency,
		WindowDays:   filter.WindowDays,
		Role:         filter.Role,
		Titles:       []SalaryTitleInsight{},
		Distribution: []SalaryDistributionBucket{},
		History:      []SalaryHistoryPoint{},
		WorkModes:    []SalaryDimensionInsight{},
		Seniority:    []SalaryDimensionInsight{},
		Methodology:  salaryInsightsMethodology(),
		Preview:      false,
	}

	var (
		total, disclosed, excludedCount, sampleSize, companyCount int64
		p10, p25, median, p75, p90                                pgtype.Int8
		baselineSamples, baselineCompanies                        int64
		baselineMedian                                            pgtype.Int8
		titles                                                    []SalaryTitleInsight
		distribution                                              []SalaryDistributionBucket
		history                                                   []SalaryHistoryPoint
		currencies                                                []SalaryCurrencyCount
		workModes                                                 []SalaryDimensionInsight
		seniority                                                 []SalaryDimensionInsight
	)

	g, gctx := errgroup.WithContext(ctx)
	g.Go(func() error {
		err := q.QueryRow(
			gctx, withSalaryRoleParam(salaryOverviewQuery, 5),
			generatedAt, filter.Country, filter.Currency, filter.WindowDays, filter.Role,
		).Scan(
			&total, &disclosed, &excludedCount, &sampleSize, &companyCount,
			&p10, &p25, &median, &p75, &p90,
		)
		if err != nil {
			return fmt.Errorf("salary insights overview: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		err := q.QueryRow(
			gctx, withSalaryRoleParam(salaryBaselineQuery, 5),
			generatedAt, filter.Country, filter.Currency, filter.WindowDays, filter.Role,
		).Scan(&baselineSamples, &baselineCompanies, &baselineMedian)
		if err != nil {
			return fmt.Errorf("salary insights baseline: %w", err)
		}
		return nil
	})
	g.Go(func() error {
		if titleIndex != nil {
			rows, err := r.listSalaryTitleIndex(gctx, q, generatedAt, filter)
			if err != nil {
				return err
			}
			*titleIndex = rows
			titles = defaultSalaryTitles(rows)
			return nil
		}
		rows, err := r.listSalaryTitleInsights(gctx, q, generatedAt, filter)
		if err != nil {
			return err
		}
		titles = rows
		return nil
	})
	g.Go(func() error {
		rows, err := r.listSalaryDistribution(gctx, q, generatedAt, filter)
		if err != nil {
			return err
		}
		distribution = rows
		return nil
	})
	g.Go(func() error {
		rows, err := r.listSalaryHistory(gctx, q, generatedAt, filter)
		if err != nil {
			return err
		}
		history = rows
		return nil
	})
	g.Go(func() error {
		rows, err := r.listSalaryDimensions(
			gctx, q, generatedAt, filter,
			"replace(coalesce(nullif(work_mode, ''), 'unspecified'), '_', '-')",
			"initcap(replace(coalesce(nullif(work_mode, ''), 'unspecified'), '_', ' '))",
		)
		if err != nil {
			return fmt.Errorf("salary insights work modes: %w", err)
		}
		workModes = rows
		return nil
	})
	g.Go(func() error {
		rows, err := r.listSalaryDimensions(
			gctx, q, generatedAt, filter,
			"coalesce(nullif(lower(btrim(seniority)), ''), 'unspecified')",
			"initcap(coalesce(nullif(btrim(seniority), ''), 'Unspecified'))",
		)
		if err != nil {
			return fmt.Errorf("salary insights seniority: %w", err)
		}
		seniority = rows
		return nil
	})
	g.Go(func() error {
		rows, err := q.Query(
			gctx, withSalaryRoleParam(salaryCurrenciesQuery, 4),
			generatedAt, filter.Country, filter.WindowDays, filter.Role,
		)
		if err != nil {
			return fmt.Errorf("salary insights currencies: %w", err)
		}
		defer rows.Close()
		for rows.Next() {
			var item SalaryCurrencyCount
			var count int64
			if err := rows.Scan(&item.Code, &count); err != nil {
				return fmt.Errorf("salary insights currency row: %w", err)
			}
			item.Count = int(count)
			currencies = append(currencies, item)
		}
		return rows.Err()
	})
	if err := g.Wait(); err != nil {
		return SalaryInsights{}, err
	}
	out.Currencies = currencies

	out.Total = int(total)
	out.Disclosed = int(disclosed)
	out.ExcludedCount = int(excludedCount)
	out.SampleSize = int(sampleSize)
	out.CompanyCount = int(companyCount)
	if total > 0 {
		out.Coverage = math.Round(float64(disclosed)*1000/float64(total)) / 10
	}
	out.P10 = salaryIntPointer(p10)
	out.P25 = salaryIntPointer(p25)
	out.Median = salaryIntPointer(median)
	out.P75 = salaryIntPointer(p75)
	out.P90 = salaryIntPointer(p90)
	if sampleSize >= minSalaryInsightSamples && companyCount >= minSalaryInsightCompanies &&
		baselineSamples >= minSalaryInsightSamples && baselineCompanies >= minSalaryInsightCompanies {
		out.ChangePercent90d = salaryPercentChange(out.Median, salaryIntPointer(baselineMedian))
	}
	out.Titles = titles
	if sampleSize >= minSalaryInsightSamples && companyCount >= minSalaryInsightCompanies {
		out.Distribution = distribution
	}
	out.History = history
	out.WorkModes = workModes
	out.Seniority = seniority
	return out, nil
}

func (r *Repository) listSalaryTitleInsights(
	ctx context.Context,
	q salaryInsightsQuerier,
	generatedAt time.Time,
	filter SalaryInsightsFilter,
) ([]SalaryTitleInsight, error) {
	rows, err := q.Query(
		ctx, withSalaryRoleParam(salaryTitlesQuery, 6),
		generatedAt, filter.Country, filter.Currency, filter.WindowDays, filter.TitleQuery, filter.Role,
	)
	if err != nil {
		return nil, fmt.Errorf("salary insights titles: %w", err)
	}
	return scanSalaryTitleRows(rows)
}

func (r *Repository) listSalaryTitleIndex(
	ctx context.Context,
	q salaryInsightsQuerier,
	generatedAt time.Time,
	filter SalaryInsightsFilter,
) ([]SalaryTitleInsight, error) {
	rows, err := q.Query(
		ctx, withSalaryRoleParam(salaryTitleIndexQuery, 5),
		generatedAt, filter.Country, filter.Currency, filter.WindowDays, filter.Role,
	)
	if err != nil {
		return nil, fmt.Errorf("salary insights title index: %w", err)
	}
	return scanSalaryTitleRows(rows)
}

func scanSalaryTitleRows(rows pgx.Rows) ([]SalaryTitleInsight, error) {
	defer rows.Close()
	out := make([]SalaryTitleInsight, 0)
	for rows.Next() {
		var item SalaryTitleInsight
		var sampleSize, companyCount, excludedCount, openJobs, newJobs int64
		var p10, p25, median, p75, p90 pgtype.Int8
		var change pgtype.Float8
		if err := rows.Scan(
			&item.Key, &item.Label, &sampleSize, &companyCount,
			&excludedCount, &p10, &p25, &median, &p75, &p90,
			&change, &openJobs, &newJobs,
		); err != nil {
			return nil, fmt.Errorf("salary insights title row: %w", err)
		}
		item.SampleSize = int(sampleSize)
		item.CompanyCount = int(companyCount)
		item.ExcludedCount = int(excludedCount)
		item.P10 = salaryIntPointer(p10)
		item.P25 = salaryIntPointer(p25)
		item.Median = salaryIntPointer(median)
		item.P75 = salaryIntPointer(p75)
		item.P90 = salaryIntPointer(p90)
		item.Confidence = salaryConfidence(item.SampleSize, item.CompanyCount)
		item.ChangePercent90d = salaryFloatPointer(change)
		item.OpenJobs = int(openJobs)
		item.NewJobs30d = int(newJobs)
		item.RoleCategory = servedRoleCategory("", item.Label, "")
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("salary insights titles: %w", err)
	}
	return out, nil
}

// defaultSalaryTitles is the unsearched title list: the first
// salaryTitleListLimit groups of the index that clear the publication bar,
// in index order (the live query's order).
func defaultSalaryTitles(index []SalaryTitleInsight) []SalaryTitleInsight {
	out := make([]SalaryTitleInsight, 0, min(len(index), salaryTitleListLimit))
	for _, row := range index {
		if len(out) == salaryTitleListLimit {
			break
		}
		if row.SampleSize >= minSalaryInsightSamples && row.CompanyCount >= minSalaryInsightCompanies {
			out = append(out, row)
		}
	}
	return out
}

// searchSalaryTitles answers a title search from a snapshot's index: groups
// whose key contains the query (normalized the way keys are), in index order,
// up to salaryTitleListLimit, and how many groups matched in all. A query with
// no letters or digits left after normalizing matches nothing.
func searchSalaryTitles(index []SalaryTitleInsight, query string) ([]SalaryTitleInsight, int) {
	needle := salaryTitleSearchKey(query)
	out := make([]SalaryTitleInsight, 0)
	if needle == "" {
		return out, 0
	}
	matches := 0
	for _, row := range index {
		if !strings.Contains(row.Key, needle) {
			continue
		}
		matches++
		if len(out) < salaryTitleListLimit {
			out = append(out, row)
		}
	}
	return out, matches
}

// salaryTitleSearchKey normalizes a search the way linear_job.job_salary_title_key
// normalizes titles: lower case, every run of characters other than letters,
// digits and "+#./" collapsed to one space, trimmed. A query found in a posted
// title is therefore always found in that title's key, and "front-end" finds
// "Front End Engineer".
func salaryTitleSearchKey(query string) string {
	var b strings.Builder
	gap := false
	for _, ch := range strings.ToLower(strings.TrimSpace(query)) {
		if unicode.IsLetter(ch) || unicode.IsDigit(ch) || strings.ContainsRune("+#./", ch) {
			if gap && b.Len() > 0 {
				b.WriteByte(' ')
			}
			gap = false
			b.WriteRune(ch)
			continue
		}
		gap = true
	}
	return b.String()
}

func (r *Repository) listSalaryDistribution(
	ctx context.Context,
	q salaryInsightsQuerier,
	generatedAt time.Time,
	filter SalaryInsightsFilter,
) ([]SalaryDistributionBucket, error) {
	rows, err := q.Query(
		ctx, withSalaryRoleParam(salaryDistributionQuery, 5),
		generatedAt, filter.Country, filter.Currency, filter.WindowDays, filter.Role,
	)
	if err != nil {
		return nil, fmt.Errorf("salary insights distribution: %w", err)
	}
	defer rows.Close()
	out := make([]SalaryDistributionBucket, 0, 8)
	for rows.Next() {
		var bucket int32
		var lower, upper, count int64
		var percentage float64
		if err := rows.Scan(&bucket, &lower, &upper, &count, &percentage); err != nil {
			return nil, fmt.Errorf("salary insights distribution row: %w", err)
		}
		out = append(out, SalaryDistributionBucket{
			Key:        fmt.Sprintf("%d", bucket),
			Label:      fmt.Sprintf("%d–%d", lower, upper),
			Lower:      int(lower),
			Upper:      int(upper),
			Count:      int(count),
			Percentage: percentage,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("salary insights distribution: %w", err)
	}
	return out, nil
}

func (r *Repository) listSalaryHistory(
	ctx context.Context,
	q salaryInsightsQuerier,
	generatedAt time.Time,
	filter SalaryInsightsFilter,
) ([]SalaryHistoryPoint, error) {
	stepDays := 7
	if filter.WindowDays <= 90 {
		stepDays = 1
	}
	rows, err := q.Query(
		ctx, withSalaryRoleParam(salaryHistoryQuery, 6),
		generatedAt, filter.Country, filter.Currency, filter.WindowDays, stepDays, filter.Role,
	)
	if err != nil {
		return nil, fmt.Errorf("salary insights history: %w", err)
	}
	defer rows.Close()
	out := make([]SalaryHistoryPoint, 0, filter.WindowDays/stepDays+1)
	for rows.Next() {
		var item SalaryHistoryPoint
		var sampleSize, companyCount int64
		var p25, median, p75 pgtype.Int8
		if err := rows.Scan(
			&item.Date, &sampleSize, &companyCount, &p25, &median, &p75,
		); err != nil {
			return nil, fmt.Errorf("salary insights history row: %w", err)
		}
		item.SampleSize = int(sampleSize)
		item.CompanyCount = int(companyCount)
		item.P25 = salaryIntPointer(p25)
		item.Median = salaryIntPointer(median)
		item.P75 = salaryIntPointer(p75)
		item.Confidence = salaryConfidence(item.SampleSize, item.CompanyCount)
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("salary insights history: %w", err)
	}
	return out, nil
}

func (r *Repository) listSalaryDimensions(
	ctx context.Context,
	q salaryInsightsQuerier,
	generatedAt time.Time,
	filter SalaryInsightsFilter,
	keyExpression, labelExpression string,
) ([]SalaryDimensionInsight, error) {
	query := fmt.Sprintf(salaryDimensionQueryTemplate, keyExpression, labelExpression)
	rows, err := q.Query(
		ctx, withSalaryRoleParam(query, 5),
		generatedAt, filter.Country, filter.Currency, filter.WindowDays, filter.Role,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]SalaryDimensionInsight, 0)
	for rows.Next() {
		var item SalaryDimensionInsight
		var sampleSize, companyCount int64
		var p25, median, p75 pgtype.Int8
		if err := rows.Scan(
			&item.Key, &item.Label, &sampleSize, &companyCount, &p25, &median, &p75,
		); err != nil {
			return nil, err
		}
		item.SampleSize = int(sampleSize)
		item.CompanyCount = int(companyCount)
		item.P25 = salaryIntPointer(p25)
		item.Median = salaryIntPointer(median)
		item.P75 = salaryIntPointer(p75)
		item.Confidence = salaryConfidence(item.SampleSize, item.CompanyCount)
		out = append(out, item)
	}
	return out, rows.Err()
}

func validSalaryInsightsWindow(days int) bool {
	switch days {
	case 30, 90, 180, 365:
		return true
	default:
		return false
	}
}

func salaryIntPointer(value pgtype.Int8) *int {
	if !value.Valid {
		return nil
	}
	n := int(value.Int64)
	return &n
}

func salaryFloatPointer(value pgtype.Float8) *float64 {
	if !value.Valid {
		return nil
	}
	n := math.Round(value.Float64*10) / 10
	return &n
}

func salaryPercentChange(current, previous *int) *float64 {
	if current == nil || previous == nil || *previous <= 0 {
		return nil
	}
	change := math.Round((float64(*current-*previous)/float64(*previous))*1000) / 10
	return &change
}
