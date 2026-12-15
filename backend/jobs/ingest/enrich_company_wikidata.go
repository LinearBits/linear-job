package ingest

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type wikidataEntity struct {
	ID          string
	Description string
	Industry    string
	HQCountry   string
	HQRegion    string
	HQCity      string
	Employees   int32
	Website     string
	LinkedIn    string
}

func fetchWikidataEntity(ctx context.Context, name, domain string) (*wikidataEntity, []byte, error) {
	search := strings.TrimSpace(name)
	if search == "" {
		return nil, nil, nil
	}
	q := url.Values{}
	q.Set("action", "wbsearchentities")
	q.Set("search", search)
	q.Set("language", "en")
	q.Set("type", "item")
	q.Set("limit", "5")
	q.Set("format", "json")
	searchURL := "https://www.wikidata.org/w/api.php?" + q.Encode()

	body, err := httpGetBytes(ctx, searchURL)
	if err != nil {
		return nil, nil, err
	}
	var searchResp struct {
		Search []struct {
			ID          string `json:"id"`
			Label       string `json:"label"`
			Description string `json:"description"`
		} `json:"search"`
	}
	if err := json.Unmarshal(body, &searchResp); err != nil {
		return nil, nil, err
	}
	if len(searchResp.Search) == 0 {
		return nil, body, nil
	}

	pick := searchResp.Search[0]
	// Prefer a hit whose description looks like a company when possible.
	for _, hit := range searchResp.Search {
		desc := strings.ToLower(hit.Description)
		if strings.Contains(desc, "company") || strings.Contains(desc, "corporation") ||
			strings.Contains(desc, "business") || strings.Contains(desc, "employer") ||
			strings.Contains(desc, "organization") {
			pick = hit
			break
		}
	}

	entityURL := "https://www.wikidata.org/wiki/Special:EntityData/" + pick.ID + ".json"
	raw, err := httpGetBytes(ctx, entityURL)
	if err != nil {
		// Fall back to search snippet only. A large company's entity can run
		// past the cap; it is never parsed (or stored) cut short.
		slog.Info("jobs: wikidata entity unavailable; using the search snippet", "entity", pick.ID, "error", err)
		return &wikidataEntity{ID: pick.ID, Description: pick.Description}, body, nil
	}

	ent := parseWikidataEntity(raw, pick.ID, pick.Description, domain)
	return ent, raw, nil
}

func parseWikidataEntity(raw []byte, id, fallbackDesc, domain string) *wikidataEntity {
	ent := &wikidataEntity{ID: id, Description: fallbackDesc}
	var payload struct {
		Entities map[string]struct {
			Descriptions map[string]struct {
				Value string `json:"value"`
			} `json:"descriptions"`
			Claims map[string][]struct {
				Mainsnak struct {
					Datavalue struct {
						Value json.RawMessage `json:"value"`
						Type  string          `json:"type"`
					} `json:"datavalue"`
				} `json:"mainsnak"`
			} `json:"claims"`
		} `json:"entities"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return ent
	}
	entity, ok := payload.Entities[id]
	if !ok {
		return ent
	}
	if d, ok := entity.Descriptions["en"]; ok && d.Value != "" {
		ent.Description = d.Value
	}

	// P856 official website
	if sites := claimStrings(entity.Claims["P856"]); len(sites) > 0 {
		ent.Website = sites[0]
		if domain != "" {
			for _, s := range sites {
				if u, err := url.Parse(s); err == nil {
					host := strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.")
					if host == domain || strings.HasSuffix(host, "."+domain) {
						ent.Website = s
						break
					}
				}
			}
		}
	}
	// P452 industry — entity id labels skipped; store raw id sparingly. Prefer English
	// string when datavalue is string; for wikibase-entityid leave empty (no label fetch).
	if inds := claimStrings(entity.Claims["P452"]); len(inds) > 0 {
		ent.Industry = inds[0]
	}
	// P1128 employees
	if n, ok := claimQuantity(entity.Claims["P1128"]); ok {
		ent.Employees = n
	}
	// P159 HQ location — usually an entity; skip deep resolve, use string if present.
	if hq := claimStrings(entity.Claims["P159"]); len(hq) > 0 {
		ent.HQCity = hq[0]
	}
	// P17 country
	if countries := claimStrings(entity.Claims["P17"]); len(countries) > 0 {
		ent.HQCountry = countries[0]
	}
	// P131 region
	if regions := claimStrings(entity.Claims["P131"]); len(regions) > 0 {
		ent.HQRegion = regions[0]
	}
	// P4264 LinkedIn company ID → URL
	if ids := claimStrings(entity.Claims["P4264"]); len(ids) > 0 {
		idVal := ids[0]
		if strings.HasPrefix(idVal, "http") {
			ent.LinkedIn = idVal
		} else {
			ent.LinkedIn = "https://www.linkedin.com/company/" + idVal
		}
	}
	return ent
}

func claimStrings(claims []struct {
	Mainsnak struct {
		Datavalue struct {
			Value json.RawMessage `json:"value"`
			Type  string          `json:"type"`
		} `json:"datavalue"`
	} `json:"mainsnak"`
}) []string {
	var out []string
	for _, c := range claims {
		raw := bytesTrim(c.Mainsnak.Datavalue.Value)
		if raw == "" {
			continue
		}
		switch c.Mainsnak.Datavalue.Type {
		case "string", "url":
			var s string
			if json.Unmarshal(c.Mainsnak.Datavalue.Value, &s) == nil && s != "" {
				out = append(out, s)
			}
		case "monolingualtext":
			var v struct {
				Text string `json:"text"`
			}
			if json.Unmarshal(c.Mainsnak.Datavalue.Value, &v) == nil && v.Text != "" {
				out = append(out, v.Text)
			}
		}
	}
	return out
}

func claimQuantity(claims []struct {
	Mainsnak struct {
		Datavalue struct {
			Value json.RawMessage `json:"value"`
			Type  string          `json:"type"`
		} `json:"datavalue"`
	} `json:"mainsnak"`
}) (int32, bool) {
	for _, c := range claims {
		if c.Mainsnak.Datavalue.Type != "quantity" {
			continue
		}
		var v struct {
			Amount string `json:"amount"`
		}
		if json.Unmarshal(c.Mainsnak.Datavalue.Value, &v) != nil {
			continue
		}
		amount := strings.TrimPrefix(v.Amount, "+")
		var n int64
		if _, err := fmt.Sscanf(amount, "%d", &n); err == nil && n > 0 && n < 1<<31 {
			return int32(n), true
		}
	}
	return 0, false
}

func bytesTrim(b json.RawMessage) string {
	return strings.TrimSpace(string(b))
}

func httpGetBytes(ctx context.Context, rawURL string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "LinearJobCompanyBot/1.0 (+https://linearbits.com)")
	req.Header.Set("Accept", "application/json")
	client := &http.Client{Timeout: 10 * time.Second}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 {
		return nil, fmt.Errorf("http %d", res.StatusCode)
	}
	return readLimited(res.Body, 1<<20)
}

func enrichCanonicalLogo(ctx context.Context, db *database.DB, co *postgres.Company, draft *companyDraft) error {
	boards, err := db.Q.ListJobtraceBoardsByCanonicalID(ctx, co.ID)
	if err != nil {
		return err
	}
	for _, b := range boards {
		if b.LogoUrl != "" && b.LogoSource != "guess" && b.LogoSource != "fallback" {
			logo := b.LogoUrl
			if strings.HasPrefix(logo, "/api/") {
				draft.setField("logo_url", logo, enrichSourceLogo, 90)
			} else if strings.HasPrefix(logo, "http") {
				draft.setField("logo_url", logo, b.LogoSource, 70)
			} else {
				draft.setField("logo_url", logo, enrichSourceLogo, 80)
			}
			return nil
		}
	}
	// No board logo yet — fetch via domain and self-host on the first linked board.
	domain := draft.Domain
	if domain == "" || len(boards) == 0 {
		return nil
	}
	boardID := boards[0].ID
	uid, err := database.ParseUUID(boardID)
	if err != nil {
		return nil
	}
	if _, source, body, contentType, ok := fetchLogo(ctx, domain); ok {
		if err := db.Q.UpsertJobtraceCompanyLogoBytes(ctx, postgres.UpsertJobtraceCompanyLogoBytesParams{
			CompanyID:   uid,
			ContentType: contentType,
			Bytes:       body,
			Source:      source,
			Etag:        logoETag(body),
		}); err != nil {
			return err
		}
		logoPath := companyLogoPath(boardID)
		_, _ = db.Q.SetJobtraceCompanyLogo(ctx, postgres.SetJobtraceCompanyLogoParams{
			LogoUrl:    logoPath,
			LogoSource: source,
			ID:         uid,
		})
		draft.setField("logo_url", logoPath, source, 85)
	}
	return nil
}

func persistCompanyDraft(ctx context.Context, db *database.DB, before postgres.Company, draft *companyDraft, source string) error {
	err := persistCompanyDraftTransaction(ctx, db, before, draft, source)
	var conflict *pgconn.PgError
	if errors.As(err, &conflict) && conflict.Code == "23505" && conflict.ConstraintName == "companies_domain_key" && discardConflictingDomain(before, draft) {
		if len(draft.Changed) == 0 {
			return errEnrichNoProgress
		}
		return persistCompanyDraftTransaction(ctx, db, before, draft, source)
	}
	return err
}

func persistCompanyDraftTransaction(ctx context.Context, db *database.DB, before postgres.Company, draft *companyDraft, source string) error {
	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := db.Q.WithTx(tx)
	hash := draft.contentHash()
	revision := before.Revision
	changed := uniqueSorted(draft.Changed)
	now := pgtype.Timestamptz{Time: time.Now().UTC(), Valid: true}

	if hash != before.ContentHash && len(changed) > 0 {
		revision++
	}

	status := draft.enrichmentStatus()
	_, err = q.UpdateCompanyGoldenRecord(ctx, postgres.UpdateCompanyGoldenRecordParams{
		Name:             draft.Name,
		LegalName:        draft.LegalName,
		NormalizedName:   draft.NormalizedName,
		Domain:           draft.Domain,
		Description:      draft.Description,
		ShortDescription: draft.ShortDescription,
		Industry:         draft.Industry,
		LogoUrl:          draft.LogoURL,
		LogoSource:       draft.LogoSource,
		LogoFetchedAt:    draft.LogoFetchedAt,
		HqCountry:        draft.HQCountry,
		HqRegion:         draft.HQRegion,
		HqCity:           draft.HQCity,
		EmployeeCount:    draft.EmployeeCount,
		EmployeeRange:    draft.EmployeeRange,
		WebsiteUrl:       draft.WebsiteURL,
		CareersUrl:       draft.CareersURL,
		LinkedinUrl:      draft.LinkedinURL,
		FieldSources:     draft.fieldSourcesJSON(),
		ContentHash:      hash,
		Revision:         revision,
		Confidence:       draft.confidenceScore(),
		EnrichmentStatus: status,
		FirstEnrichedAt:  now,
		LastEnrichedAt:   now,
		ID:               before.ID,
	})
	if err != nil {
		return err
	}

	if draft.Domain != "" {
		_, err = tx.Exec(ctx, `insert into linear_job.company_identifiers
 (company_id, kind, value, confidence, source) values ($1, 'domain', lower($2), $3, $4)
 on conflict (kind, value) do nothing`, before.ID, draft.Domain, draft.Sources["domain"].Confidence, source)
		if err != nil {
			return err
		}
	}

	if hash != before.ContentHash && len(changed) > 0 {
		diff, _ := json.Marshal(map[string]any{"changed": changed})
		if err := q.InsertCompanyRevision(ctx, postgres.InsertCompanyRevisionParams{
			CompanyID:     before.ID,
			Revision:      revision,
			ContentHash:   hash,
			Snapshot:      draft.snapshotJSON(),
			ChangedFields: changed,
			Diff:          diff,
			Source:        source,
		}); err != nil {
			return err
		}
		kind := "enriched"
		if err := q.InsertCompanyEvent(ctx, postgres.InsertCompanyEventParams{
			CompanyID: before.ID,
			Kind:      kind,
			Summary:   "Enriched from " + source + ": " + strings.Join(changed, ", "),
			Payload:   diff,
			Source:    source,
		}); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

func discardConflictingDomain(before postgres.Company, draft *companyDraft) bool {
	previous := draftFromCompany(before)
	if draft.Domain == previous.Domain {
		return false
	}
	// A shared corporate domain is not proof these employer records may merge.
	// Preserve their identities while still saving unrelated enrichment fields.
	draft.Domain, draft.WebsiteURL = previous.Domain, previous.WebsiteURL
	for _, field := range []string{"domain", "website_url"} {
		delete(draft.Sources, field)
		if value, ok := previous.Sources[field]; ok {
			draft.Sources[field] = value
		}
	}
	changed := draft.Changed[:0]
	for _, field := range draft.Changed {
		if field != "domain" && field != "website_url" {
			changed = append(changed, field)
		}
	}
	draft.Changed = changed
	return true
}
