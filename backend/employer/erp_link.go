package employer

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
)

// ErrERPUnavailable is returned while no ERP runtime serves this deployment
// (or its release flag is off): a link can be neither made nor synced.
var ErrERPUnavailable = errors.New("the ERP is not available on this deployment")

// ErrERPNotAdministrator refuses a link to a company the member does not
// administer in the ERP.
var ErrERPNotAdministrator = errors.New("you must be an administrator of that ERP company to link it")

// ERPLink is a Jobs organization's link to the ERP company its postings and
// applicants are mirrored into.
type ERPLink struct {
	OrganizationID    string     `json:"organizationId"`
	TenantID          string     `json:"tenantId"`
	TenantName        string     `json:"tenantName,omitempty"`
	CompanyID         string     `json:"companyId"`
	CompanyName       string     `json:"companyName,omitempty"`
	LinkedByProfileID string     `json:"linkedByProfileId,omitempty"`
	LastSyncedAt      *time.Time `json:"lastSyncedAt,omitempty"`
	CreatedAt         time.Time  `json:"createdAt"`
}

type (
	ERPCompanyChoice     = jobcontract.ERPCompanyChoice
	ERPPostingMirror     = jobcontract.ERPPostingMirror
	ERPApplicationMirror = jobcontract.ERPApplicationMirror
	ERPApplicationState  = jobcontract.ERPApplicationState
	ERPHiring            = jobcontract.ERPHiring
)

// erpApplicationStatus maps a Jobs stage onto the ERP application status a
// mirror writes. Jobs' hired stays at offer: only the ERP's hireApplicant,
// which creates the employee, makes an application hired there.
func erpApplicationStatus(stage string) string {
	switch stage {
	case "screening":
		return "screening"
	case "interview":
		return "interview"
	case "offer", "hired":
		return "offer"
	case "rejected", "withdrawn":
		return "rejected"
	default:
		return "applied"
	}
}

// erpPostingStatus maps a Jobs posting status onto the ERP's.
func erpPostingStatus(status string) string {
	switch status {
	case "published":
		return "active"
	case "paused", "closed":
		return "inactive"
	default:
		return "draft"
	}
}

// applicantPath is the Jobs page of one applicant, which the ERP's mirrored
// application links back to.
func applicantPath(organizationID, submissionID string) string {
	return "/jobs/employer/candidates?org=" + organizationID + "&applicant=" + submissionID
}

func (r *Repository) GetERPLink(ctx context.Context, organizationID string) (*ERPLink, error) {
	var link ERPLink
	err := r.db.Pool().QueryRow(ctx, `
		select employer_org_id::text, erp_tenant_id::text, erp_company_id,
		  coalesce(linked_by_profile_id::text, ''), last_synced_at, created_at
		from linear_job.employer_erp_links
		where employer_org_id=$1::uuid`, organizationID,
	).Scan(&link.OrganizationID, &link.TenantID, &link.CompanyID, &link.LinkedByProfileID,
		&link.LastSyncedAt, &link.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &link, nil
}

// lockCurrentERPLink prevents relinking or unlinking until the hire commits.
func lockCurrentERPLink(ctx context.Context, tx pgx.Tx, link ERPLink) (bool, error) {
	var current bool
	err := tx.QueryRow(ctx, `
		select true from linear_job.employer_erp_links
		where employer_org_id=$1::uuid and erp_tenant_id=$2::uuid and erp_company_id=$3
		for share`, link.OrganizationID, link.TenantID, link.CompanyID).Scan(&current)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return current, err
}

// PutERPLink links the organization to an ERP company, or moves its link. A
// moved link forgets its sync watermark, so the next sync replays the
// organization's applicants into the new company.
func (r *Repository) PutERPLink(ctx context.Context, organizationID, tenantID, companyID, actorID string) (ERPLink, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ERPLink{}, err
	}
	defer tx.Rollback(ctx)
	var link ERPLink
	err = tx.QueryRow(ctx, `
		insert into linear_job.employer_erp_links(
		  employer_org_id, erp_tenant_id, erp_company_id, linked_by_profile_id)
		values ($1::uuid, $2::uuid, $3, nullif($4, '')::uuid)
		on conflict (employer_org_id) do update set
		  erp_tenant_id=excluded.erp_tenant_id,
		  erp_company_id=excluded.erp_company_id,
		  linked_by_profile_id=excluded.linked_by_profile_id,
		  last_synced_at=case
		    when linear_job.employer_erp_links.erp_tenant_id=excluded.erp_tenant_id
		     and linear_job.employer_erp_links.erp_company_id=excluded.erp_company_id
		    then linear_job.employer_erp_links.last_synced_at end,
		  updated_at=now()
		returning employer_org_id::text, erp_tenant_id::text, erp_company_id,
		  coalesce(linked_by_profile_id::text, ''), last_synced_at, created_at`,
		organizationID, tenantID, companyID, actorID,
	).Scan(&link.OrganizationID, &link.TenantID, &link.CompanyID, &link.LinkedByProfileID,
		&link.LastSyncedAt, &link.CreatedAt)
	if err != nil {
		return ERPLink{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "erp_link.saved", "organization", organizationID,
		fmt.Sprintf(`{"tenantId":%q,"companyId":%q}`, tenantID, companyID)); err != nil {
		return ERPLink{}, err
	}
	return link, tx.Commit(ctx)
}

// DeleteERPLink unlinks the organization. What was mirrored stays in the ERP.
func (r *Repository) DeleteERPLink(ctx context.Context, organizationID, actorID string) (bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `delete from linear_job.employer_erp_links where employer_org_id=$1::uuid`, organizationID)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, tx.Commit(ctx)
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "erp_link.removed", "organization", organizationID, `{}`); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// ListERPLinks lists every linked organization, for the reconcile.
func (r *Repository) ListERPLinks(ctx context.Context) ([]ERPLink, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select employer_org_id::text, erp_tenant_id::text, erp_company_id,
		  coalesce(linked_by_profile_id::text, ''), last_synced_at, created_at
		from linear_job.employer_erp_links
		order by employer_org_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ERPLink{}
	for rows.Next() {
		var link ERPLink
		if err := rows.Scan(&link.OrganizationID, &link.TenantID, &link.CompanyID, &link.LinkedByProfileID,
			&link.LastSyncedAt, &link.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, link)
	}
	return out, rows.Err()
}

// markERPSynced advances the link's watermark to at, unless the link moved
// or went away while the sync ran.
func (r *Repository) markERPSynced(ctx context.Context, link ERPLink, at time.Time) error {
	_, err := r.db.Pool().Exec(ctx, `
		update linear_job.employer_erp_links
		set last_synced_at=greatest(coalesce(last_synced_at, $4), $4)
		where employer_org_id=$1::uuid and erp_tenant_id=$2::uuid and erp_company_id=$3`,
		link.OrganizationID, link.TenantID, link.CompanyID, at)
	return err
}

// erpSyncPosting is a posting as the mirror reads it.
type erpSyncPosting struct {
	ID             string
	Title          string
	Description    string
	Department     string
	Location       string
	EmploymentType string
	Status         string
	Currency       string
	SalaryMin      *int
	SalaryMax      *int
	PublishedAt    *time.Time
	UpdatedAt      time.Time
}

const erpSyncPostingColumns = `
	p.id::text, p.title, p.description, p.department, p.location, p.employment_type,
	p.status, p.salary_currency, p.salary_min, p.salary_max, p.published_at, p.updated_at`

func scanERPSyncPosting(row pgx.Row) (erpSyncPosting, error) {
	var p erpSyncPosting
	err := row.Scan(&p.ID, &p.Title, &p.Description, &p.Department, &p.Location, &p.EmploymentType,
		&p.Status, &p.Currency, &p.SalaryMin, &p.SalaryMax, &p.PublishedAt, &p.UpdatedAt)
	return p, err
}

// erpSyncSubmission is an applicant as the mirror reads it.
type erpSyncSubmission struct {
	ID             string
	OrganizationID string
	PostingID      string
	CandidateName  string
	CandidateEmail string
	Stage          string
	SubmittedAt    time.Time
	UpdatedAt      time.Time
}

const erpSyncSubmissionColumns = `
	s.id::text, s.organization_id::text, s.posting_id::text,
	coalesce(nullif(s.contact_snapshot->>'fullName', ''), cp.display_name, ''),
	coalesce(nullif(s.contact_snapshot->>'email', ''), cp.email, ''),
	s.stage, s.submitted_at`

// erpSyncSubmissionByID reads one applicant with its organization's link;
// the link is nil when the organization is not linked.
func (r *Repository) erpSyncSubmissionByID(ctx context.Context, submissionID string) (erpSyncSubmission, *ERPLink, error) {
	var s erpSyncSubmission
	var link ERPLink
	var tenantID *string
	err := r.db.Pool().QueryRow(ctx, `
		select `+erpSyncSubmissionColumns+`,
		  l.erp_tenant_id::text, coalesce(l.erp_company_id, ''), coalesce(l.linked_by_profile_id::text, ''),
		  l.last_synced_at, coalesce(l.created_at, now())
		from linear_job.employer_application_submissions s
		left join public.profiles cp on cp.id=s.candidate_profile_id
		left join linear_job.employer_erp_links l on l.employer_org_id=s.organization_id
		where s.id=$1::uuid`, submissionID,
	).Scan(&s.ID, &s.OrganizationID, &s.PostingID, &s.CandidateName, &s.CandidateEmail, &s.Stage,
		&s.SubmittedAt, &tenantID, &link.CompanyID, &link.LinkedByProfileID, &link.LastSyncedAt, &link.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, nil, ErrNotFound
	}
	if err != nil || tenantID == nil {
		return s, nil, err
	}
	link.OrganizationID = s.OrganizationID
	link.TenantID = *tenantID
	return s, &link, nil
}

func (r *Repository) erpSyncPostingByID(ctx context.Context, organizationID, postingID string) (erpSyncPosting, error) {
	p, err := scanERPSyncPosting(r.db.Pool().QueryRow(ctx, `
		select `+erpSyncPostingColumns+`
		from linear_job.employer_job_postings p
		where p.id=$1::uuid and p.organization_id=$2::uuid`, postingID, organizationID))
	if errors.Is(err, pgx.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

func (r *Repository) erpSyncPostingsByIDs(ctx context.Context, organizationID string, postingIDs []string) (map[string]erpSyncPosting, error) {
	out := make(map[string]erpSyncPosting, len(postingIDs))
	if len(postingIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
		select `+erpSyncPostingColumns+`
		from linear_job.employer_job_postings p
		where p.organization_id=$1::uuid and p.id = any($2::uuid[])`, organizationID, postingIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		p, err := scanERPSyncPosting(rows)
		if err != nil {
			return nil, err
		}
		out[p.ID] = p
	}
	return out, rows.Err()
}

// erpSyncWindow is the filter and order of one pass over an organization's
// changes in table (as alias), with erpSyncWindowArgs. A full pass (since
// nil) reads the limit most recent changes, newest first, so callers reverse
// them. An incremental pass reads, oldest first, every change from since
// through the limit-th one plus every other row sharing that last updated_at.
// Rows one transaction wrote share its now(); splitting them would leave the
// watermark unable to move past them, so every pass would re-read the same
// batch and never reach a later change.
func erpSyncWindow(table, alias string, since *time.Time) (string, bool) {
	if since == nil {
		return ` where ` + alias + `.organization_id=$1::uuid
		order by ` + alias + `.updated_at desc, ` + alias + `.id desc limit $2`, true
	}
	return ` where ` + alias + `.organization_id=$1::uuid and ` + alias + `.updated_at >= $2
		  and ` + alias + `.updated_at <= (select max(page.updated_at) from (
		    select b.updated_at from ` + table + ` b
		    where b.organization_id=$1::uuid and b.updated_at >= $2
		    order by b.updated_at, b.id limit $3) page)
		order by ` + alias + `.updated_at, ` + alias + `.id`, false
}

func erpSyncWindowArgs(organizationID string, since *time.Time, limit int) []any {
	if since == nil {
		return []any{organizationID, limit}
	}
	return []any{organizationID, *since, limit}
}

// erpSyncPostings lists, oldest change first, the organization's postings
// changed since since, or its most recent ones when since is nil, drafts
// included: an application needs its posting mirrored whatever the
// posting's state. See erpSyncWindow for how a pass is bounded.
func (r *Repository) erpSyncPostings(ctx context.Context, organizationID string, since *time.Time, limit int) ([]erpSyncPosting, error) {
	window, newestFirst := erpSyncWindow("linear_job.employer_job_postings", "p", since)
	rows, err := r.db.Pool().Query(ctx, `
		select `+erpSyncPostingColumns+`
		from linear_job.employer_job_postings p`+window,
		erpSyncWindowArgs(organizationID, since, limit)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []erpSyncPosting{}
	for rows.Next() {
		p, err := scanERPSyncPosting(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	if newestFirst {
		slices.Reverse(out)
	}
	return out, rows.Err()
}

// erpSyncSubmissions lists, oldest change first, the organization's
// applicants changed since since, or its most recent ones when since is nil.
// A pass that stops at the limit resumes after the last change it read.
func (r *Repository) erpSyncSubmissions(ctx context.Context, organizationID string, since *time.Time, limit int) ([]erpSyncSubmission, error) {
	window, newestFirst := erpSyncWindow("linear_job.employer_application_submissions", "s", since)
	rows, err := r.db.Pool().Query(ctx, `
		select `+erpSyncSubmissionColumns+`, s.updated_at
		from linear_job.employer_application_submissions s
		left join public.profiles cp on cp.id=s.candidate_profile_id`+window,
		erpSyncWindowArgs(organizationID, since, limit)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []erpSyncSubmission{}
	for rows.Next() {
		var s erpSyncSubmission
		if err := rows.Scan(&s.ID, &s.OrganizationID, &s.PostingID, &s.CandidateName, &s.CandidateEmail,
			&s.Stage, &s.SubmittedAt, &s.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	if newestFirst {
		slices.Reverse(out)
	}
	return out, rows.Err()
}

// openSubmissionIDs lists the organization's applicants the ERP may still
// hire, after the ID of the last applicant checked.
func (r *Repository) openSubmissionIDs(ctx context.Context, organizationID, after string, limit int) ([]string, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select id::text
		from linear_job.employer_application_submissions
		where organization_id=$1::uuid and stage not in ('hired', 'rejected', 'withdrawn')
		  and (nullif($2, '') is null or id > nullif($2, '')::uuid)
		order by id
		limit $3`, organizationID, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

// linksForTenant lists the organizations linked into an ERP workspace.
func (r *Repository) linksForTenant(ctx context.Context, tenantID string) ([]string, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select employer_org_id::text from linear_job.employer_erp_links where erp_tenant_id=$1::uuid`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}
