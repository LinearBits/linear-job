package jobs

import (
	"context"
	"errors"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/jobs/ingest"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	catalogMatchCandidateLimit   = 3
	catalogMatchCompanyRoleLimit = 4
	catalogMatchBoardLimit       = 60
	catalogMatchPreviewRunes     = 280
	catalogMatchMinContainsLen   = 6
)

// CatalogMatchInput is the posting identity the Job Companion sends to ask
// whether the catalog already lists it. URL fields are already
// ingest.CanonicalizeApplyURL forms; the ATS identity is empty for job boards.
type CatalogMatchInput struct {
	ApplyURLs     []string // canonical forms of the posting's apply link
	PageURLs      []string // canonical forms of the page the user is on
	ATSProvider   string
	BoardToken    string // tenant segment from the page URL, a tie-breaker only
	ExternalJobID string
	Title         string
	Company       string
	Location      string
}

// CatalogMatchJob is the matched catalog posting (canonical representative).
type CatalogMatchJob struct {
	Origin             string     `json:"origin"`
	ID                 string     `json:"id"`
	Title              string     `json:"title"`
	Company            string     `json:"company"`
	CompanyID          string     `json:"companyId"`
	Location           string     `json:"location"`
	Remote             bool       `json:"remote"`
	WorkMode           string     `json:"workMode"`
	EmploymentType     string     `json:"employmentType"`
	Seniority          string     `json:"seniority"`
	SalaryMin          *int       `json:"salaryMin"`
	SalaryMax          *int       `json:"salaryMax"`
	SalaryCurrency     string     `json:"salaryCurrency"`
	SalaryPeriod       string     `json:"salaryPeriod"`
	PostedAt           *time.Time `json:"postedAt"`
	LastSeenAt         *time.Time `json:"lastSeenAt"`
	ApplyURL           string     `json:"applyUrl"`
	Source             string     `json:"source"`
	Skills             []string   `json:"skills"`
	Status             string     `json:"status"`
	DescriptionPreview string     `json:"descriptionPreview"`
}

// CatalogMatchRole is a compact catalog role row (candidates, other roles).
type CatalogMatchRole struct {
	ID       string     `json:"id"`
	Title    string     `json:"title"`
	Location string     `json:"location"`
	PostedAt *time.Time `json:"postedAt"`
	ApplyURL string     `json:"applyUrl,omitempty"`
}

// CatalogMatchCompany is the employer the posting belongs to.
type CatalogMatchCompany struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	Slug      string `json:"slug"`
	LogoURL   string `json:"logoUrl"`
	OpenRoles int    `json:"openRoles"`
}

// CatalogMatch is POST /api/extension/v1/catalog/match.
type CatalogMatch struct {
	Unavailable  bool                 `json:"unavailable,omitempty"`
	Matched      bool                 `json:"matched"`
	Confidence   string               `json:"confidence"`
	MatchedBy    string               `json:"matchedBy,omitempty"`
	Job          *CatalogMatchJob     `json:"job"`
	Candidates   []CatalogMatchRole   `json:"candidates"`
	Company      *CatalogMatchCompany `json:"company"`
	CompanyRoles []CatalogMatchRole   `json:"companyRoles"`
}

func noCatalogMatch() CatalogMatch {
	return CatalogMatch{
		Confidence:   "none",
		Candidates:   []CatalogMatchRole{},
		CompanyRoles: []CatalogMatchRole{},
	}
}

// catalogVisible is the visibility rule for catalog rows: public rows plus the
// caller's own extension clips. $1 is always the caller's profile id.
const catalogVisible = `not j.hidden and (j.owner_profile_id is null or j.owner_profile_id = $1::uuid)`

// catalogOpen narrows catalogVisible to the open, canonical roles the board
// and companies directory count.
const catalogOpen = catalogVisible + ` and j.status = 'active' and j.is_canonical`

// MatchCatalogJob answers "is this posting already in the catalog?" in order:
// canonical apply URL (exact), ATS provider + external id (exact), dedupe
// fingerprint (strong), then a same-employer title match (possible).
func (r *Repository) MatchCatalogJob(ctx context.Context, profileID string, in CatalogMatchInput) (CatalogMatch, error) {
	out := noCatalogMatch()
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return out, err
	}
	q := r.db.Pool()

	jobID, matchedBy, confidence, err := r.matchCatalogExact(ctx, pid, in)
	if err != nil {
		return out, err
	}
	if jobID == "" {
		jobID, err = r.matchCatalogFingerprint(ctx, pid, in)
		if err != nil {
			return out, err
		}
		if jobID != "" {
			matchedBy, confidence = "fingerprint", "strong"
		}
	}

	var job *CatalogMatchJob
	var jobBoard string
	if jobID != "" {
		job, jobBoard, err = loadCatalogMatchJob(ctx, q, pid, jobID)
		if err != nil {
			return out, err
		}
	}

	boards, err := r.catalogCompanyBoards(ctx, pid, jobBoard, in.Company)
	if err != nil {
		return out, err
	}

	if job == nil && len(boards) > 0 && in.Title != "" {
		candidates, candErr := r.catalogTitleCandidates(ctx, pid, boardIDs(boards), in.Title)
		if candErr != nil {
			return out, candErr
		}
		if len(candidates) > 0 {
			job, jobBoard, err = loadCatalogMatchJob(ctx, q, pid, candidates[0].ID)
			if err != nil {
				return out, err
			}
			if job != nil {
				matchedBy, confidence = "title", "possible"
				out.Candidates = candidates
			}
		}
	}

	if job != nil {
		out.Matched = true
		out.Confidence = confidence
		out.MatchedBy = matchedBy
		out.Job = job
	}

	employer := pickCatalogEmployer(boards, jobBoard)
	if len(employer) == 0 {
		return out, nil
	}
	company := catalogEmployerCompany(employer)
	if company.OpenRoles == 0 && job == nil {
		return out, nil
	}
	out.Company = &company
	exclude := make([]string, 0, len(out.Candidates)+1)
	if job != nil {
		exclude = append(exclude, job.ID)
	}
	for _, c := range out.Candidates {
		exclude = append(exclude, c.ID)
	}
	roles, err := r.catalogCompanyRoles(ctx, pid, boardIDs(employer), exclude)
	if err != nil {
		return out, err
	}
	out.CompanyRoles = roles
	return out, nil
}

// matchCatalogExact tries the canonical apply URL, then the ATS identity.
func (r *Repository) matchCatalogExact(ctx context.Context, pid pgtype.UUID, in CatalogMatchInput) (id, matchedBy, confidence string, err error) {
	urls := make([]string, 0, len(in.ApplyURLs)+len(in.PageURLs))
	kinds := make(map[string]string, cap(urls))
	for _, list := range []struct {
		kind string
		urls []string
	}{{"applyUrl", in.ApplyURLs}, {"url", in.PageURLs}} {
		for _, u := range list.urls {
			if u == "" {
				continue
			}
			if _, seen := kinds[u]; seen {
				continue
			}
			kinds[u] = list.kind
			urls = append(urls, u)
		}
	}
	if len(urls) > 0 {
		var matchedURL string
		err = r.db.Pool().QueryRow(ctx, `
select coalesce(j.canonical_job_id, j.id)::text, j.canonical_apply_url
from linear_job.jobtrace_jobs j
where j.canonical_apply_url <> ''
  and j.canonical_apply_url = any($2::text[])
  and `+catalogVisible+`
order by array_position($2::text[], j.canonical_apply_url),
  (j.owner_profile_id is null) desc, (j.status = 'active') desc, j.is_canonical desc,
  j.source_priority desc, j.last_seen_at desc
limit 1`, pid, urls).Scan(&id, &matchedURL)
		switch {
		case err == nil:
			return id, kinds[matchedURL], "exact", nil
		case !errors.Is(err, pgx.ErrNoRows):
			return "", "", "", err
		}
	}

	if in.ATSProvider == "" || in.ExternalJobID == "" {
		return "", "", "", nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select coalesce(j.canonical_job_id, j.id)::text,
  ($3::text <> '' and lower(c.board_token) = $3::text) as token_match,
  ($4::text <> '' and (
    lower(c.name) = lower($5::text)
    or exists (select 1 from linear_job.companies cc
               where cc.id = c.canonical_company_id and cc.normalized_name = $4::text)
  )) as name_match
from linear_job.jobtrace_jobs j
join linear_job.jobtrace_companies c on c.id = j.company_id
where c.ats_provider = $2::text
  and j.external_id = $6::text
  and `+catalogVisible+`
order by token_match desc, name_match desc, (j.owner_profile_id is null) desc,
  (j.status = 'active') desc, j.is_canonical desc, j.last_seen_at desc
limit 5`, pid, in.ATSProvider, strings.ToLower(in.BoardToken), ingest.CompanyNormalizedKey(in.Company), in.Company, in.ExternalJobID)
	if err != nil {
		return "", "", "", err
	}
	defer rows.Close()
	type atsHit struct {
		id                   string
		tokenMatch, nameHint bool
	}
	hits := make([]atsHit, 0, 5)
	distinct := make(map[string]bool, 5)
	for rows.Next() {
		var h atsHit
		if err := rows.Scan(&h.id, &h.tokenMatch, &h.nameHint); err != nil {
			return "", "", "", err
		}
		hits = append(hits, h)
		distinct[h.id] = true
	}
	if err := rows.Err(); err != nil {
		return "", "", "", err
	}
	// Some ATS ids are only unique per tenant: an id shared by several
	// employers counts only when the tenant or company name settles it.
	if len(hits) > 0 && (len(distinct) == 1 || hits[0].tokenMatch || hits[0].nameHint) {
		return hits[0].id, "atsId", "exact", nil
	}
	return "", "", "", nil
}

// matchCatalogFingerprint rebuilds ingest's dedupe fingerprint. Ingest keys it
// on the board's canonical company id when it has one, else the normalized
// name, so both forms are tried.
func (r *Repository) matchCatalogFingerprint(ctx context.Context, pid pgtype.UUID, in CatalogMatchInput) (string, error) {
	key := ingest.CompanyNormalizedKey(in.Company)
	if key == "" || in.Title == "" {
		return "", nil
	}
	companyKeys := []string{key}
	rows, err := r.db.Pool().Query(ctx, `
select id::text from linear_job.companies where normalized_name = $1::text order by id limit 5`, key)
	if err != nil {
		return "", err
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return "", err
		}
		companyKeys = append(companyKeys, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return "", err
	}

	remote := ingest.InferRemote(in.Location) || ingest.InferRemote(in.Title)
	titles := []string{in.Title}
	if cleaned := ingest.CleanJobTitle(in.Title); cleaned != "" && cleaned != in.Title {
		titles = append(titles, cleaned)
	}
	fingerprints := make([]string, 0, len(companyKeys)*len(titles))
	seen := make(map[string]bool, cap(fingerprints))
	for _, ck := range companyKeys {
		for _, title := range titles {
			fp := ingest.BuildDedupeFingerprint(ck, title, in.Location, remote)
			if fp != "" && !seen[fp] {
				seen[fp] = true
				fingerprints = append(fingerprints, fp)
			}
		}
	}
	if len(fingerprints) == 0 {
		return "", nil
	}
	var id string
	err = r.db.Pool().QueryRow(ctx, `
select coalesce(j.canonical_job_id, j.id)::text
from linear_job.jobtrace_jobs j
where j.dedupe_fingerprint <> ''
  and j.dedupe_fingerprint = any($2::text[])
  and `+catalogVisible+`
order by (j.owner_profile_id is null) desc, (j.status = 'active') desc, j.is_canonical desc,
  j.source_priority desc, j.last_seen_at desc
limit 1`, pid, fingerprints).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return id, err
}

// loadCatalogMatchJob reads the posting the response shows. A canonical id the
// caller may not see (hidden, another member's clip) reads as no match.
func loadCatalogMatchJob(ctx context.Context, q extensionRowQueryer, pid pgtype.UUID, id string) (*CatalogMatchJob, string, error) {
	uid, err := database.ParseUUID(id)
	if err != nil {
		return nil, "", nil
	}
	var (
		job                         CatalogMatchJob
		boardID                     string
		compMin, compMax            pgtype.Int4
		salaryMin, salaryMax        pgtype.Int4
		compCurrency, compUnit      string
		salaryCurrency, description string
		postedAt, lastSeenAt        pgtype.Timestamptz
	)
	err = q.QueryRow(ctx, `
select j.id::text, j.title, coalesce(c.name, ''), j.company_id::text, j.location,
  (j.remote or j.work_mode = 'remote'), j.work_mode, j.employment_type, j.seniority,
  j.comp_min, j.comp_max, j.comp_currency, j.comp_unit,
  j.salary_min, j.salary_max, j.salary_currency,
  j.posted_at, j.last_seen_at, j.apply_url, coalesce(c.ats_provider, ''),
  coalesce(j.skills, '{}'::text[]), j.status, left(j.description, 1200),
  case when j.owner_profile_id is null then 'public_catalog' else 'account_clip' end
from linear_job.jobtrace_jobs j
left join linear_job.jobtrace_companies c on c.id = j.company_id
where j.id = $2::uuid and `+catalogVisible, pid, uid).Scan(
		&job.ID, &job.Title, &job.Company, &boardID, &job.Location,
		&job.Remote, &job.WorkMode, &job.EmploymentType, &job.Seniority,
		&compMin, &compMax, &compCurrency, &compUnit,
		&salaryMin, &salaryMax, &salaryCurrency,
		&postedAt, &lastSeenAt, &job.ApplyURL, &job.Source,
		&job.Skills, &job.Status, &description, &job.Origin,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, "", nil
	}
	if err != nil {
		return nil, "", err
	}
	job.CompanyID = boardID
	if job.Skills == nil {
		job.Skills = []string{}
	}
	switch {
	case positiveInt4(compMin) != nil || positiveInt4(compMax) != nil:
		job.SalaryMin, job.SalaryMax = positiveInt4(compMin), positiveInt4(compMax)
		job.SalaryCurrency = compCurrency
		job.SalaryPeriod = firstNonEmpty(compUnit, "year")
	case positiveInt4(salaryMin) != nil || positiveInt4(salaryMax) != nil:
		job.SalaryMin, job.SalaryMax = positiveInt4(salaryMin), positiveInt4(salaryMax)
		job.SalaryCurrency = salaryCurrency
		job.SalaryPeriod = "year"
	}
	job.PostedAt = timestamptzPtr(postedAt)
	job.LastSeenAt = timestamptzPtr(lastSeenAt)
	job.DescriptionPreview = catalogDescriptionPreview(description)
	return &job, boardID, nil
}

func positiveInt4(v pgtype.Int4) *int {
	if !v.Valid || v.Int32 <= 0 {
		return nil
	}
	n := int(v.Int32)
	return &n
}

func timestamptzPtr(v pgtype.Timestamptz) *time.Time {
	if !v.Valid {
		return nil
	}
	t := v.Time
	return &t
}

// catalogDescriptionPreview collapses whitespace and cuts at a word boundary,
// ellipsis included, within catalogMatchPreviewRunes.
func catalogDescriptionPreview(desc string) string {
	desc = strings.Join(strings.Fields(desc), " ")
	runes := []rune(desc)
	if len(runes) <= catalogMatchPreviewRunes {
		return desc
	}
	cut := string(runes[:catalogMatchPreviewRunes-1])
	if i := strings.LastIndexByte(cut, ' '); i > len(cut)/2 {
		cut = cut[:i]
	}
	return strings.TrimRight(cut, " ,.;:-") + "…"
}

// catalogBoard is one jobtrace_companies board that may belong to the employer.
type catalogBoard struct {
	ID          string
	Name        string
	Slug        string
	LogoURL     string
	AutoCreated bool
	CanonicalID string
	CanonLogo   string
	Seeded      bool
	Trusted     bool
	OpenRoles   int
}

// employer groups boards the way the companies directory does: a board the
// canonical resolver trustworthily linked shares its canonical company; any
// other board is its own employer.
func (b catalogBoard) employer() string {
	if b.Trusted && b.CanonicalID != "" {
		return b.CanonicalID
	}
	return b.ID
}

func boardIDs(boards []catalogBoard) []string {
	ids := make([]string, 0, len(boards))
	for _, b := range boards {
		ids = append(ids, b.ID)
	}
	return ids
}

// catalogCompanyBoards finds the boards for the matched job's board and the
// named company (exact name or canonical normalized key), plus the boards
// trustworthily linked to the same canonical company.
func (r *Repository) catalogCompanyBoards(ctx context.Context, pid pgtype.UUID, jobBoard, company string) ([]catalogBoard, error) {
	var boardUID pgtype.UUID
	if jobBoard != "" {
		if parsed, err := database.ParseUUID(jobBoard); err == nil {
			boardUID = parsed
		}
	}
	key := ingest.CompanyNormalizedKey(company)
	if !boardUID.Valid && key == "" {
		return nil, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
with direct as (
  select b.id from linear_job.jobtrace_companies b where b.id = $2::uuid
  union
  select b.id from linear_job.jobtrace_companies b
  where $3::text <> '' and lower(b.name) = lower($3::text)
),
canon as (
  select cc.id from linear_job.companies cc
  where $4::text <> '' and cc.normalized_name = $4::text
  union
  select b.canonical_company_id from linear_job.jobtrace_companies b
  where b.id in (select id from direct) and b.canonical_company_id is not null
),
cand as (
  select id from direct
  union
  select b.id from linear_job.jobtrace_companies b
  where b.canonical_company_id in (select id from canon)
)
select b.id::text, b.name, b.slug, b.logo_url, b.auto_created,
  coalesce(b.canonical_company_id::text, ''), coalesce(c.logo_url, ''),
  b.id in (select id from direct) as seeded,
  c.id is not null and (
    not b.auto_created
    or lower(regexp_replace(b.name, '[^[:alnum:]]+', '', 'g')) in (
      lower(regexp_replace(c.name, '[^[:alnum:]]+', '', 'g')),
      c.normalized_name,
      lower(regexp_replace(c.slug, '[^[:alnum:]]+', '', 'g')))
    or (b.board_token <> '' and lower(b.board_token) = lower(c.slug))
    or exists (
      select 1 from unnest(c.aliases) alias
      where lower(regexp_replace(alias, '[^[:alnum:]]+', '', 'g')) =
        lower(regexp_replace(b.name, '[^[:alnum:]]+', '', 'g')))
  ) as trusted,
  (select count(*)::int from linear_job.jobtrace_jobs j
   where j.company_id = b.id and `+catalogOpen+`) as open_roles
from linear_job.jobtrace_companies b
left join linear_job.companies c on c.id = b.canonical_company_id
where b.id in (select id from cand)
order by seeded desc, open_roles desc, b.id
limit `+strconv.Itoa(catalogMatchBoardLimit), pid, boardUID, strings.TrimSpace(company), key)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	boards := make([]catalogBoard, 0, 8)
	for rows.Next() {
		var b catalogBoard
		if err := rows.Scan(&b.ID, &b.Name, &b.Slug, &b.LogoURL, &b.AutoCreated,
			&b.CanonicalID, &b.CanonLogo, &b.Seeded, &b.Trusted, &b.OpenRoles); err != nil {
			return nil, err
		}
		// A board reached only through a canonical link counts only when that
		// link is trusted; a mislinked feed row would fold another employer in.
		if !b.Seeded && !b.Trusted {
			continue
		}
		boards = append(boards, b)
	}
	return boards, rows.Err()
}

// pickCatalogEmployer returns the boards of the matched job's employer, else
// of the named employer with the most open roles.
func pickCatalogEmployer(boards []catalogBoard, jobBoard string) []catalogBoard {
	if len(boards) == 0 {
		return nil
	}
	groups := make(map[string][]catalogBoard)
	order := make([]string, 0, 4)
	chosen := ""
	for _, b := range boards {
		key := b.employer()
		if _, ok := groups[key]; !ok {
			order = append(order, key)
		}
		groups[key] = append(groups[key], b)
		if jobBoard != "" && b.ID == jobBoard {
			chosen = key
		}
	}
	if chosen == "" {
		if jobBoard != "" {
			// The matched job's board is not among the named company's boards:
			// the request named some other employer, so show none.
			return nil
		}
		best := -1
		for _, key := range order {
			total := 0
			for _, b := range groups[key] {
				total += b.OpenRoles
			}
			if total > best {
				best, chosen = total, key
			}
		}
	}
	return groups[chosen]
}

// catalogEmployerCompany names the employer after its curated board (else its
// busiest), with the first logo any of its boards carries.
func catalogEmployerCompany(boards []catalogBoard) CatalogMatchCompany {
	ranked := append([]catalogBoard(nil), boards...)
	sort.SliceStable(ranked, func(i, j int) bool {
		a, b := ranked[i], ranked[j]
		if a.AutoCreated != b.AutoCreated {
			return !a.AutoCreated
		}
		if a.OpenRoles != b.OpenRoles {
			return a.OpenRoles > b.OpenRoles
		}
		if len(a.Slug) != len(b.Slug) {
			return len(a.Slug) < len(b.Slug)
		}
		return a.Slug < b.Slug
	})
	rep := ranked[0]
	company := CatalogMatchCompany{ID: rep.ID, Name: rep.Name, Slug: rep.Slug, LogoURL: rep.LogoURL}
	for _, b := range ranked {
		company.OpenRoles += b.OpenRoles
		if company.LogoURL == "" && b.LogoURL != "" {
			company.LogoURL = b.LogoURL
		}
	}
	if company.LogoURL == "" {
		company.LogoURL = rep.CanonLogo
	}
	return company
}

// catalogTitleKey lowercases and collapses every non-alphanumeric run to one
// space, matching the SQL in catalogTitleCandidates.
func catalogTitleKey(title string) string {
	var b strings.Builder
	gap := false
	for _, r := range strings.ToLower(title) {
		if isAlnumRune(r) {
			if gap && b.Len() > 0 {
				b.WriteByte(' ')
			}
			gap = false
			b.WriteRune(r)
			continue
		}
		gap = true
	}
	return b.String()
}

// catalogTitleCandidates finds open roles at the employer's boards whose
// normalized title equals the request's, or contains it (or is contained in
// it) on word boundaries when both are at least catalogMatchMinContainsLen.
func (r *Repository) catalogTitleCandidates(ctx context.Context, pid pgtype.UUID, boards []string, title string) ([]CatalogMatchRole, error) {
	key := catalogTitleKey(title)
	if key == "" || len(boards) == 0 {
		return nil, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
with roles as (
  select j.id, j.title, j.location, j.posted_at, j.first_seen_at, j.apply_url,
    trim(regexp_replace(lower(j.title), '[^[:alnum:]]+', ' ', 'g')) as tkey
  from linear_job.jobtrace_jobs j
  where j.company_id = any($2::uuid[]) and `+catalogOpen+`
)
select r.id::text, r.title, r.location, r.posted_at, r.apply_url
from roles r
where r.tkey = $3::text
  or (length(r.tkey) >= $4 and length($3::text) >= $4 and (
    strpos(' ' || r.tkey || ' ', ' ' || $3::text || ' ') > 0
    or strpos(' ' || $3::text || ' ', ' ' || r.tkey || ' ') > 0))
order by (r.tkey = $3::text) desc, coalesce(r.posted_at, r.first_seen_at) desc, r.id
limit `+strconv.Itoa(catalogMatchCandidateLimit), pid, catalogUUIDs(boards), key, catalogMatchMinContainsLen)
	if err != nil {
		return nil, err
	}
	return scanCatalogRoles(rows, true)
}

// catalogCompanyRoles lists the employer's newest other open roles.
func (r *Repository) catalogCompanyRoles(ctx context.Context, pid pgtype.UUID, boards, exclude []string) ([]CatalogMatchRole, error) {
	if len(boards) == 0 {
		return []CatalogMatchRole{}, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select j.id::text, j.title, j.location, j.posted_at, ''
from linear_job.jobtrace_jobs j
where j.company_id = any($2::uuid[]) and `+catalogOpen+`
  and not (j.id = any($3::uuid[]))
order by coalesce(j.posted_at, j.first_seen_at) desc, j.id
limit `+strconv.Itoa(catalogMatchCompanyRoleLimit), pid, catalogUUIDs(boards), catalogUUIDs(exclude))
	if err != nil {
		return nil, err
	}
	return scanCatalogRoles(rows, false)
}

func scanCatalogRoles(rows pgx.Rows, withApplyURL bool) ([]CatalogMatchRole, error) {
	defer rows.Close()
	out := make([]CatalogMatchRole, 0, catalogMatchCompanyRoleLimit)
	for rows.Next() {
		var role CatalogMatchRole
		var postedAt pgtype.Timestamptz
		var applyURL string
		if err := rows.Scan(&role.ID, &role.Title, &role.Location, &postedAt, &applyURL); err != nil {
			return nil, err
		}
		role.PostedAt = timestamptzPtr(postedAt)
		if withApplyURL {
			role.ApplyURL = applyURL
		}
		out = append(out, role)
	}
	return out, rows.Err()
}

// linkApplicationCatalogJob points an unlinked application at a catalog
// posting the caller may see (its canonical representative). It reports
// whether the application was linked; foreign, hidden or unknown ids are a no-op.
func (r *Repository) linkApplicationCatalogJob(ctx context.Context, pid, appUID pgtype.UUID, catalogJobID string) bool {
	jobUID, err := database.ParseUUID(catalogJobID)
	if err != nil {
		return false
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_applications a
set job_id = m.job_id
from (
  select coalesce(j.canonical_job_id, j.id) as job_id
  from linear_job.jobtrace_jobs j
  where j.id = $3::uuid and `+catalogVisible+`
) m
where a.id = $2::uuid and a.profile_id = $1::uuid and a.job_id is null`, pid, appUID, jobUID)
	return err == nil && tag.RowsAffected() > 0
}

// catalogUUIDs parses ids for a uuid[] parameter, dropping malformed ones.
func catalogUUIDs(ids []string) []pgtype.UUID {
	out := make([]pgtype.UUID, 0, len(ids))
	for _, id := range ids {
		if uid, err := database.ParseUUID(id); err == nil {
			out = append(out, uid)
		}
	}
	return out
}

func isAlnumRune(r rune) bool {
	return unicode.IsLetter(r) || unicode.IsDigit(r)
}
