// Package ingest — canonical employer resolution.
//
// jobtrace_companies is one row per ATS board (source-scoped slug). linear_job.companies
// is one row per real-world employer. This file links boards to a golden record and
// enqueues enrichment. Best-effort: never fail job ingest because resolution failed.
package ingest

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	enrichSourceDomain   = "domain"
	enrichSourceWebsite  = "website"
	enrichSourceWikidata = "wikidata"
	enrichSourceLogo     = "logo"

	defaultEnrichPriority int16 = 100
	urgentEnrichPriority  int16 = 0
	resolveBackfillBatch        = 100
)

// ResolveBoardToCanonical links a jobtrace board to a linear_job.companies row,
// creating the golden record when needed, and enqueues enrichment sources.
// priority controls queue ordering (0 = user is looking now).
func ResolveBoardToCanonical(ctx context.Context, db *database.DB, boardID string, priority int16) error {
	if db == nil {
		return nil
	}
	uid, err := database.ParseUUID(boardID)
	if err != nil {
		return err
	}
	board, err := db.Q.GetJobtraceBoardForResolve(ctx, uid)
	if err != nil {
		return err
	}

	name := normalizeCompanyName(board.Name)
	if name == "" {
		name = "Unknown"
	}
	norm := companyNormalizedKey(name)
	domain, confidence := resolveDomain(board.Domain, name, board.SampleApplyUrl)
	// An apply-URL domain is only evidence of identity when it is not already
	// another employer's: a shared ATS host the denylist has not caught yet
	// ("icims.com") must not file Charles Schwab under Peraton. A board's own
	// domain field (curated, "high") stays authoritative.
	if confidence == "medium" && domainOwnedByOtherName(ctx, db, domain, name) {
		domain, confidence = "", "guess"
	}

	if board.CanonicalCompanyID.Valid {
		upgradeLinkedBoardDomain(ctx, db, uid, board.CanonicalCompanyID, domain, confidence)
		_ = enqueueDefaultEnrichment(ctx, db, board.CanonicalCompanyID, priority)
		return nil
	}

	companyID, err := findOrCreateCanonical(ctx, db, name, norm, domain, confidence, board.LogoUrl, board.LogoSource)
	if err != nil {
		return err
	}

	if err := db.Q.SetJobtraceCompanyCanonicalID(ctx, postgres.SetJobtraceCompanyCanonicalIDParams{
		CanonicalCompanyID: companyID,
		BoardID:            uid,
	}); err != nil {
		return err
	}

	_ = db.Q.UpsertCompanyIdentifier(ctx, postgres.UpsertCompanyIdentifierParams{
		CompanyID:  companyID,
		Kind:       "ats_board",
		Value:      boardID,
		Confidence: 100,
		Source:     "ats",
	})
	if confidence != "guess" && domain != "" {
		_ = db.Q.UpsertCompanyIdentifier(ctx, postgres.UpsertCompanyIdentifierParams{
			CompanyID:  companyID,
			Kind:       "domain",
			Value:      strings.ToLower(domain),
			Confidence: domainConfidenceScore(confidence),
			Source:     "ats",
		})
	}

	payload, _ := json.Marshal(map[string]string{
		"boardId":   boardID,
		"boardSlug": board.Slug,
	})
	_ = db.Q.InsertCompanyEvent(ctx, postgres.InsertCompanyEventParams{
		CompanyID: companyID,
		Kind:      "board_linked",
		Summary:   "Linked ATS board " + board.Slug,
		Payload:   payload,
		Source:    "ats",
	})

	return enqueueDefaultEnrichment(ctx, db, companyID, priority)
}

// domainOwnedByOtherName reports whether domain already belongs to a canonical
// company whose name is a different employer than name.
func domainOwnedByOtherName(ctx context.Context, db *database.DB, domain, name string) bool {
	domain = strings.ToLower(strings.TrimSpace(domain))
	if domain == "" {
		return false
	}
	var owner pgtype.UUID
	if id, err := db.Q.GetCompanyIDByIdentifier(ctx, postgres.GetCompanyIDByIdentifierParams{
		Kind:  "domain",
		Value: domain,
	}); err == nil && id.Valid {
		owner = id
	} else if co, err := db.Q.GetCompanyByDomain(ctx, domain); err == nil {
		owner = co.ID
	}
	if !owner.Valid {
		return false
	}
	co, err := db.Q.GetCompanyByID(ctx, owner)
	if err != nil {
		return false
	}
	return !companyNamesMatch(co.Name, name)
}

// companyNamesMatch reports whether two display names name the same employer:
// equal after legal-suffix stripping ("KLA" / "KLA Corporation") or after
// dropping punctuation ("T-Mobile" / "TMobile"). Subsidiaries and unrelated
// employers stay distinct.
func companyNamesMatch(a, b string) bool {
	ka, kb := companyNormalizedKey(a), companyNormalizedKey(b)
	if ka == "" || kb == "" {
		return false
	}
	if ka == kb {
		return true
	}
	return nonAlnumRe.ReplaceAllString(ka, "") == nonAlnumRe.ReplaceAllString(kb, "")
}

// ResolveBoardBestEffort wraps ResolveBoardToCanonical and logs failures.
func ResolveBoardBestEffort(ctx context.Context, db *database.DB, boardID string) {
	if err := ResolveBoardToCanonical(ctx, db, boardID, defaultEnrichPriority); err != nil {
		slog.Warn("jobs: canonical company resolve failed", "boardId", boardID, "error", err)
	}
}

// BackfillCanonicalLinks resolves boards that still lack a canonical_company_id.
func BackfillCanonicalLinks(ctx context.Context, db *database.DB) {
	if db == nil {
		return
	}
	rows, err := db.Q.ListJobtraceBoardsNeedingResolve(ctx, resolveBackfillBatch)
	if err != nil {
		slog.Warn("jobs: could not load boards needing resolve", "error", err)
		return
	}
	if len(rows) == 0 {
		return
	}
	ok := 0
	for _, row := range rows {
		if err := ResolveBoardToCanonical(ctx, db, row.ID, defaultEnrichPriority); err != nil {
			slog.Warn("jobs: resolve backfill failed", "boardId", row.ID, "slug", row.Slug, "error", err)
			continue
		}
		ok++
	}
	slog.Info("jobs: canonical resolve backfill", "processed", len(rows), "linked", ok)
}

func findOrCreateCanonical(
	ctx context.Context,
	db *database.DB,
	name, norm, domain, confidence, logoURL, logoSource string,
) (pgtype.UUID, error) {
	if confidence != "guess" && domain != "" {
		if id, err := db.Q.GetCompanyIDByIdentifier(ctx, postgres.GetCompanyIDByIdentifierParams{
			Kind:  "domain",
			Value: strings.ToLower(domain),
		}); err == nil && id.Valid {
			return id, nil
		}
		if co, err := db.Q.GetCompanyByDomain(ctx, strings.ToLower(domain)); err == nil {
			return co.ID, nil
		} else if !database.IsNoRows(err) {
			return pgtype.UUID{}, err
		}
	}

	if norm != "" {
		if co, err := db.Q.GetCompanyByNormalizedName(ctx, norm); err == nil {
			return co.ID, nil
		} else if !database.IsNoRows(err) {
			return pgtype.UUID{}, err
		}
	}

	slug := canonicalCompanySlug(name)
	website := ""
	persistDomain := ""
	if confidence != "guess" && domain != "" {
		persistDomain = strings.ToLower(domain)
		website = "https://" + persistDomain
	}

	co, err := db.Q.InsertCompany(ctx, postgres.InsertCompanyParams{
		Slug:           slug,
		Name:           name,
		LegalName:      name,
		NormalizedName: norm,
		Domain:         persistDomain,
		LogoUrl:        logoURL,
		LogoSource:     logoSource,
		WebsiteUrl:     website,
	})
	if err != nil {
		// Race / collision: another worker may have claimed the domain or slug.
		if persistDomain != "" {
			if existing, lookupErr := db.Q.GetCompanyByDomain(ctx, persistDomain); lookupErr == nil {
				return existing.ID, nil
			}
		}
		if existing, lookupErr := db.Q.GetCompanyByNormalizedName(ctx, norm); lookupErr == nil {
			return existing.ID, nil
		}
		// Slug collision — retry with a short hash suffix while preserving
		// unclaimed domain metadata validated by GetCompanyByDomain above.
		h := sha1.Sum([]byte(norm + "|" + persistDomain + "|" + name))
		slug = truncateSlug(slug, 48) + "-" + hex.EncodeToString(h[:4])
		co, err = db.Q.InsertCompany(ctx, postgres.InsertCompanyParams{
			Slug:           slug,
			Name:           name,
			LegalName:      name,
			NormalizedName: norm,
			Domain:         persistDomain,
			LogoUrl:        logoURL,
			LogoSource:     logoSource,
			WebsiteUrl:     website,
		})
		if err != nil {
			if persistDomain != "" {
				if existing, lookupErr := db.Q.GetCompanyByDomain(ctx, persistDomain); lookupErr == nil {
					return existing.ID, nil
				}
			}
			return pgtype.UUID{}, err
		}
	}

	_ = db.Q.InsertCompanyEvent(ctx, postgres.InsertCompanyEventParams{
		CompanyID: co.ID,
		Kind:      "created",
		Summary:   "Created canonical company " + name,
		Payload:   []byte(`{}`),
		Source:    "ats",
	})
	return co.ID, nil
}

// upgradeLinkedBoardDomain persists a non-guess domain discovered after jobs
// landed (apply URL), and stamps the board domain when still empty.
func upgradeLinkedBoardDomain(ctx context.Context, db *database.DB, boardID, companyID pgtype.UUID, domain, confidence string) {
	if confidence == "guess" || domain == "" {
		return
	}
	domain = strings.ToLower(domain)
	_ = db.Q.SetJobtraceCompanyDomain(ctx, postgres.SetJobtraceCompanyDomainParams{
		Domain: domain,
		ID:     boardID,
	})
	_ = db.Q.UpsertCompanyIdentifier(ctx, postgres.UpsertCompanyIdentifierParams{
		CompanyID:  companyID,
		Kind:       "domain",
		Value:      domain,
		Confidence: domainConfidenceScore(confidence),
		Source:     "ats",
	})
	co, err := db.Q.GetCompanyByID(ctx, companyID)
	if err != nil {
		return
	}
	draft := draftFromCompany(co)
	if draft.Domain != "" {
		return
	}
	draft.setField("domain", domain, "ats", int(domainConfidenceScore(confidence)))
	if draft.WebsiteURL == "" {
		draft.setField("website_url", "https://"+domain, "ats", 70)
	}
	_ = persistCompanyDraft(ctx, db, co, draft, "ats")
}

func enqueueDefaultEnrichment(ctx context.Context, db *database.DB, companyID pgtype.UUID, priority int16) error {
	sources := []string{enrichSourceDomain, enrichSourceWebsite, enrichSourceWikidata, enrichSourceLogo}
	var first error
	for _, src := range sources {
		if err := db.Q.EnqueueCompanyEnrichment(ctx, postgres.EnqueueCompanyEnrichmentParams{
			CompanyID: companyID,
			Source:    src,
			Priority:  priority,
		}); err != nil && first == nil {
			first = err
		}
	}
	return first
}

// companyNormalizedKey is the blocking key for name match: lowercased,
// legal-suffix-stripped, whitespace-collapsed.
func companyNormalizedKey(name string) string {
	n := strings.ToLower(normalizeCompanyName(name))
	n = legalSuffixRe.ReplaceAllString(n, "")
	n = strings.Join(strings.Fields(n), " ")
	return strings.TrimSpace(n)
}

// CompanyNormalizedKey returns the normalized employer key for matching.
func CompanyNormalizedKey(name string) string {
	return companyNormalizedKey(name)
}

// canonicalCompanySlug builds a stable slug without a source prefix.
func canonicalCompanySlug(name string) string {
	n := strings.ToLower(normalizeCompanyName(name))
	n = legalSuffixRe.ReplaceAllString(n, "")
	n = nonSlugCharsRe.ReplaceAllString(n, "-")
	n = strings.Trim(n, "-")
	if n == "" {
		n = "company"
	}
	return truncateSlug(n, 60)
}

func truncateSlug(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return strings.Trim(s[:max], "-")
}

func domainConfidenceScore(confidence string) int16 {
	switch confidence {
	case "high":
		return 95
	case "medium":
		return 70
	default:
		return 30
	}
}
