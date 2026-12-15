package ingest

import (
	"context"
	"net/url"
	"regexp"
	"strings"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

// SanitizeText removes NUL bytes (which Postgres rejects with SQLSTATE 22021)
// and repairs invalid UTF-8 sequences before persistence.
func SanitizeText(s string) string {
	if s == "" {
		return ""
	}
	if strings.IndexByte(s, 0) >= 0 {
		s = strings.ReplaceAll(s, "\x00", "")
	}
	if !strings.ContainsRune(s, '\uFFFD') {
		s = strings.ToValidUTF8(s, "")
	} else {
		s = strings.ToValidUTF8(s, "")
	}
	return s
}

// SourcePriority ranks how authoritative a job source is when selecting the
// canonical primary posting in a duplicate cluster.
func SourcePriority(provider string) int32 {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "greenhouse", "lever", "ashby", "workable", "recruitee",
		"smartrecruiters", "workday", "rippling", "gem", "breezy",
		"personio", "bamboohr", "eightfold", "oraclehcm", "amazon",
		"atlassian", "successfactors", "pinpoint", "teamtailor",
		"dover", "jazzhr", "jobvite", "comeet", "icims", "phenom", "taleo", "oorwin", "bullhorn":
		return 100
	case "career_jsonld":
		return 90
	case "manual":
		return 85
	case "simplify_newgrad", "simplify_internships", "usajobs":
		return 70
	case "yc_jobs":
		return 65
	case "hn_whoishiring", "hn_jobs", "extension":
		return 60
	case "serpapi", "jsearch":
		return 55
	default:
		return 30
	}
}

var trackingQueryParams = map[string]bool{
	"gh_src": true, "lever-source": true, "ref": true, "source": true,
	"src": true, "trk": true, "si": true, "fbclid": true, "gclid": true,
	"mc_cid": true, "mc_eid": true, "ref_id": true, "referrer": true,
}

var postingApplyURL = regexp.MustCompile(`^(?:(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io/[^/?]+/jobs/[0-9]+|jobs\.lever\.co/[^/?]+/[0-9a-f-]{36}|jobs\.ashbyhq\.com/[^/?]+/[0-9a-f-]{36})(?:[/?#]|$)`)

// CanonicalizeApplyURL normalizes an apply URL for cross-source deduplication:
// lowercases host, drops leading "www.", removes anchors and tracking query params.
// Hash-router paths identify distinct requisitions and must remain in the key.
func CanonicalizeApplyURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	host = strings.TrimPrefix(host, "www.")
	q := u.Query()
	for k := range q {
		lk := strings.ToLower(k)
		if strings.HasPrefix(lk, "utm_") || trackingQueryParams[lk] {
			q.Del(k)
		}
	}
	path := strings.TrimRight(u.Path, "/")
	if path == "" {
		path = "/"
	}
	out := host + path
	if encoded := q.Encode(); encoded != "" {
		out += "?" + encoded
	}
	if strings.HasPrefix(u.Fragment, "/") || strings.HasPrefix(u.Fragment, "!/") {
		out += "#" + u.EscapedFragment()
	}
	return out
}

var (
	fpParenOrBracketRe = regexp.MustCompile(`\(([^)]*)\)|\[([^\]]*)\]`)
	fpNoiseContentRe   = regexp.MustCompile(`(?i)^\s*(?:fully\s+)?(?:remote|hybrid|onsite|on-?site|in[- ]?office|in[- ]?person|wfh|anywhere|m/f/d|f/m/d|f/m/x|d/f/m|all\s+genders?|any\s+gender|full[- ]?time|part[- ]?time|us|usa|u\.s\.a?\.|uk|gb|eu|emea|apac|latam|americas|north america|canada|germany|relocation(?:\s+available)?|remote\s*[-–/:]\s*[a-z0-9\s,./-]+)\s*$`)
	fpNonAlnumRe       = regexp.MustCompile(`[^a-z0-9]+`)
)

func cleanTitleForFingerprint(title string) string {
	stripped := fpParenOrBracketRe.ReplaceAllStringFunc(title, func(match string) string {
		if len(match) < 2 {
			return match
		}
		inner := match[1 : len(match)-1]
		if fpNoiseContentRe.MatchString(inner) {
			return " "
		}
		return " " + inner + " "
	})
	return strings.TrimSpace(fpNonAlnumRe.ReplaceAllString(strings.ToLower(stripped), ""))
}

// BuildDedupeFingerprint builds a deterministic cross-source matching key over
// (company identity, normalized role title, remote+country or city+country bucket).
func BuildDedupeFingerprint(companyKey, title, location string, remote bool) string {
	cKey := strings.TrimSpace(fpNonAlnumRe.ReplaceAllString(strings.ToLower(companyKey), ""))
	if cKey == "" {
		return ""
	}
	tClean := cleanTitleForFingerprint(title)
	if tClean == "" {
		return ""
	}
	country := fpNonAlnumRe.ReplaceAllString(strings.ToLower(resolveSimpleCountry(location)), "")
	city := fpNonAlnumRe.ReplaceAllString(strings.ToLower(primaryLocCity(location)), "")

	bucket := "onsite"
	if remote || inferRemote(location) {
		if country != "" {
			bucket = "remote:" + country
		} else {
			bucket = "remote"
		}
	} else if city != "" && country != "" {
		bucket = city + ":" + country
	} else if city != "" {
		bucket = city
	} else if country != "" {
		bucket = country
	} else if loc := strings.TrimSpace(fpNonAlnumRe.ReplaceAllString(strings.ToLower(location), "")); loc != "" {
		bucket = loc
		if len(bucket) > 24 {
			bucket = bucket[:24]
		}
	}
	return cKey + "|" + tClean + "|" + bucket
}

var (
	sponsorYesRe      = regexp.MustCompile(`(?i)\b(?:visa sponsorship (?:is )?available|will sponsor|sponsorship provided|h-?1b sponsorship|o-?1 sponsorship|sponsorship offered)\b`)
	sponsorNoRe       = regexp.MustCompile(`(?i)\b(?:unable to sponsor|cannot sponsor|no (?:visa )?sponsorship|without (?:visa )?sponsorship|will not sponsor|must be authorized to work [^.;]{0,40}without sponsorship)\b`)
	clearanceRe       = regexp.MustCompile(`(?i)\b(?:ts/sci|top\s+secret(?:\s+clearance)?|(?:security|secret|active)\s+clearance|itar)\b`)
	citizenshipRe     = regexp.MustCompile(`(?i)\b(?:u\.?s\.?\s+citizen(?:ship|s)?|citizenship\s+(?:is\s+)?required|must\s+be\s+a\s+citizen)\b`)
	restrictionPrefix = regexp.MustCompile(`(?i)\b(?:no|optional|without|(?:do|does|did|will)\s+not\s+(?:require|need))\s+(?:(?:a|an|any|current|active)\s+)*$`)
	restrictionSuffix = regexp.MustCompile(`(?i)^\s+(?:(?:is|are|will\s+be)\s+)?(?:not\s+(?:required|needed|necessary|mandatory)|unnecessary|optional|preferred)\b`)
	relocationOfferRe = regexp.MustCompile(`(?i)\b(?:relocation (?:assistance|package|provided|available|included))\b`)
)

// WorkAuthorizationRestrictions reports clearance and citizenship requirements from posting text.
func WorkAuthorizationRestrictions(text string) (clearance, citizenship bool) {
	return hasRestriction(text, clearanceRe), hasRestriction(text, citizenshipRe)
}

func hasRestriction(text string, pattern *regexp.Regexp) bool {
	for _, match := range pattern.FindAllStringIndex(text, -1) {
		if !restrictionPrefix.MatchString(text[:match[0]]) && !restrictionSuffix.MatchString(text[match[1]:]) {
			return true
		}
	}
	return false
}

// ExtractSponsorshipDetails derives explicit visa/work-auth signals from
// posting text combined with any feed-provided Sponsorship boolean.
func ExtractSponsorshipDetails(title, description string, explicit *bool) (pgtype.Bool, string) {
	blob := title + "\n" + description
	clearance, citizenship := WorkAuthorizationRestrictions(blob)
	switch {
	case sponsorNoRe.MatchString(blob):
		if clearance || citizenship {
			return pgtype.Bool{Bool: false, Valid: true}, "no_sponsorship_clearance"
		}
		return pgtype.Bool{Bool: false, Valid: true}, "no_sponsorship"
	case clearance || citizenship:
		return pgtype.Bool{Bool: false, Valid: true}, "clearance_or_citizenship"
	case sponsorYesRe.MatchString(blob):
		return pgtype.Bool{Bool: true, Valid: true}, "visa_sponsorship_available"
	case explicit != nil:
		if *explicit {
			if relocationOfferRe.MatchString(blob) {
				return pgtype.Bool{Bool: true, Valid: true}, "visa_sponsorship_and_relocation"
			}
			return pgtype.Bool{Bool: true, Valid: true}, "visa_sponsorship_available"
		}
		return pgtype.Bool{Bool: false, Valid: true}, "no_sponsorship"
	case relocationOfferRe.MatchString(blob):
		return pgtype.Bool{}, "relocation_offered"
	default:
		return pgtype.Bool{}, ""
	}
}

// ClusterJobInput describes a newly upserted or swept job for cross-source deduplication.
type ClusterJobInput struct {
	JobID              pgtype.UUID
	CompanyID          pgtype.UUID
	CanonicalCompanyID pgtype.UUID
	Title              string
	Location           string
	Remote             bool
	CanonicalApplyURL  string
	DedupeFingerprint  string
	SourcePriority     int32
	Provider           string
	CompanyName        string
	ExternalID         string
	ApplyURL           string
}

var (
	fuzzyNoiseRe = regexp.MustCompile(`[^a-z0-9\s+#]+`)
	fuzzyStopSet = map[string]bool{
		"a": true, "an": true, "and": true, "at": true, "for": true,
		"hybrid": true, "in": true, "of": true, "on": true, "onsite": true,
		"or": true, "remote": true, "the": true, "to": true, "with": true,
	}
)

func titleTokenSet(title string) map[string]bool {
	clean := fuzzyNoiseRe.ReplaceAllString(strings.ToLower(strings.TrimSpace(title)), " ")
	out := map[string]bool{}
	for _, tok := range strings.Fields(clean) {
		if fuzzyStopSet[tok] {
			continue
		}
		out[tok] = true
	}
	return out
}

// TitleTokenJaccard returns the Jaccard overlap (0..1) of meaningful title tokens.
func TitleTokenJaccard(a, b string) float64 {
	sa := titleTokenSet(a)
	sb := titleTokenSet(b)
	if len(sa) == 0 || len(sb) == 0 {
		return 0
	}
	// Avoid false-merging single-word generic titles like "Engineer" vs "Engineer".
	if len(sa) < 2 && len(sb) < 2 && strings.TrimSpace(strings.ToLower(a)) != strings.TrimSpace(strings.ToLower(b)) {
		return 0
	}
	inter := 0
	for k := range sa {
		if sb[k] {
			inter++
		}
	}
	union := len(sa) + len(sb) - inter
	if union == 0 {
		return 0
	}
	return float64(inter) / float64(union)
}

func primaryLocCity(loc string) string {
	lower := strings.ToLower(strings.TrimSpace(loc))
	lower = strings.TrimPrefix(lower, "hybrid -")
	lower = strings.TrimPrefix(lower, "hybrid")
	lower = strings.TrimPrefix(lower, "remote -")
	lower = strings.TrimSpace(lower)
	if lower == "" || lower == "remote" || lower == "anywhere" {
		return ""
	}
	if comma := strings.IndexByte(lower, ','); comma > 0 {
		lower = lower[:comma]
	}
	if paren := strings.IndexByte(lower, '('); paren > 0 {
		lower = lower[:paren]
	}
	return strings.TrimSpace(lower)
}

// LocationsCompatibleForFuzzy keeps distinct office cities or incompatible
// remote country scopes apart while allowing formatting differences (e.g.
// "Chicago, IL" vs "Chicago, Illinois, US") or compatible remote roles to cluster.
func LocationsCompatibleForFuzzy(locA string, remA bool, locB string, remB bool) bool {
	cA := resolveSimpleCountry(locA)
	cB := resolveSimpleCountry(locB)
	if cA != "" && cB != "" && cA != cB {
		return false
	}
	if remA && remB {
		return true
	}
	ca := primaryLocCity(locA)
	cb := primaryLocCity(locB)
	if ca == "" && cb == "" {
		return remA == remB
	}
	if ca == "" || cb == "" {
		return remA == remB
	}
	return ca == cb || strings.Contains(ca, cb) || strings.Contains(cb, ca)
}

// clusterUpsertedJob deduplicates a newly upserted job against active canonical
// postings across all sources (exact apply URL/fingerprint first, then fuzzy
// same-employer Jaccard >= 0.85), selects the highest-priority primary, merges
// missing metadata onto the canonical parent, and logs the source sighting.
func clusterUpsertedJob(ctx context.Context, q *postgres.Queries, in ClusterJobInput) (string, bool, error) {
	currentID, err := q.ResolveCanonicalJobID(ctx, in.JobID)
	if err != nil {
		return in.JobID.String(), false, err
	}
	if currentID != in.JobID.String() {
		winner, err := database.ParseUUID(currentID)
		if err != nil {
			return in.JobID.String(), false, err
		}
		if err := q.MergeJobRichFieldsToCanonical(ctx, postgres.MergeJobRichFieldsToCanonicalParams{
			WinnerID: winner, SourceID: in.JobID,
		}); err != nil {
			return currentID, false, err
		}
		return currentID, true, recordJobSourceSighting(ctx, q, in, winner)
	}

	candID := pgtype.UUID{}
	var candPriority int32

	cand, err := q.FindCanonicalDuplicateCandidate(ctx, postgres.FindCanonicalDuplicateCandidateParams{
		JobID:             in.JobID,
		CanonicalApplyUrl: in.CanonicalApplyURL,
		DedupeFingerprint: in.DedupeFingerprint,
		PostingApplyUrl:   postingApplyURL.MatchString(in.CanonicalApplyURL),
	})
	if err != nil && !database.IsNoRows(err) {
		return in.JobID.String(), false, err
	}
	if err == nil && cand.ID != "" {
		if parsed, perr := database.ParseUUID(cand.ID); perr == nil {
			candID = parsed
			candPriority = cand.SourcePriority
		}
	}

	// Layer 3: fuzzy same-employer match (token Jaccard >= 0.85 + compatible locations).
	if !candID.Valid && in.CompanyID.Valid && strings.TrimSpace(in.Title) != "" {
		siblings, serr := q.ListSameEmployerCanonicalJobs(ctx, postgres.ListSameEmployerCanonicalJobsParams{
			JobID:              in.JobID,
			CompanyID:          in.CompanyID,
			CanonicalCompanyID: in.CanonicalCompanyID,
		})
		if serr == nil {
			bestScore := 0.85
			for _, sib := range siblings {
				score := TitleTokenJaccard(in.Title, sib.Title)
				if score < bestScore {
					continue
				}
				if !LocationsCompatibleForFuzzy(in.Location, in.Remote, sib.Location, sib.Remote) {
					continue
				}
				if parsed, perr := database.ParseUUID(sib.ID); perr == nil {
					bestScore = score
					candID = parsed
					candPriority = sib.SourcePriority
				}
			}
		}
	}

	winnerUUID := in.JobID
	merged := false
	if candID.Valid {
		allowed, err := canMergeAutomatically(ctx, q, in.JobID, candID)
		if err != nil {
			return in.JobID.String(), false, err
		}
		if allowed {
			winnerUUID, merged, err = mergeJobPair(ctx, q, in.JobID, in.SourcePriority, candID, candPriority)
			if err != nil {
				return in.JobID.String(), false, err
			}
		}
	}

	return winnerUUID.String(), merged, recordJobSourceSighting(ctx, q, in, winnerUUID)
}

func canMergeAutomatically(ctx context.Context, q *postgres.Queries, a, b pgtype.UUID) (bool, error) {
	locked, err := q.LockAutomaticJobMerge(ctx, postgres.LockAutomaticJobMergeParams{JobA: a, JobB: b})
	if err != nil || len(locked) != 2 {
		return false, err
	}
	conflict, err := q.JobClustersConflict(ctx, postgres.JobClustersConflictParams{JobA: a, JobB: b})
	return !conflict, err
}

func recordJobSourceSighting(ctx context.Context, q *postgres.Queries, in ClusterJobInput, winner pgtype.UUID) error {
	return q.UpsertJobSourceSighting(ctx, postgres.UpsertJobSourceSightingParams{
		CanonicalJobID: winner,
		SourceJobID:    in.JobID,
		Source:         SanitizeText(in.Provider),
		CompanyName:    SanitizeText(in.CompanyName),
		ExternalID:     SanitizeText(in.ExternalID),
		ApplyUrl:       SanitizeText(in.ApplyURL),
	})
}

func mergeJobPair(ctx context.Context, q *postgres.Queries, jobID pgtype.UUID, jobPriority int32, candUUID pgtype.UUID, candPriority int32) (pgtype.UUID, bool, error) {
	if jobID == candUUID {
		return jobID, false, nil
	}
	winner, loser, childMerged := candUUID, jobID, true
	if jobPriority > candPriority {
		winner, loser, childMerged = jobID, candUUID, false
	}
	if err := q.MarkJobDuplicateOf(ctx, postgres.MarkJobDuplicateOfParams{
		WinnerID: winner,
		ChildID:  loser,
	}); err != nil {
		return jobID, false, err
	}
	if err := q.RepointJobSourceSightings(ctx, postgres.RepointJobSourceSightingsParams{
		WinnerID: winner,
		OldID:    loser,
	}); err != nil {
		return jobID, false, err
	}
	if err := q.DeleteOldJobSourceSightings(ctx, postgres.DeleteOldJobSourceSightingsParams{
		OldID:    loser,
		WinnerID: winner,
	}); err != nil {
		return jobID, false, err
	}
	if err := q.MergeJobRichFieldsToCanonical(ctx, postgres.MergeJobRichFieldsToCanonicalParams{
		WinnerID: winner,
		SourceID: loser,
	}); err != nil {
		return jobID, false, err
	}
	return winner, childMerged, nil
}

// promoteReplacementCanonicalOnGone promotes an active duplicate sibling when
// its canonical primary closes/disappears so active jobs never vanish from search.
func promoteReplacementCanonicalOnGone(ctx context.Context, q *postgres.Queries, goneID pgtype.UUID) error {
	repIDStr, err := q.FindReplacementCanonicalSibling(ctx, goneID)
	if err != nil {
		if database.IsNoRows(err) {
			return nil
		}
		return err
	}
	repUUID, err := database.ParseUUID(repIDStr)
	if err != nil {
		return nil
	}
	if err := q.MarkJobDuplicateOf(ctx, postgres.MarkJobDuplicateOfParams{
		WinnerID: repUUID,
		ChildID:  goneID,
	}); err != nil {
		return err
	}
	if err := q.RepointJobSourceSightings(ctx, postgres.RepointJobSourceSightingsParams{
		WinnerID: repUUID,
		OldID:    goneID,
	}); err != nil {
		return err
	}
	// These run in the poll transaction: an error there aborts it, so report it.
	if err := q.DeleteOldJobSourceSightings(ctx, postgres.DeleteOldJobSourceSightingsParams{
		OldID:    goneID,
		WinnerID: repUUID,
	}); err != nil {
		return err
	}
	return q.MergeJobRichFieldsToCanonical(ctx, postgres.MergeJobRichFieldsToCanonicalParams{
		WinnerID: repUUID,
		SourceID: goneID,
	})
}
