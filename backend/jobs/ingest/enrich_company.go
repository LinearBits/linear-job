package ingest

import (
	"context"
	"errors"
	"fmt"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
	"html"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"runtime/debug"
	"strings"
	"time"
	"unicode/utf8"
)

var (
	errEnrichSkipped    = errors.New("enrichment skipped")
	errEnrichNoProgress = errors.New("enrichment no progress")
)

const (
	companyEnrichBatch    = 40
	companyEnrichInterval = 30 * time.Minute
)

var (
	// Each quote style is matched on its own so an apostrophe inside a
	// double-quoted content ("Stripe's platform") does not end the value.
	metaDescRe  = regexp.MustCompile(`(?is)<meta[^>]+(?:name|property)=["'](?:description|og:description)["'][^>]+content=(?:"([^"]+)"|'([^']+)')`)
	metaDescRe2 = regexp.MustCompile(`(?is)<meta[^>]+content=(?:"([^"]+)"|'([^']+)')[^>]+(?:name|property)=["'](?:description|og:description)["']`)
	titleRe     = regexp.MustCompile(`(?is)<title[^>]*>([^<]+)</title>`)
)

// CompanyEnrichInterval is the cadence for the registry enrichment loop.
func CompanyEnrichInterval() time.Duration { return companyEnrichInterval }

// runCompanyEnrichment claims queued enrichment work and applies adapters.
func runCompanyEnrichment(ctx context.Context, db *database.DB) {
	if db == nil {
		return
	}
	// Keep resolving boards that never got a canonical link.
	BackfillCanonicalLinks(ctx, db)

	rows, err := db.Q.ClaimCompanyEnrichmentBatch(ctx, postgres.ClaimCompanyEnrichmentBatchParams{
		BatchLimit: companyEnrichBatch,
		ClaimedBy:  "ingest-worker",
	})
	if err != nil {
		slog.Warn("jobs: company enrichment claim failed", "error", err)
		return
	}
	if len(rows) == 0 {
		return
	}
	slog.Info("jobs: enriching companies", "count", len(rows))
	done := 0
	for i, row := range rows {
		func() {
			defer func() {
				if r := recover(); r != nil {
					slog.Error("jobs: company enrichment panicked; recovered",
						"companyId", database.PgUUIDString(row.CompanyID),
						"source", row.Source, "panic", r, "stack", string(debug.Stack()))
				}
			}()
			if err := enrichOneCompanySource(ctx, db, row); err != nil {
				if errors.Is(err, errEnrichSkipped) {
					done++
					return
				}
				// Soft miss (no domain yet, site blocked, …): back off and retry
				// instead of marking done forever.
				msg := truncateErr(err.Error(), 500)
				if !errors.Is(err, errEnrichNoProgress) {
					slog.Warn("jobs: company enrichment failed",
						"companyId", database.PgUUIDString(row.CompanyID),
						"source", row.Source, "error", err)
				}
				next := time.Now().Add(enrichRetryBackoff(row.Attempts))
				_ = db.Q.FailCompanyEnrichment(ctx, postgres.FailCompanyEnrichmentParams{
					LastError:     msg,
					NextAttemptAt: pgtype.Timestamptz{Time: next, Valid: true},
					CompanyID:     row.CompanyID,
					Source:        row.Source,
				})
				return
			}
			_ = db.Q.CompleteCompanyEnrichment(ctx, postgres.CompleteCompanyEnrichmentParams{
				CompanyID: row.CompanyID,
				Source:    row.Source,
			})
			done++
		}()
		if i < len(rows)-1 && !sleepOrDone(ctx, 300*time.Millisecond) {
			return
		}
	}
	slog.Info("jobs: company enrichment pass done", "processed", len(rows), "done", done)
}

func enrichRetryBackoff(attempts int32) time.Duration {
	n := int(attempts)
	if n < 1 {
		n = 1
	}
	if n > 6 {
		n = 6
	}
	return time.Duration(n) * time.Hour
}

func truncateErr(s string, max int) string {
	if max <= 0 {
		return ""
	}
	if len(s) <= max {
		return s
	}
	end := 0
	for i, r := range s {
		w := utf8.RuneLen(r)
		if w < 0 {
			w = 1
		}
		if i+w > max {
			break
		}
		end = i + w
	}
	return s[:end]
}

func enrichOneCompanySource(ctx context.Context, db *database.DB, row postgres.CompanyEnrichmentQueue) error {
	co, err := db.Q.GetCompanyByID(ctx, row.CompanyID)
	if err != nil {
		return err
	}
	draft := draftFromCompany(co)
	if sourceAlreadySatisfied(draft, row.Source) {
		return nil
	}

	switch row.Source {
	case enrichSourceDomain:
		if err := enrichDomain(ctx, db, &co, draft); err != nil {
			return err
		}
	case enrichSourceWebsite:
		if err := enrichWebsite(ctx, draft); err != nil {
			return err
		}
	case enrichSourceWikidata:
		if err := enrichWikidata(ctx, db, &co, draft); err != nil {
			return err
		}
	case enrichSourceLogo:
		if err := enrichCanonicalLogo(ctx, db, &co, draft); err != nil {
			return err
		}
	default:
		_ = db.Q.SkipCompanyEnrichment(ctx, postgres.SkipCompanyEnrichmentParams{
			LastStatus: "unknown_source",
			CompanyID:  row.CompanyID,
			Source:     row.Source,
		})
		return errEnrichSkipped
	}

	if len(draft.Changed) == 0 {
		if row.Source == enrichSourceWikidata {
			_ = db.Q.SkipCompanyEnrichment(ctx, postgres.SkipCompanyEnrichmentParams{
				LastStatus: "no_match",
				CompanyID:  row.CompanyID,
				Source:     row.Source,
			})
			return errEnrichSkipped
		}
		return errEnrichNoProgress
	}

	return persistCompanyDraft(ctx, db, co, draft, row.Source)
}

func sourceAlreadySatisfied(d *companyDraft, source string) bool {
	switch source {
	case enrichSourceDomain:
		return strings.TrimSpace(d.Domain) != ""
	case enrichSourceWebsite:
		return strings.TrimSpace(d.WebsiteURL) != "" &&
			strings.TrimSpace(d.CareersURL) != "" &&
			strings.TrimSpace(d.ShortDescription) != ""
	case enrichSourceWikidata:
		return strings.TrimSpace(d.ShortDescription) != "" &&
			strings.TrimSpace(d.Industry) != "" &&
			strings.TrimSpace(d.LinkedinURL) != "" &&
			strings.TrimSpace(d.HQCountry) != ""
	case enrichSourceLogo:
		return strings.TrimSpace(d.LogoURL) != ""
	default:
		return false
	}
}

func enrichDomain(ctx context.Context, db *database.DB, co *postgres.Company, draft *companyDraft) error {
	if draft.Domain != "" {
		draft.setField("domain", draft.Domain, enrichSourceDomain, 90)
		if draft.WebsiteURL == "" {
			draft.setField("website_url", "https://"+draft.Domain, enrichSourceDomain, 70)
		}
		return nil
	}
	// Pull a linked board's domain / apply URL.
	boardID := firstLinkedBoardID(ctx, db, co.ID)
	if boardID == "" {
		return nil
	}
	uid, err := database.ParseUUID(boardID)
	if err != nil {
		return nil
	}
	board, err := db.Q.GetJobtraceBoardForResolve(ctx, uid)
	if err != nil {
		return nil
	}
	domain, confidence := resolveDomain(board.Domain, co.Name, board.SampleApplyUrl)
	if domain == "" || confidence == "guess" {
		return nil
	}
	// Never take over a domain identifier another employer already holds.
	if confidence == "medium" && domainOwnedByOtherName(ctx, db, domain, co.Name) {
		return nil
	}
	draft.setField("domain", domain, enrichSourceDomain, int(domainConfidenceScore(confidence)))
	if draft.WebsiteURL == "" {
		draft.setField("website_url", "https://"+domain, enrichSourceDomain, 70)
	}
	if board.Domain == "" {
		_ = db.Q.SetJobtraceCompanyDomain(ctx, postgres.SetJobtraceCompanyDomainParams{
			Domain: domain,
			ID:     uid,
		})
	}
	return nil
}

func firstLinkedBoardID(ctx context.Context, db *database.DB, companyID pgtype.UUID) string {
	boards, err := db.Q.ListJobtraceBoardsByCanonicalID(ctx, companyID)
	if err != nil || len(boards) == 0 {
		return ""
	}
	return boards[0].ID
}

func enrichWebsite(ctx context.Context, draft *companyDraft) error {
	site := strings.TrimSpace(draft.WebsiteURL)
	if site == "" && draft.Domain != "" {
		site = "https://" + draft.Domain
		draft.setField("website_url", site, enrichSourceWebsite, 60)
	}
	if site == "" {
		return nil
	}
	if draft.CareersURL == "" {
		draft.setField("careers_url", strings.TrimRight(site, "/")+"/careers", enrichSourceWebsite, 40)
	}
	if draft.ShortDescription != "" {
		return nil
	}
	desc, err := fetchWebsiteDescription(ctx, site)
	if err != nil {
		// Soft-fail: website may block bots; domain/website_url still useful.
		slog.Debug("jobs: website meta fetch failed", "url", site, "error", err)
		return nil
	}
	if desc != "" {
		draft.setField("short_description", desc, enrichSourceWebsite, 55)
	}
	return nil
}

func fetchWebsiteDescription(ctx context.Context, site string) (string, error) {
	parsed, err := url.Parse(strings.TrimSpace(site))
	if err != nil {
		return "", err
	}
	scheme := strings.ToLower(parsed.Scheme)
	if (scheme != "http" && scheme != "https") || parsed.Hostname() == "" {
		return "", fmt.Errorf("invalid website url")
	}
	if err := ensurePublicHost(ctx, parsed.Hostname()); err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, parsed.String(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "LinearJobCompanyBot/1.0 (+https://linearbits.com)")
	req.Header.Set("Accept", "text/html")
	client := &http.Client{
		Timeout:   8 * time.Second,
		Transport: publicOnlyTransport,
		CheckRedirect: func(next *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			nextScheme := strings.ToLower(next.URL.Scheme)
			if (nextScheme != "http" && nextScheme != "https") || next.URL.Hostname() == "" {
				return fmt.Errorf("invalid redirect url")
			}
			return ensurePublicHost(next.Context(), next.URL.Hostname())
		},
	}
	res, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return "", fmt.Errorf("http %d", res.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, 256*1024))
	if err != nil {
		return "", err
	}
	return websiteDescription(string(body)), nil
}

// websiteDescription is a page's meta description, else its title.
func websiteDescription(html string) string {
	for _, re := range []*regexp.Regexp{metaDescRe, metaDescRe2} {
		if m := re.FindStringSubmatch(html); m != nil {
			return clampText(decodeHTMLEntities(m[1]+m[2]), 280)
		}
	}
	if m := titleRe.FindStringSubmatch(html); len(m) > 1 {
		return clampText(decodeHTMLEntities(strings.TrimSpace(m[1])), 160)
	}
	return ""
}

func decodeHTMLEntities(s string) string {
	return strings.Join(strings.Fields(html.UnescapeString(s)), " ")
}

func clampText(s string, max int) string {
	s = strings.TrimSpace(s)
	if max <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return strings.TrimSpace(string(runes[:max-1])) + "…"
}

func enrichWikidata(ctx context.Context, db *database.DB, co *postgres.Company, draft *companyDraft) error {
	entity, raw, err := fetchWikidataEntity(ctx, co.Name, draft.Domain)
	if err != nil {
		return err
	}
	if entity == nil {
		return nil
	}
	_ = db.Q.UpsertCompanySourceRecord(ctx, postgres.UpsertCompanySourceRecordParams{
		CompanyID:   co.ID,
		Source:      enrichSourceWikidata,
		ExternalID:  entity.ID,
		Url:         "https://www.wikidata.org/wiki/" + entity.ID,
		ContentHash: "",
		Raw:         raw,
	})
	if entity.ID != "" {
		_ = db.Q.UpsertCompanyIdentifier(ctx, postgres.UpsertCompanyIdentifierParams{
			CompanyID:  co.ID,
			Kind:       "wikidata",
			Value:      entity.ID,
			Confidence: 85,
			Source:     enrichSourceWikidata,
		})
	}
	if entity.Description != "" {
		draft.setField("short_description", entity.Description, enrichSourceWikidata, 80)
	}
	if entity.Industry != "" {
		draft.setField("industry", entity.Industry, enrichSourceWikidata, 75)
	}
	if entity.HQCountry != "" {
		draft.setField("hq_country", entity.HQCountry, enrichSourceWikidata, 75)
	}
	if entity.HQRegion != "" {
		draft.setField("hq_region", entity.HQRegion, enrichSourceWikidata, 70)
	}
	if entity.HQCity != "" {
		draft.setField("hq_city", entity.HQCity, enrichSourceWikidata, 75)
	}
	if entity.Employees > 0 {
		draft.setEmployeeCount(entity.Employees, enrichSourceWikidata, 70)
	}
	if entity.Website != "" {
		draft.setField("website_url", entity.Website, enrichSourceWikidata, 85)
		if u, err := url.Parse(entity.Website); err == nil {
			host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
			if reg := registrableDomain(host); reg != "" {
				draft.setField("domain", reg, enrichSourceWikidata, 85)
			}
		}
	}
	if entity.LinkedIn != "" {
		draft.setField("linkedin_url", entity.LinkedIn, enrichSourceWikidata, 85)
		_ = db.Q.UpsertCompanyIdentifier(ctx, postgres.UpsertCompanyIdentifierParams{
			CompanyID:  co.ID,
			Kind:       "linkedin",
			Value:      entity.LinkedIn,
			Confidence: 85,
			Source:     enrichSourceWikidata,
		})
	}
	return nil
}
