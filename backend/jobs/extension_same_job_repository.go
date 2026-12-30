package jobs

import (
	"context"
	"encoding/json"
	"net/url"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

const (
	matchedBySameJob     = "sameJob"
	matchedBySeenOn      = "seenOn"
	maxSameJobCandidates = 3000
	maxJobSightings      = 12
	// A posting this old is likely a new opening under the old title.
	sameJobFreshness = 180 * 24 * time.Hour
)

const (
	duplicateAnotherPosting = "another_posting"
	duplicateUnclearPlace   = "unclear_place"
	duplicateOlder          = "older"
)

// JobSighting is another website an application's job was found on.
type JobSighting struct {
	URL         string    `json:"url"`
	Site        string    `json:"site"`
	FirstSeenAt time.Time `json:"firstSeenAt"`
}

// PossibleDuplicate is a saved application that may be the job on a page, but
// not surely: the person decides.
type PossibleDuplicate struct {
	ApplicationID string     `json:"applicationId"`
	Status        string     `json:"status"`
	Title         string     `json:"title"`
	Company       string     `json:"company"`
	Location      string     `json:"location,omitempty"`
	SourceURL     string     `json:"sourceUrl,omitempty"`
	Site          string     `json:"site,omitempty"`
	AppliedAt     *time.Time `json:"appliedAt,omitempty"`
	SavedAt       time.Time  `json:"savedAt"`
	Reason        string     `json:"reason"`
}

type sameJobCandidate struct {
	record     ExtensionCaptureRecord
	status     string
	title      string
	company    string
	location   string
	keys       [2]string
	appliedAt  *time.Time
	createdAt  time.Time
	updatedAt  time.Time
	sightedURL []string
}

func jobSite(rawURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www.")
}

// lookupSameJobKey is "" when the page names no employer: a host name standing
// in for the company would join unrelated jobs on one board.
func lookupSameJobKey(company, title, location, pageURL string) string {
	if strings.EqualFold(strings.TrimSpace(company), captureCompanyFallback(pageURL)) {
		return ""
	}
	return jobparse.SameJobKey(company, title, location)
}

func (r *Repository) sameJobCandidates(ctx context.Context, pid pgtype.UUID) ([]sameJobCandidate, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select a.id::text, a.source_url, a.canonical_url, a.ats_provider, a.ats_tenant, a.external_job_id,
			a.status, a.job_title, a.job_company,
			coalesce(a.capture_payload->>'title', ''), coalesce(a.capture_payload->>'company', ''),
			coalesce(nullif(a.capture_payload->>'location', ''), j.location, ''),
			coalesce(a.capture_payload->'seenOn', '[]'::jsonb), coalesce(a.capture_payload->>'applyUrl', ''),
			coalesce(j.apply_url, ''), a.applied_at, a.created_at, a.updated_at
		from jobs.jobtrace_applications a
		left join jobs.jobtrace_jobs j on j.id = a.job_id
		where a.profile_id = $1
		order by a.updated_at desc, a.id desc
		limit $2
	`, pid, maxSameJobCandidates)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	candidates := make([]sameJobCandidate, 0, 64)
	for rows.Next() {
		var c sameJobCandidate
		var capturedTitle, capturedCompany, capturedApplyURL, applyURL string
		var seenOn json.RawMessage
		if err := rows.Scan(&c.record.ApplicationID, &c.record.SourceURL, &c.record.CanonicalURL, &c.record.ATSProvider,
			&c.record.ATSTenant, &c.record.ExternalJobID, &c.status, &c.title, &c.company,
			&capturedTitle, &capturedCompany, &c.location, &seenOn, &capturedApplyURL, &applyURL, &c.appliedAt, &c.createdAt, &c.updatedAt); err != nil {
			return nil, err
		}
		page := firstNonBlank(c.record.CanonicalURL, c.record.SourceURL, applyURL)
		c.keys = [2]string{
			lookupSameJobKey(c.company, c.title, c.location, page),
			lookupSameJobKey(firstNonBlank(capturedCompany, c.company), firstNonBlank(capturedTitle, c.title), c.location, page),
		}
		if c.keys[0] == "" && c.keys[1] == "" {
			continue
		}
		c.sightedURL = []string{page, extensionApplyURL(capturedApplyURL), extensionApplyURL(applyURL)}
		for _, sighting := range decodeJobSightings(seenOn) {
			c.sightedURL = append(c.sightedURL, sighting.URL)
		}
		if c.record.SourceURL == "" {
			c.record.SourceURL = page
		}
		candidates = append(candidates, c)
	}
	return candidates, rows.Err()
}

func (c *sameJobCandidate) hasKey(key string) bool {
	return key != "" && (c.keys[0] == key || c.keys[1] == key)
}

func (c *sameJobCandidate) possible(reason string) *PossibleDuplicate {
	return &PossibleDuplicate{
		ApplicationID: c.record.ApplicationID, Status: c.status, Title: c.title, Company: c.company, Location: c.location,
		SourceURL: c.record.SourceURL, Site: jobSite(c.record.SourceURL), AppliedAt: c.appliedAt, SavedAt: c.createdAt, Reason: reason,
	}
}

// anotherPosting reports a different opening under the same title: another
// requisition on the same applicant system, or another ad on the same site. An
// ad this job was already found on is never one.
func (c *sameJobCandidate) anotherPosting(lookup ExtensionCaptureLookup) bool {
	sameSite, bare := false, false
	for _, seen := range c.sightedURL {
		if !jobparse.SameJobSite(lookup.CanonicalURL, seen) {
			continue
		}
		switch {
		case sameAd(lookup.CanonicalURL, seen):
			return false
		case numberLeftOut(lookup.CanonicalURL, seen):
			bare = true
		default:
			sameSite = true
		}
	}
	if bare && !sameSite {
		return false
	}
	if lookup.ATSProvider != "" && lookup.ATSProvider != "generic" && lookup.ATSProvider == c.record.ATSProvider &&
		lookup.ExternalJobID != "" && c.record.ExternalJobID != "" {
		return lookup.ExternalJobID != c.record.ExternalJobID
	}
	return sameSite
}

// numberLeftOut reports a ZipRecruiter link saved before its posting number was
// kept: it names the employer, title and city, but not which of its ads.
func numberLeftOut(link, saved string) bool {
	numbered, err := url.Parse(link)
	bare, bareErr := url.Parse(saved)
	return err == nil && bareErr == nil && strings.HasSuffix(jobSite(link), "ziprecruiter.com") &&
		numbered.Query().Get("jid") != "" && bare.RawQuery == "" && numbered.Path == bare.Path
}

// sameAd reports two links on one site that open the same posting.
func sameAd(a, b string) bool {
	if id := jobparse.BoardPostingID(a); id != "" {
		return id == jobparse.BoardPostingID(b)
	}
	return oneJobPath(a, b)
}

// oneJobPath is true for a posting and its own apply page, not for a list of
// jobs and one posting under it.
func oneJobPath(a, b string) bool {
	left, lerr := url.Parse(a)
	right, rerr := url.Parse(b)
	if lerr != nil || rerr != nil || left.RawQuery != right.RawQuery {
		return false
	}
	short, long := strings.TrimSuffix(left.Path, "/")+"/", strings.TrimSuffix(right.Path, "/")+"/"
	if len(short) > len(long) {
		short, long = long, short
	}
	rest, under := strings.CutPrefix(long, short)
	step, _, _ := strings.Cut(rest, "/")
	return under && strings.Count(short, "/") > 2 && (step == "" || strings.Contains(strings.ToLower(step), "appl"))
}

// matchSameJob finds the saved application for the job a lookup describes, on
// whatever website it was saved from. It returns a sure match, or else the
// closest saved job that only may be the same one.
func matchSameJob(candidates []sameJobCandidate, lookup ExtensionCaptureLookup, now time.Time) (*sameJobCandidate, *PossibleDuplicate) {
	key := lookupSameJobKey(lookup.Company, lookup.Title, lookup.Location, lookup.CanonicalURL)
	if key == "" {
		return nil, nil
	}
	var same *sameJobCandidate
	var unclear []*sameJobCandidate
	var possible *PossibleDuplicate
	suggest := func(c *sameJobCandidate, reason string) {
		if possible == nil {
			possible = c.possible(reason)
		}
	}
	for i := range candidates {
		c := &candidates[i]
		if !c.hasKey(key) {
			continue
		}
		place := jobparse.CompareJobPlaces(lookup.Location, c.location)
		if place == jobparse.PlaceDifferent {
			continue
		}
		switch {
		case c.anotherPosting(lookup):
			suggest(c, duplicateAnotherPosting)
		case now.Sub(c.updatedAt) > sameJobFreshness:
			suggest(c, duplicateOlder)
		case place == jobparse.PlaceSame:
			// Of two saved copies, the one further along is the one to show.
			if same == nil || (same.status == "saved" && c.status != "saved") {
				same = c
			}
		default:
			unclear = append(unclear, c)
		}
	}
	if same != nil {
		return same, nil
	}
	if len(unclear) == 1 && possible == nil &&
		(strings.TrimSpace(lookup.Location) == "" || strings.TrimSpace(unclear[0].location) == "") {
		return unclear[0], nil
	}
	if len(unclear) > 0 {
		return nil, unclear[0].possible(duplicateUnclearPlace)
	}
	return nil, possible
}

func (r *Repository) findSameJobCapture(ctx context.Context, pid pgtype.UUID, lookup ExtensionCaptureLookup) (*ExtensionCaptureRecord, *PossibleDuplicate, error) {
	if lookupSameJobKey(lookup.Company, lookup.Title, lookup.Location, lookup.CanonicalURL) == "" {
		return nil, nil, nil
	}
	candidates, err := r.sameJobCandidates(ctx, pid)
	if err != nil {
		return nil, nil, err
	}
	same, possible := matchSameJob(candidates, lookup, time.Now())
	if same == nil {
		return nil, possible, nil
	}
	record := same.record
	record.MatchedBy = matchedBySameJob
	err = r.db.Pool().QueryRow(ctx, `
		select detection_payload from jobs.jobtrace_applications where id = $1::uuid and profile_id = $2
	`, record.ApplicationID, pid).Scan(&record.Detection)
	if database.IsNoRows(err) {
		return nil, nil, nil
	}
	return &record, nil, err
}

// FindPossibleDuplicate names a saved application that may be the looked-up
// job when no application surely is.
func (r *Repository) FindPossibleDuplicate(ctx context.Context, profileID string, lookup ExtensionCaptureLookup) (*PossibleDuplicate, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	_, possible, err := r.findSameJobCapture(ctx, pid, lookup)
	return possible, err
}

// FindSavedSameJob returns the application saved for the catalog job from
// another website, or "" when there is none or the job itself is tracked.
func (r *Repository) FindSavedSameJob(ctx context.Context, profileID, jobID string) (string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", err
	}
	var lookup ExtensionCaptureLookup
	var applyURL string
	var tracked bool
	err = r.db.Pool().QueryRow(ctx, `
		select j.title, coalesce(c.name, ''), j.location, j.apply_url, exists (
			select 1 from jobs.jobtrace_applications a
			where a.profile_id = $1 and a.job_id in (j.id, j.canonical_job_id)
		)
		from jobs.jobtrace_jobs j
		left join jobs.jobtrace_companies c on c.id = j.company_id
		where j.id = $2::uuid
	`, pid, jobID).Scan(&lookup.Title, &lookup.Company, &lookup.Location, &applyURL, &tracked)
	if database.IsNoRows(err) || (err == nil && tracked) {
		return "", nil
	}
	if err != nil {
		return "", err
	}
	lookup.CanonicalURL = extensionApplyURL(applyURL)
	lookup.SourceURL = lookup.CanonicalURL
	record, err := r.FindExtensionCapture(ctx, profileID, lookup)
	if err != nil || record == nil {
		return "", err
	}
	if record.MatchedBy == matchedBySameJob && lookup.CanonicalURL != "" {
		if err := r.recordJobSighting(ctx, pid, record.ApplicationID, lookup.CanonicalURL); err != nil {
			return "", err
		}
	}
	return record.ApplicationID, nil
}

func decodeJobSightings(raw json.RawMessage) []JobSighting {
	var sightings []JobSighting
	if len(raw) == 0 || json.Unmarshal(raw, &sightings) != nil {
		return nil
	}
	return sightings
}

// recordJobSighting adds the page to the websites the application's job was
// found on, so the next visit there matches its URL directly.
func (r *Repository) recordJobSighting(ctx context.Context, pid pgtype.UUID, applicationID, pageURL string) error {
	site := jobSite(pageURL)
	if site == "" {
		return nil
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var sourceURL, canonicalURL string
	var raw json.RawMessage
	err = tx.QueryRow(ctx, `
		select source_url, canonical_url, coalesce(capture_payload->'seenOn', '[]'::jsonb)
		from jobs.jobtrace_applications
		where id = $1::uuid and profile_id = $2
		for update
	`, applicationID, pid).Scan(&sourceURL, &canonicalURL, &raw)
	if database.IsNoRows(err) {
		return nil
	}
	if err != nil {
		return err
	}
	sightings := decodeJobSightings(raw)
	source := canonicalURL == pageURL && (sourceURL == "" || jobparse.SameJobSite(sourceURL, pageURL))
	if source || len(sightings) >= maxJobSightings {
		return nil
	}
	for _, sighting := range sightings {
		if sighting.URL == pageURL {
			return nil
		}
	}
	encoded, err := json.Marshal(append(sightings, JobSighting{URL: pageURL, Site: site, FirstSeenAt: time.Now().UTC().Truncate(time.Second)}))
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `
		update jobs.jobtrace_applications
		set capture_payload = jsonb_set(capture_payload, '{seenOn}', $3::jsonb), updated_at = now()
		where id = $1::uuid and profile_id = $2
	`, applicationID, pid, encoded); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// attachSameJobCapture folds a capture from another website into the saved
// application. The first website stays the source; the new page only fills what
// is empty, the application's own link included, and joins seenOn.
func (r *Repository) attachSameJobCapture(ctx context.Context, pid pgtype.UUID, existing *ExtensionCaptureRecord, input ExtensionCaptureInput) (ExtensionCaptureRecord, error) {
	pageURL := input.CanonicalURL
	if firstNonBlank(existing.CanonicalURL, existing.SourceURL) != "" {
		input.SourceURL = existing.SourceURL
		input.CanonicalURL = firstNonBlank(existing.CanonicalURL, pageURL)
		if jobparse.IsATSProvider(existing.ATSProvider) || !jobparse.IsATSProvider(input.ATSProvider) {
			input.ATSProvider, input.ATSTenant, input.ExternalJobID = "generic", "", ""
		}
	}
	kept, err := r.captureFieldsAlreadyKnown(ctx, pid, existing.ApplicationID)
	if err != nil {
		return ExtensionCaptureRecord{}, err
	}
	input.CapturePayload = withoutJSONFields(input.CapturePayload, kept)
	updated, err := resolveExistingExtensionCapture(ctx, r.db.Pool(), pid, existing, input)
	if err != nil {
		return ExtensionCaptureRecord{}, err
	}
	return updated, r.recordJobSighting(ctx, pid, updated.ApplicationID, pageURL)
}

func (r *Repository) captureFieldsAlreadyKnown(ctx context.Context, pid pgtype.UUID, applicationID string) (map[string]bool, error) {
	var fields []string
	err := r.db.Pool().QueryRow(ctx, `
		select coalesce(array_agg(field.key) filter (where field.key is not null), '{}'::text[]) || case when coalesce(max(j.location), '') <> '' then '{location}'::text[] else '{}' end
		from jobs.jobtrace_applications a
		left join jobs.jobtrace_jobs j on j.id = a.job_id
		left join lateral jsonb_each(a.capture_payload) field on field.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)
		where a.id = $1::uuid and a.profile_id = $2
	`, applicationID, pid).Scan(&fields)
	if err != nil {
		return nil, err
	}
	known := make(map[string]bool, len(fields))
	for _, field := range fields {
		known[field] = true
	}
	return known, nil
}

func withoutJSONFields(raw json.RawMessage, drop map[string]bool) json.RawMessage {
	var fields map[string]json.RawMessage
	if json.Unmarshal(raw, &fields) != nil {
		return json.RawMessage(`{}`)
	}
	for name := range fields {
		if drop[name] {
			delete(fields, name)
		}
	}
	out, err := json.Marshal(fields)
	if err != nil || fields == nil {
		return json.RawMessage(`{}`)
	}
	return out
}
