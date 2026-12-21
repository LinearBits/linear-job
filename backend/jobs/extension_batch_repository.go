package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/LinearBits/linear-job/internal/jobparse"
	"github.com/LinearBits/linear-job/jobs/policyrules"
	"github.com/jackc/pgx/v5/pgtype"
	"log/slog"
	"regexp"
	"strings"
	"time"
	"unicode"
)

type extensionBatchStatusMatch struct {
	ApplicationID string
	Status        string
	UpdatedAt     time.Time
	Notes         string
	Tags          []string
	// SameJob marks a match by employer, title and place, not by page.
	SameJob bool
}

func (r *Repository) LookupExtensionBatchStatuses(ctx context.Context, profileID string, lookups []ExtensionCaptureLookup) (map[int]extensionBatchStatusMatch, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select
			a.id::text,
			a.status,
			a.updated_at,
			a.canonical_url,
			a.ats_provider,
			a.ats_tenant,
			a.external_job_id,
			coalesce(j.apply_url, '') as apply_url,
			coalesce(a.capture_payload->'seenOn', '[]'::jsonb)
		from linear_job.jobtrace_applications a
		left join linear_job.jobtrace_jobs j on j.id = a.job_id
		where a.profile_id = $1
		order by a.updated_at desc, a.id desc
	`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	type extKey struct {
		ats    string
		tenant string
		extID  string
	}
	byCanonical := make(map[string]extensionBatchStatusMatch)
	byExt := make(map[extKey]extensionBatchStatusMatch)
	byApplyURL := make(map[string]extensionBatchStatusMatch)
	for rows.Next() {
		var match extensionBatchStatusMatch
		var canonicalURL, atsProvider, atsTenant, externalJobID, applyURL string
		var seenOn json.RawMessage
		if err := rows.Scan(
			&match.ApplicationID, &match.Status, &match.UpdatedAt,
			&canonicalURL, &atsProvider, &atsTenant, &externalJobID, &applyURL, &seenOn,
		); err != nil {
			return nil, err
		}
		if canonicalURL != "" {
			if _, exists := byCanonical[canonicalURL]; !exists {
				byCanonical[canonicalURL] = match
			}
		}
		for _, sighting := range decodeJobSightings(seenOn) {
			if _, exists := byCanonical[sighting.URL]; !exists {
				byCanonical[sighting.URL] = match
			}
		}
		if atsProvider != "" && atsTenant != "" && externalJobID != "" {
			k := extKey{ats: atsProvider, tenant: atsTenant, extID: externalJobID}
			if _, exists := byExt[k]; !exists {
				byExt[k] = match
			}
		}
		if normalized := strings.ToLower(strings.TrimSpace(applyURL)); normalized != "" {
			if _, exists := byApplyURL[normalized]; !exists {
				byApplyURL[normalized] = match
			}
			if cu, cerr := canonicalizeExtensionURL(applyURL); cerr == nil && cu != "" {
				if _, exists := byApplyURL[strings.ToLower(cu)]; !exists {
					byApplyURL[strings.ToLower(cu)] = match
				}
			}
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	out := make(map[int]extensionBatchStatusMatch, len(lookups))
	for i, lookup := range lookups {
		if lookup.CanonicalURL != "" {
			if match, ok := byCanonical[lookup.CanonicalURL]; ok {
				out[i] = match
				continue
			}
		}
		if lookup.ATSProvider != "" && lookup.ATSTenant != "" && lookup.ExternalJobID != "" {
			if match, ok := byExt[extKey{ats: lookup.ATSProvider, tenant: lookup.ATSTenant, extID: lookup.ExternalJobID}]; ok {
				out[i] = match
				continue
			}
		}
		if lookup.SourceURL != "" {
			if match, ok := byApplyURL[strings.ToLower(strings.TrimSpace(lookup.SourceURL))]; ok {
				out[i] = match
				continue
			}
		}
		if lookup.CanonicalURL != "" {
			if match, ok := byApplyURL[strings.ToLower(lookup.CanonicalURL)]; ok {
				out[i] = match
			}
		}
	}
	if err := r.matchSameJobBatch(ctx, pid, lookups, out); err != nil {
		return nil, err
	}
	return out, r.attachExtensionBatchNotes(ctx, pid, out)
}

// matchSameJobBatch resolves cards no page address matched by the job they
// describe, so a search page marks jobs saved from another website too.
func (r *Repository) matchSameJobBatch(ctx context.Context, pid pgtype.UUID, lookups []ExtensionCaptureLookup, out map[int]extensionBatchStatusMatch) error {
	var candidates []sameJobCandidate
	now := time.Now()
	for i, lookup := range lookups {
		if _, matched := out[i]; matched || lookupSameJobKey(lookup.Company, lookup.Title, lookup.Location, lookup.CanonicalURL) == "" {
			continue
		}
		if candidates == nil {
			loaded, err := r.sameJobCandidates(ctx, pid)
			if err != nil || len(loaded) == 0 {
				return err
			}
			candidates = loaded
		}
		if same, _ := matchSameJob(candidates, lookup, now); same != nil {
			out[i] = extensionBatchStatusMatch{ApplicationID: same.record.ApplicationID, Status: same.status, UpdatedAt: same.updatedAt, SameJob: true}
		}
	}
	return nil
}

// attachExtensionBatchNotes reads notes and tags for the matched rows only,
// not for every application the match scan walked.
func (r *Repository) attachExtensionBatchNotes(ctx context.Context, pid pgtype.UUID, matches map[int]extensionBatchStatusMatch) error {
	if len(matches) == 0 {
		return nil
	}
	ids := make([]string, 0, len(matches))
	for _, match := range matches {
		ids = append(ids, match.ApplicationID)
	}
	rows, err := r.db.Pool().Query(ctx, `
		select id::text, notes, tags
		from linear_job.jobtrace_applications
		where profile_id = $1 and id = any($2::uuid[])
	`, pid, ids)
	if err != nil {
		return err
	}
	defer rows.Close()
	type noted struct {
		notes string
		tags  []string
	}
	byID := make(map[string]noted, len(ids))
	for rows.Next() {
		var id string
		var n noted
		if err := rows.Scan(&id, &n.notes, &n.tags); err != nil {
			return err
		}
		byID[id] = n
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i, match := range matches {
		n := byID[match.ApplicationID]
		match.Notes, match.Tags = n.notes, n.tags
		matches[i] = match
	}
	return nil
}

var extSlugNonAlnumRe = regexp.MustCompile(`[^a-z0-9]+`)

// extensionCompanySlug names the company row captures share. A name with
// letters the slug drops, or too long for it, also carries a hash, so
// different companies do not meet on one row.
func extensionCompanySlug(companyName string) string {
	key := jobparse.CompanyNormalizedKey(companyName)
	slug := strings.Trim(extSlugNonAlnumRe.ReplaceAllString(key, "-"), "-")
	lossy := slug == "" || len(slug) > 52 || strings.ContainsFunc(key, func(r rune) bool { return r > unicode.MaxASCII })
	if len(slug) > 52 {
		slug = strings.Trim(slug[:52], "-")
	}
	if slug == "" {
		slug = "employer"
	}
	if lossy {
		slug += "-" + extensionShortHash(key)
	}
	return "ext-" + slug
}

func extensionShortHash(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:8])
}

// promoteOrLinkExtensionJob connects a captured/by-URL application to a rich
// jobtrace_jobs posting: registering supported ATS boards for ongoing discovery,
// matching an existing canonical public/owned posting by URL or fingerprint, and
// otherwise creating an owner-scoped catalog row so full details, skills,
// compensation and provenance render in the Jobs board & Application detail drawer.
func (r *Repository) promoteOrLinkExtensionJob(ctx context.Context, pid pgtype.UUID, applicationID string, input ExtensionCaptureInput) {
	if r == nil || r.db == nil || applicationID == "" {
		return
	}
	appUID, err := database.ParseUUID(applicationID)
	if err != nil {
		return
	}
	companyName := strings.TrimSpace(input.Company)
	if companyName == "" && input.CanonicalURL != "" {
		companyName = captureCompanyFallback(input.CanonicalURL)
	}

	var currentJobID pgtype.UUID
	var appTitle, appCompany, appLocation, appDesc string
	err = r.db.Pool().QueryRow(ctx, `
select job_id, job_title, job_company, coalesce(capture_payload->>'location', ''), coalesce(capture_payload->>'description', '')
from linear_job.jobtrace_applications
where id = $1::uuid and profile_id = $2::uuid`, appUID, pid).Scan(&currentJobID, &appTitle, &appCompany, &appLocation, &appDesc)
	if err != nil {
		return
	}

	title := strings.TrimSpace(firstNonEmpty(input.Title, appTitle))
	if title == "" || strings.EqualFold(title, "Job application") {
		title = strings.TrimSpace(input.Title)
	}
	companyName = strings.TrimSpace(firstNonEmpty(input.Company, appCompany, companyName))
	location := strings.TrimSpace(firstNonEmpty(input.Location, appLocation))
	desc := strings.TrimSpace(jobparse.NormalizeDescription(firstNonEmpty(input.Description, appDesc)))
	canonApplyURL := jobparse.CanonicalizeApplyURL(firstNonEmpty(input.CanonicalURL, input.SourceURL))

	isRemote := jobparse.InferRemote(location) || jobparse.InferRemote(title)
	compKey := jobparse.CompanyNormalizedKey(companyName)
	dedupeFP := jobparse.BuildDedupeFingerprint(compKey, title, location, isRemote)

	// If already linked, refresh owner-scoped metadata when richer capture details arrive.
	if currentJobID.Valid {
		var existingOwner pgtype.UUID
		if qerr := r.db.Pool().QueryRow(ctx, `select owner_profile_id from linear_job.jobtrace_jobs where id = $1::uuid`, currentJobID).Scan(&existingOwner); qerr == nil && existingOwner == pid {
			skills := SkillsForJob(title, "", desc, nil)
			roleCat := string(roles.Classify(title, ""))
			_, _ = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_jobs
set title = case when title in ('', 'Job application') and $2::text <> '' and $2::text <> 'Job application' then $2::text else title end,
    location = case when location = '' and $3::text <> '' then $3::text else location end,
    remote = (remote or $4::bool),
    description = case when length($5::text) > length(description) and position(description in $5::text) > 0 then $5::text else description end,
    skills = (select coalesce(array_agg(distinct skill order by skill), '{}'::text[]) from unnest(skills || $6::text[]) as skill where trim(skill) <> ''),
    role_category = case when $7::text <> '' and $7::text <> 'other' then $7::text else role_category end,
    last_seen_at = now()
where id = $1::uuid and owner_profile_id = $8::uuid`, currentJobID, title, location, isRemote, desc, skills, roleCat, pid)
		}
		return
	}

	// Step 1: automatically link only an unambiguous exact posting URL owned by this user or direct employer.
	if canonApplyURL != "" {
		var matchedID string
		merr := r.db.Pool().QueryRow(ctx, `
with matches as (
  select winner.id::text as id,
         bool_or($2::text <> '' and j.canonical_apply_url = $2::text) as exact_url
  from linear_job.jobtrace_jobs j
  join linear_job.jobtrace_jobs winner on winner.id = coalesce(j.canonical_job_id, j.id)
  where not j.hidden and not winner.hidden
    and (j.owner_profile_id is null or j.owner_profile_id = $1::uuid)
    and (winner.owner_profile_id is null or winner.owner_profile_id = $1::uuid)
    and $2::text <> '' and j.canonical_apply_url = $2::text
  group by winner.id
), preferred as (
  select id from matches where exact_url or not exists(select 1 from matches where exact_url)
)
select id from preferred where (select count(*) from preferred) = 1`, pid, canonApplyURL).Scan(&matchedID)
		if merr == nil && matchedID != "" {
			if mUID, perr := database.ParseUUID(matchedID); perr == nil {
				_, _ = r.db.Pool().Exec(ctx, `update linear_job.jobtrace_applications set job_id = $2::uuid where id = $1::uuid and job_id is null`, appUID, mUID)
				return
			}
		}
	}

	// Step 2: create an owner-scoped catalog row so clips from LinkedIn, Indeed,
	// Glassdoor, Wellfound, or career sites show with full UI details.
	if title == "" || companyName == "" {
		return
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	compSlug := extensionCompanySlug(companyName)
	var compID pgtype.UUID
	if err := tx.QueryRow(ctx, `
insert into linear_job.jobtrace_companies
  (name, slug, ats_provider, board_token, poll_enabled, auto_created)
values ($1, $2, 'extension', '', false, true)
on conflict (slug) do update set slug = excluded.slug
returning id`, companyName, compSlug).Scan(&compID); err != nil {
		return
	}

	keySeed := pid.String() + "|" + firstNonEmpty(canonApplyURL, input.CanonicalURL, input.SourceURL, companyName+"|"+title)
	extID := "ext-" + extensionShortHash(keySeed)
	skills := SkillsForJob(title, "", desc, nil)
	if skills == nil {
		skills = []string{}
	}
	roleCat := string(roles.Classify(title, ""))
	workMode := jobparse.DeriveWorkMode("", isRemote, location, title, desc)
	empType := jobparse.DeriveEmploymentType("", title, desc)
	seniority := jobparse.DeriveSeniority(title, "")
	spons, sponsDetails := jobparse.ExtractSponsorshipDetails(title, desc, nil)
	restrictions := policyrules.RequirementCodes(title + "\n" + desc)
	if restrictions == nil {
		restrictions = []string{}
	}
	applyURL := firstNonEmpty(input.CanonicalURL, input.SourceURL)
	srcPrio := jobparse.SourcePriority("extension")

	var jobID pgtype.UUID
	if err := tx.QueryRow(ctx, `
insert into linear_job.jobtrace_jobs (
  company_id, external_id, title, location, remote, department, apply_url, content_hash,
  status, description, skills, role_category, dedupe_fingerprint, canonical_apply_url,
  source_priority, sponsorship, sponsorship_details, work_mode, employment_type, seniority,
  owner_profile_id, work_restrictions
) values (
  $1::uuid, $2, $3, $4, $5, '', $6, $7,
  'active', $8, $9::text[], $10, $11, $12,
  $13, $14, $15, $16, $17, $18,
  $19::uuid, $20::text[]
)
on conflict (company_id, external_id) do update
  set title = excluded.title,
      location = case when excluded.location <> '' then excluded.location else jobtrace_jobs.location end,
      remote = (jobtrace_jobs.remote or excluded.remote),
      description = case when length(excluded.description) > length(jobtrace_jobs.description) and position(jobtrace_jobs.description in excluded.description) > 0 then excluded.description else jobtrace_jobs.description end,
      skills = (select coalesce(array_agg(distinct skill order by skill), '{}'::text[]) from unnest(jobtrace_jobs.skills || excluded.skills) as skill where trim(skill) <> ''),
      role_category = case when excluded.role_category <> '' and excluded.role_category <> 'other' then excluded.role_category else jobtrace_jobs.role_category end,
      work_mode = case when excluded.work_mode <> '' then excluded.work_mode else jobtrace_jobs.work_mode end,
      employment_type = case when excluded.employment_type <> '' then excluded.employment_type else jobtrace_jobs.employment_type end,
      seniority = case when excluded.seniority <> '' then excluded.seniority else jobtrace_jobs.seniority end,
      work_restrictions = array(select distinct r from unnest(jobtrace_jobs.work_restrictions || excluded.work_restrictions) as r order by r),
      last_seen_at = now(),
      status = 'active'
returning id`,
		compID, extID, title, location, isRemote, applyURL, extensionShortHash(title+"|"+location),
		desc, skills, roleCat, dedupeFP, canonApplyURL,
		srcPrio, spons, sponsDetails, workMode, empType, seniority, pid, restrictions,
	).Scan(&jobID); err != nil {
		slog.Warn("jobs: extension job promote failed", "error", err)
		return
	}

	sightingSource := strings.TrimSpace(input.ATSProvider)
	if sightingSource == "" || sightingSource == "generic" {
		sightingSource = "extension"
	}
	q := r.db.Q.WithTx(tx)
	if err := q.UpsertJobSourceSighting(ctx, postgres.UpsertJobSourceSightingParams{
		CanonicalJobID: jobID,
		SourceJobID:    jobID,
		Source:         jobparse.SanitizeText(sightingSource),
		CompanyName:    jobparse.SanitizeText(companyName),
		ExternalID:     extID,
		ApplyUrl:       jobparse.SanitizeText(applyURL),
	}); err != nil {
		slog.Warn("jobs: extension job source sighting upsert failed", "error", err)
		return
	}

	if _, err := tx.Exec(ctx, `update linear_job.jobtrace_applications set job_id = $2::uuid where id = $1::uuid and job_id is null`, appUID, jobID); err != nil {
		slog.Warn("jobs: extension job link application failed", "error", err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		slog.Warn("jobs: extension job promote commit failed", "error", err)
	}
}
