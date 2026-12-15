package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgxpool"
)

type salaryInsightsTestStore struct {
	Store
	filter SalaryInsightsFilter
	calls  int
	index  []SalaryTitleInsight
}

func (s *salaryInsightsTestStore) SalaryInsightsSnapshot(
	_ context.Context,
	filter SalaryInsightsFilter,
) (salaryInsightsSnapshot, error) {
	s.calls++
	s.filter = filter
	return salaryInsightsSnapshot{
		Insights: SalaryInsights{
			GeneratedAt: time.Now().UTC(),
			Country:     filter.Country,
			Currency:    filter.Currency,
			WindowDays:  filter.WindowDays,
			Total:       20,
			Disclosed:   10,
			Coverage:    50,
			Titles:      defaultSalaryTitles(s.index),
			Preview:     false,
		},
		TitleIndex: s.index,
	}, nil
}

func TestSalaryInsightsHandlerDefaultsAndStableEnvelope(t *testing.T) {
	store := &salaryInsightsTestStore{}
	handler := newTestHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	handler.Register(mux)

	request := httptest.NewRequest(
		http.MethodGet,
		"/api/jobs/salary-insights?country=United%20States&titleQuery=%20Staff%20Engineer%20",
		nil,
	)
	response := httptest.NewRecorder()
	mux.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
	}
	// The market is computed once without the search; the search is answered
	// from its title index.
	if store.filter.Country != "United States" ||
		store.filter.Currency != "USD" ||
		store.filter.WindowDays != defaultSalaryInsightsWindow ||
		store.filter.TitleQuery != "" {
		t.Fatalf("filter = %#v", store.filter)
	}
	if got := response.Header().Get("Cache-Control"); got != "public, max-age=300, stale-while-revalidate=3600" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var body map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{
		"generatedAt", "country", "currency", "windowDays", "total", "disclosed",
		"excludedCount", "coverage", "p10", "p25", "median", "p75", "p90", "changePercent90d",
		"titles", "distribution", "history", "workModes", "seniority",
		"methodology", "preview", "titleQuery",
	} {
		if _, ok := body[key]; !ok {
			t.Errorf("response is missing %q", key)
		}
	}
	for _, key := range []string{"titles", "distribution", "history", "workModes", "seniority"} {
		if rows, ok := body[key].([]any); !ok || rows == nil {
			t.Errorf("%s = %#v, want an array", key, body[key])
		}
	}
	if preview, ok := body["preview"].(bool); !ok || preview {
		t.Fatalf("preview = %#v, want false", body["preview"])
	}
	if body["titleQuery"] != "Staff Engineer" {
		t.Fatalf("titleQuery = %#v, want the trimmed search", body["titleQuery"])
	}
	if _, ok := body["stale"]; ok {
		t.Fatalf("a fresh snapshot must not be marked stale: %#v", body["stale"])
	}
}

func TestSalaryInsightsHandlerAcceptsGlobalCurrencies(t *testing.T) {
	for _, currency := range []string{"NGN", "PKR", "CNY", "KRW", "SAR"} {
		t.Run(currency, func(t *testing.T) {
			store := &salaryInsightsTestStore{}
			handler := newTestHandler(store, nil, nil, nil, nil, nil)
			mux := http.NewServeMux()
			handler.Register(mux)
			response := httptest.NewRecorder()
			path := "/api/jobs/salary-insights?currency=" + strings.ToLower(currency)
			mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))

			if response.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
			}
			if store.calls != 1 || store.filter.Currency != currency {
				t.Fatalf("store calls = %d, currency = %q", store.calls, store.filter.Currency)
			}
		})
	}
}

func TestSalaryInsightsHandlerRejectsInvalidFilters(t *testing.T) {
	for _, path := range []string{
		"/api/jobs/salary-insights?currency=US",
		"/api/jobs/salary-insights?currency=U1D",
		"/api/jobs/salary-insights?windowDays=60",
		"/api/jobs/salary-insights?windowDays=nope",
		"/api/jobs/salary-insights?titleQuery=" + strings.Repeat("a", maxSalaryTitleQueryLength+1),
		"/api/jobs/salary-insights?country=" + strings.Repeat("a", maxSalaryCountryLength+1),
		"/api/jobs/salary-insights?role=plumbing",
	} {
		t.Run(path, func(t *testing.T) {
			store := &salaryInsightsTestStore{}
			handler := newTestHandler(store, nil, nil, nil, nil, nil)
			mux := http.NewServeMux()
			handler.Register(mux)
			response := httptest.NewRecorder()
			mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, body = %s", response.Code, response.Body.String())
			}
			if store.calls != 0 {
				t.Fatalf("store calls = %d, want 0", store.calls)
			}
		})
	}
}

func TestSalaryInsightConfidenceAndChange(t *testing.T) {
	tests := []struct {
		samples, companies int
		want               string
	}{
		{4, 20, "insufficient"},
		{9, 2, "low"},
		{20, 4, "medium"},
		{40, 10, "high"},
	}
	for _, test := range tests {
		if got := salaryConfidence(test.samples, test.companies); got != test.want {
			t.Errorf("salaryConfidence(%d, %d) = %q, want %q", test.samples, test.companies, got, test.want)
		}
	}
	current, previous := 110, 100
	change := salaryPercentChange(&current, &previous)
	if change == nil || *change != 10 {
		t.Fatalf("salaryPercentChange() = %v, want 10", change)
	}
	if salaryPercentChange(&current, nil) != nil {
		t.Fatal("salaryPercentChange must suppress a missing baseline")
	}
}

func TestSalaryInsightsHandlerCachesAndIgnoresCanceledClients(t *testing.T) {
	store := &salaryInsightsTestStore{}
	handler := newTestHandler(store, nil, nil, nil, nil, nil)
	mux := http.NewServeMux()
	handler.Register(mux)

	first := httptest.NewRecorder()
	mux.ServeHTTP(first, httptest.NewRequest(http.MethodGet, "/api/jobs/salary-insights?country=United%20States", nil))
	if first.Code != http.StatusOK {
		t.Fatalf("first status = %d, body = %s", first.Code, first.Body.String())
	}
	if store.calls != 1 {
		t.Fatalf("store calls after first = %d, want 1", store.calls)
	}

	second := httptest.NewRecorder()
	mux.ServeHTTP(second, httptest.NewRequest(http.MethodGet, "/api/jobs/salary-insights?country=United%20States", nil))
	if second.Code != http.StatusOK {
		t.Fatalf("second status = %d, body = %s", second.Code, second.Body.String())
	}
	if store.calls != 1 {
		t.Fatalf("store calls after cached hit = %d, want 1", store.calls)
	}
	if got := second.Header().Get("Cache-Control"); got != salaryInsightsCacheControl {
		t.Fatalf("Cache-Control = %q", got)
	}

	slow := &salaryInsightsSlowCancelStore{delay: 30 * time.Millisecond}
	handler = newTestHandler(slow, nil, nil, nil, nil, nil)
	mux = http.NewServeMux()
	handler.Register(mux)
	ctx, cancel := context.WithCancel(context.Background())
	req := httptest.NewRequestWithContext(ctx, http.MethodGet, "/api/jobs/salary-insights?country=Canada", nil)
	cancel()
	canceled := httptest.NewRecorder()
	mux.ServeHTTP(canceled, req)
	if canceled.Code != http.StatusOK && canceled.Body.Len() != 0 {
		// Handler should either finish from singleflight or exit quietly without a 500.
		if canceled.Code == http.StatusInternalServerError {
			t.Fatalf("canceled client returned 500: %s", canceled.Body.String())
		}
	}
}

type salaryInsightsSlowCancelStore struct {
	Store
	delay time.Duration
}

func (s *salaryInsightsSlowCancelStore) SalaryInsightsSnapshot(
	ctx context.Context,
	filter SalaryInsightsFilter,
) (salaryInsightsSnapshot, error) {
	select {
	case <-ctx.Done():
		return salaryInsightsSnapshot{}, ctx.Err()
	case <-time.After(s.delay):
		return salaryInsightsSnapshot{Insights: SalaryInsights{
			GeneratedAt: time.Now().UTC(),
			Country:     filter.Country,
			Currency:    filter.Currency,
			WindowDays:  filter.WindowDays,
			Preview:     false,
		}}, nil
	}
}

func TestSalaryAnalyticsSQLIsDisclosureOnlyAndCurrencyScoped(t *testing.T) {
	for name, query := range map[string]string{
		"overview":     salaryOverviewQuery,
		"baseline":     salaryBaselineQuery,
		"titles":       salaryTitlesQuery,
		"title index":  salaryTitleIndexQuery,
		"distribution": salaryDistributionQuery,
		"history":      salaryHistoryQuery,
	} {
		t.Run(name, func(t *testing.T) {
			currencyFragment := "salary_currency = $3::text"
			if name == "baseline" || name == "history" {
				currencyFragment = "h.annual_currency = $3::text"
			}
			for _, fragment := range []string{currencyFragment, "percentile_cont"} {
				if !strings.Contains(query, fragment) {
					t.Errorf("%s query is missing %q", name, fragment)
				}
			}
			if strings.Contains(query, "salary_estimate") {
				t.Fatalf("%s query includes salary estimates", name)
			}
		})
	}
	if !strings.Contains(salaryDistributionQuery, "percentile_cont(0.10)") ||
		!strings.Contains(salaryDistributionQuery, "percentile_cont(0.90)") {
		t.Fatal("distribution must derive central bins from P10/P90")
	}
	// Point-in-time history keeps every write, private clips included: each
	// read of it must keep to public canonical postings like the live cohort.
	for name, query := range map[string]string{
		"baseline":    salaryBaselineQuery,
		"titles":      salaryTitlesQuery,
		"title index": salaryTitleIndexQuery,
		"history":     salaryHistoryQuery,
	} {
		for _, fragment := range []string{
			"join linear_job.jobtrace_jobs hj on hj.id = h.job_id",
			"hj.owner_profile_id is null",
			"hj.is_canonical",
		} {
			if !strings.Contains(query, fragment) {
				t.Errorf("%s history read is missing %q", name, fragment)
			}
		}
	}
	for name, query := range map[string]string{
		"current":     salaryCurrentBaseCTE,
		"baseline":    salaryBaselineQuery,
		"titles":      salaryTitlesQuery,
		"title index": salaryTitleIndexQuery,
		"history":     salaryHistoryQuery,
	} {
		for _, fragment := range []string{"ln(", "mad_log", "0.6744897501960817", "> 3.5", "having count(*) >= 20"} {
			if !strings.Contains(query, fragment) {
				t.Errorf("%s query is missing robust outlier fragment %q", name, fragment)
			}
		}
	}
	if !strings.Contains(salaryTitlesQuery, "matched_title_keys") ||
		!strings.Contains(salaryTitlesQuery, "position(lower($5::text)") {
		t.Fatal("title query must filter matched title groups server-side")
	}
	for name, query := range map[string]string{
		"overview":     salaryOverviewQuery,
		"baseline":     salaryBaselineQuery,
		"distribution": salaryDistributionQuery,
		"history":      salaryHistoryQuery,
		"dimensions":   salaryDimensionQueryTemplate,
	} {
		if strings.Contains(query, "matched_title_keys") {
			t.Errorf("%s query must not be filtered by titleQuery", name)
		}
	}
	if strings.Contains(salaryTitleIndexQuery, "matched_title_keys") || strings.Contains(salaryTitleIndexQuery, "limit") {
		t.Fatal("the title index must hold every title group, unfiltered and unlimited")
	}
	for name, query := range map[string]string{
		"overview":     salaryOverviewQuery,
		"titles":       salaryTitlesQuery,
		"title index":  salaryTitleIndexQuery,
		"distribution": salaryDistributionQuery,
	} {
		if strings.Contains(query, "job_salary_work_mode") || strings.Contains(query, "j.description") {
			t.Errorf("%s query must not scan posting descriptions for work mode", name)
		}
	}
	if !strings.Contains(salaryDimensionQueryTemplate, "job_salary_work_mode") ||
		!strings.Contains(salaryDimensionQueryTemplate, "dimension_source") {
		t.Fatal("dimension query must derive work mode only for disclosed salary rows")
	}
}

func TestSalaryInsightsRepositoryIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}

	suffix := strconv.FormatInt(time.Now().UnixNano(), 10)
	companyIDs := make([]string, 2)
	for i := range companyIDs {
		err := pool.QueryRow(ctx, `
			insert into linear_job.jobtrace_companies(
			  name, slug, ats_provider, board_token, poll_enabled
			) values ($1, $2, 'manual', $2, false)
			returning id::text`,
			"Salary Test "+strconv.Itoa(i+1), "salary-test-"+suffix+"-"+strconv.Itoa(i+1),
		).Scan(&companyIDs[i])
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			`delete from linear_job.jobtrace_salary_history where company_id = any($1::uuid[])`,
			companyIDs)
		_, _ = pool.Exec(context.Background(),
			`delete from linear_job.jobtrace_companies where id = any($1::uuid[])`,
			companyIDs)
		pool.Close()
	})
	for i := 0; i < 6; i++ {
		minimum := 100000 + i*10000
		_, err := pool.Exec(ctx, `
			insert into linear_job.jobtrace_jobs(
			  company_id, external_id, title, location, remote, department,
			  salary_min, salary_max, salary_currency, work_mode, status,
			  posted_at, first_seen_at, last_seen_at, last_changed_at
			) values (
			  $1::uuid, $2, 'Backend Engineer', 'Austin, TX', false, 'Engineering',
			  $3, $4, 'USD', 'on_site', 'active', now(), now(), now(), now()
			)`,
			companyIDs[i%len(companyIDs)], "salary-job-"+suffix+"-"+strconv.Itoa(i),
			minimum, minimum+20000,
		)
		if err != nil {
			t.Fatal(err)
		}
	}

	repository := NewRepository(database.NewDB(pool))
	insights, err := repository.SalaryInsights(ctx, SalaryInsightsFilter{
		Country: "United States", Currency: "USD", WindowDays: 180,
	})
	if err != nil {
		t.Fatal(err)
	}
	if insights.Total != 6 || insights.Disclosed != 6 || insights.Median == nil {
		t.Fatalf("overview = total %d disclosed %d median %v", insights.Total, insights.Disclosed, insights.Median)
	}
	if len(insights.Titles) != 1 || insights.Titles[0].Key != "backend engineer" {
		t.Fatalf("titles = %#v", insights.Titles)
	}
	if len(insights.Distribution) == 0 || len(insights.WorkModes) != 1 ||
		insights.WorkModes[0].Key != "unspecified" {
		t.Fatalf("distribution/work modes = %#v / %#v", insights.Distribution, insights.WorkModes)
	}
	if len(insights.Seniority) != 1 || insights.Seniority[0].Key != "unspecified" {
		t.Fatalf("seniority = %#v", insights.Seniority)
	}

	_, err = pool.Exec(ctx, `
		insert into linear_job.jobtrace_jobs(
		  company_id, external_id, title, location, remote, department,
		  salary_min, salary_max, salary_currency, work_mode, status,
		  posted_at, first_seen_at, last_seen_at, last_changed_at
		) values (
		  $1::uuid, $2, 'Staff Platform Engineer', 'Austin, TX', false, 'Engineering',
		  180000, 220000, 'USD', 'remote', 'active', now(), now(), now(), now()
		)`,
		companyIDs[0], "salary-low-volume-"+suffix,
	)
	if err != nil {
		t.Fatal(err)
	}
	unfiltered, err := repository.SalaryInsights(ctx, SalaryInsightsFilter{
		Country: "United States", Currency: "USD", WindowDays: 180,
	})
	if err != nil {
		t.Fatal(err)
	}
	searched, err := repository.SalaryInsights(ctx, SalaryInsightsFilter{
		Country: "United States", Currency: "USD", WindowDays: 180,
		TitleQuery: "staff platform",
	})
	if err != nil {
		t.Fatal(err)
	}
	if searched.Total != unfiltered.Total ||
		searched.Disclosed != unfiltered.Disclosed ||
		searched.ExcludedCount != unfiltered.ExcludedCount ||
		len(searched.Distribution) != len(unfiltered.Distribution) ||
		len(searched.History) != len(unfiltered.History) ||
		len(searched.WorkModes) != len(unfiltered.WorkModes) ||
		len(searched.Seniority) != len(unfiltered.Seniority) {
		t.Fatalf("titleQuery changed non-title panels: unfiltered=%#v searched=%#v", unfiltered, searched)
	}
	if len(searched.Titles) != 1 ||
		searched.Titles[0].Key != "staff platform engineer" ||
		searched.Titles[0].SampleSize != 1 ||
		searched.Titles[0].Confidence != "insufficient" ||
		searched.Titles[0].Median != nil {
		t.Fatalf("searched titles = %#v", searched.Titles)
	}

	// The snapshot the page serves gives the live figures: the same default
	// page, and a title search from its index finds what the live search did.
	snapshot, err := repository.SalaryInsightsSnapshot(ctx, SalaryInsightsFilter{
		Country: "United States", Currency: "USD", WindowDays: 180, TitleQuery: "ignored",
	})
	if err != nil {
		t.Fatal(err)
	}
	live, served := unfiltered, snapshot.Insights
	live.GeneratedAt, served.GeneratedAt = time.Time{}, time.Time{}
	if !reflect.DeepEqual(live, served) {
		t.Fatalf("snapshot page differs from the live page:\nlive   %+v\nserved %+v", live, served)
	}
	found, matches := searchSalaryTitles(snapshot.TitleIndex, "staff platform")
	if matches != 1 || !reflect.DeepEqual(found, searched.Titles) {
		t.Fatalf("index search = %+v (%d), live search = %+v", found, matches, searched.Titles)
	}

	store := salarySnapshotStore(repository)
	key := "integration-" + suffix + "|USD|180||"
	marketFilter := SalaryInsightsFilter{Country: "United States", Currency: "USD", WindowDays: 180}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			`delete from linear_job.jobtrace_salary_insight_snapshots where cache_key = $1`, key)
	})
	if err := store.SaveSalarySnapshot(ctx, key, marketFilter, snapshot, 1500*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	older := snapshot
	older.Insights.GeneratedAt = snapshot.Insights.GeneratedAt.Add(-time.Hour)
	older.Insights.Total = 1
	if err := store.SaveSalarySnapshot(ctx, key, marketFilter, older, time.Second); err != nil {
		t.Fatal(err)
	}
	loaded, age, ok, err := store.LoadSalarySnapshot(ctx, key)
	if err != nil || !ok || age < 0 || age > time.Minute {
		t.Fatalf("load = ok %v age %v err %v", ok, age, err)
	}
	if loaded.Insights.Total != snapshot.Insights.Total ||
		!loaded.Insights.GeneratedAt.Equal(snapshot.Insights.GeneratedAt) ||
		!reflect.DeepEqual(loaded.TitleIndex, snapshot.TitleIndex) {
		t.Fatalf("an older save replaced the newer snapshot, or it did not round-trip: %+v", loaded.Insights)
	}
	if err := store.TouchSalarySnapshot(ctx, key); err != nil {
		t.Fatal(err)
	}
	claimed, err := store.ClaimDueSalarySnapshots(ctx, -time.Minute, time.Hour, 100)
	if err != nil || !slices.Contains(claimed, marketFilter) {
		t.Fatalf("claim = %+v, %v; want the market", claimed, err)
	}
	if again, err := store.ClaimDueSalarySnapshots(ctx, -time.Minute, time.Hour, 100); err != nil ||
		slices.Contains(again, marketFilter) {
		t.Fatalf("a claimed market was handed out twice: %+v, %v", again, err)
	}
	if _, err := pool.Exec(ctx, `
		update linear_job.jobtrace_salary_insight_snapshots
		set requested_at = now() - interval '40 days' where cache_key = $1`, key); err != nil {
		t.Fatal(err)
	}
	if pruned, err := store.PruneSalarySnapshots(ctx, salarySnapshotRetention); err != nil || pruned < 1 {
		t.Fatalf("prune = %d, %v", pruned, err)
	}
	if _, _, ok, err := store.LoadSalarySnapshot(ctx, key); ok || err != nil {
		t.Fatalf("an unrequested market survived pruning: ok %v err %v", ok, err)
	}

	targetExternalID := "salary-job-" + suffix + "-0"
	if _, err := pool.Exec(ctx, `
		update linear_job.jobtrace_jobs
		set salary_min = 150000, salary_max = 180000
		where company_id = $1::uuid and external_id = $2`,
		companyIDs[0], targetExternalID,
	); err != nil {
		t.Fatal(err)
	}
	jobKey := companyIDs[0] + ":" + targetExternalID
	var historyRows, closedRows, openRows int
	if err := pool.QueryRow(ctx, `
		select
		  count(*)::int,
		  count(*) filter (where valid_to is not null)::int,
		  count(*) filter (where valid_to is null and annual_min = 150000 and annual_max = 180000)::int
		from linear_job.jobtrace_salary_history
		where job_key = $1`,
		jobKey,
	).Scan(&historyRows, &closedRows, &openRows); err != nil {
		t.Fatal(err)
	}
	if historyRows != 2 || closedRows != 1 || openRows != 1 {
		t.Fatalf("salary change history = rows %d closed %d open %d", historyRows, closedRows, openRows)
	}

	if _, err := pool.Exec(ctx, `
		delete from linear_job.jobtrace_jobs
		where company_id = $1::uuid and external_id = $2`,
		companyIDs[0], targetExternalID,
	); err != nil {
		t.Fatal(err)
	}
	var preservedRows, detachedRows, stillOpen int
	if err := pool.QueryRow(ctx, `
		select
		  count(*)::int,
		  count(*) filter (where job_id is null)::int,
		  count(*) filter (where valid_to is null)::int
		from linear_job.jobtrace_salary_history
		where job_key = $1`,
		jobKey,
	).Scan(&preservedRows, &detachedRows, &stillOpen); err != nil {
		t.Fatal(err)
	}
	if preservedRows != 2 || detachedRows != 2 || stillOpen != 0 {
		t.Fatalf(
			"salary deletion history = rows %d detached %d open %d",
			preservedRows, detachedRows, stillOpen,
		)
	}
}

func TestSalaryInsightsRobustOutlierFilteringIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}

	suffix := strconv.FormatInt(time.Now().UnixNano(), 10)
	companyIDs := make([]string, 2)
	for i := range companyIDs {
		err := pool.QueryRow(ctx, `
			insert into linear_job.jobtrace_companies(
			  name, slug, ats_provider, board_token, poll_enabled
			) values ($1, $2, 'manual', $2, false)
			returning id::text`,
			"Outlier Test "+strconv.Itoa(i+1), "outlier-test-"+suffix+"-"+strconv.Itoa(i+1),
		).Scan(&companyIDs[i])
		if err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(),
			`delete from linear_job.jobtrace_salary_history where company_id = any($1::uuid[])`,
			companyIDs)
		_, _ = pool.Exec(context.Background(),
			`delete from linear_job.jobtrace_companies where id = any($1::uuid[])`,
			companyIDs)
		pool.Close()
	})

	for i := 0; i < 21; i++ {
		minimum := 70000 + i*1000
		if i == 20 {
			minimum = 900000000
		}
		_, err := pool.Exec(ctx, `
			insert into linear_job.jobtrace_jobs(
			  company_id, external_id, title, location, remote, department,
			  salary_min, salary_max, salary_currency, status,
			  posted_at, first_seen_at, last_seen_at, last_changed_at
			) values (
			  $1::uuid, $2, 'Data Analyst', 'Austin, TX', false, 'Analytics',
			  $3, $4, 'USD', 'active', now(), now(), now(), now()
			)`,
			companyIDs[i%len(companyIDs)], "outlier-job-"+suffix+"-"+strconv.Itoa(i),
			minimum, minimum+10000,
		)
		if err != nil {
			t.Fatal(err)
		}
	}

	repository := NewRepository(database.NewDB(pool))
	insights, err := repository.SalaryInsights(ctx, SalaryInsightsFilter{
		Country: "United States", Currency: "USD", WindowDays: 180,
		TitleQuery: "data analyst",
	})
	if err != nil {
		t.Fatal(err)
	}
	if insights.Total != 21 || insights.Disclosed != 21 || insights.ExcludedCount != 1 {
		t.Fatalf(
			"overview = total %d disclosed %d excluded %d",
			insights.Total, insights.Disclosed, insights.ExcludedCount,
		)
	}
	if len(insights.Titles) != 1 ||
		insights.Titles[0].SampleSize != 20 ||
		insights.Titles[0].ExcludedCount != 1 ||
		insights.Titles[0].Median == nil {
		t.Fatalf("titles = %#v", insights.Titles)
	}
	distributionSamples := 0
	for _, bucket := range insights.Distribution {
		distributionSamples += bucket.Count
	}
	if distributionSamples != 20 {
		t.Fatalf("distribution samples = %d, want 20", distributionSamples)
	}
}

func TestSalaryDimensionDerivationIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}

	var senior, ambiguous, remote, hybrid, onSite, ambiguousMode string
	err = pool.QueryRow(ctx, `
		select
		  linear_job.job_salary_seniority('Senior Backend Engineer', ''),
		  linear_job.job_salary_seniority('Backend Engineer', ''),
		  linear_job.job_salary_work_mode('', '', true, '', 'Austin, TX', ''),
		  linear_job.job_salary_work_mode('', '', false, '', 'Austin, TX', 'Hybrid work schedule'),
		  linear_job.job_salary_work_mode('employer:job-1', 'on_site', false, '', 'Austin, TX', ''),
		  linear_job.job_salary_work_mode('', 'on_site', false, '', 'Austin, TX', '')`,
	).Scan(&senior, &ambiguous, &remote, &hybrid, &onSite, &ambiguousMode)
	if err != nil {
		t.Fatal(err)
	}
	if senior != "senior" || ambiguous != "unspecified" ||
		remote != "remote" || hybrid != "hybrid" ||
		onSite != "on_site" || ambiguousMode != "unspecified" {
		t.Fatalf(
			"derived dimensions = senior %q ambiguous %q remote %q hybrid %q on-site %q ambiguous-mode %q",
			senior, ambiguous, remote, hybrid, onSite, ambiguousMode,
		)
	}
}

// TestSalaryHistoryIgnoresPrivateClipsIntegration: salary history records every
// posting write, private clips included. The 90-day change and the trend must
// come from the same public, canonical postings as the current figures.
func TestSalaryHistoryIgnoresPrivateClipsIntegration(t *testing.T) {
	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("TEST_DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		t.Fatal(err)
	}
	if err := database.Migrate(ctx, pool); err != nil {
		t.Fatal(err)
	}
	suffix := strconv.FormatInt(time.Now().UnixNano(), 10)
	profileID := "d2000000-0000-4000-8000-" + suffix[len(suffix)-12:]
	companyIDs := make([]string, 2)
	for i := range companyIDs {
		if err := pool.QueryRow(ctx, `
			insert into linear_job.jobtrace_companies(name, slug, ats_provider, board_token, poll_enabled)
			values ($1, $2, 'manual', $2, false)
			returning id::text`,
			"Baseline Test "+strconv.Itoa(i+1), "baseline-test-"+suffix+"-"+strconv.Itoa(i+1),
		).Scan(&companyIDs[i]); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := pool.Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_salary_history where company_id = any($1::uuid[])`, companyIDs)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = any($1::uuid[])`, companyIDs)
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
		pool.Close()
	})

	// Six current public ranges (midpoints 110k–160k, median 135k), a private
	// clip of the same title, and, 100 days ago, six public ranges (median
	// 110k) plus six private ones near 1M.
	var privateJobID string
	jobIDs := make([]string, 6)
	for i := range jobIDs {
		minimum := 100000 + i*10000
		if err := pool.QueryRow(ctx, `
			insert into linear_job.jobtrace_jobs(
			  company_id, external_id, title, location, salary_min, salary_max, salary_currency,
			  status, posted_at, first_seen_at, last_seen_at, last_changed_at
			) values ($1::uuid, $2, 'Baseline Engineer', 'Austin, TX', $3, $4, 'NZD', 'active', now(), now(), now(), now())
			returning id::text`,
			companyIDs[i%2], "baseline-job-"+suffix+"-"+strconv.Itoa(i), minimum, minimum+20000,
		).Scan(&jobIDs[i]); err != nil {
			t.Fatal(err)
		}
	}
	if err := pool.QueryRow(ctx, `
		insert into linear_job.jobtrace_jobs(
		  company_id, external_id, title, location, salary_min, salary_max, salary_currency,
		  status, posted_at, first_seen_at, last_seen_at, last_changed_at, owner_profile_id
		) values ($1::uuid, $2, 'Baseline Engineer', 'Austin, TX', 990000, 1010000, 'NZD', 'active',
		  now(), now(), now(), now(), $3::uuid)
		returning id::text`,
		companyIDs[0], "baseline-private-"+suffix, profileID,
	).Scan(&privateJobID); err != nil {
		t.Fatal(err)
	}
	history := func(jobID, companyID, key string, minimum int) {
		t.Helper()
		if _, err := pool.Exec(ctx, `
			insert into linear_job.jobtrace_salary_history (
			  job_id, job_key, company_id, company_name, title, title_key, country,
			  posted_at, first_seen_at, source, extraction_method, annual_min, annual_max,
			  annual_currency, fingerprint, valid_from, valid_to, first_observed_at,
			  last_observed_at, closed_reason
			) values (
			  $1::uuid, $2, $3::uuid, 'Baseline Test', 'Baseline Engineer', 'baseline engineer',
			  'United States', now() - interval '110 days', now() - interval '110 days',
			  'posting', 'posting_disclosure', $4, $4 + 20000, 'NZD', md5($2),
			  now() - interval '100 days', now() - interval '80 days',
			  now() - interval '100 days', now() - interval '80 days', 'changed'
			)`, jobID, key, companyID, minimum); err != nil {
			t.Fatal(err)
		}
	}
	for i, jobID := range jobIDs {
		history(jobID, companyIDs[i%2], "baseline-old-"+suffix+"-"+strconv.Itoa(i), 90000+i*4000)
		history(privateJobID, companyIDs[i%2], "baseline-private-old-"+suffix+"-"+strconv.Itoa(i), 980000+i*4000)
	}

	repository := NewRepository(database.NewDB(pool))
	snapshot, err := repository.SalaryInsightsSnapshot(ctx, SalaryInsightsFilter{
		Country: "United States", Currency: "NZD", WindowDays: 180,
	})
	if err != nil {
		t.Fatal(err)
	}
	insights := snapshot.Insights
	if insights.Total != 6 || insights.Median == nil || *insights.Median != 135000 {
		t.Fatalf("current cohort = total %d median %v, want the six public postings", insights.Total, insights.Median)
	}
	if insights.ChangePercent90d == nil || *insights.ChangePercent90d != 22.7 {
		t.Fatalf("90-day change = %v, want 22.7 from public postings only", insights.ChangePercent90d)
	}
	if len(snapshot.TitleIndex) != 1 || snapshot.TitleIndex[0].ChangePercent90d == nil ||
		*snapshot.TitleIndex[0].ChangePercent90d != 22.7 {
		t.Fatalf("title change = %+v, want 22.7", snapshot.TitleIndex)
	}
	for _, point := range insights.History {
		if point.Median != nil && *point.Median > 500000 {
			t.Fatalf("history point %s includes private clips: median %d", point.Date, *point.Median)
		}
	}
}
