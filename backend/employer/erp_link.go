package employer

import (
	"errors"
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
// which creates the employee, makes an application hired there. ERP's
// job_applications_status_check has no "withdrawn" value, so withdrawn maps to
// "rejected".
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
	s.candidate_profile_id::text,
	coalesce(nullif(s.contact_snapshot->>'fullName', ''), ''),
	coalesce(nullif(s.contact_snapshot->>'email', ''), ''),
	s.stage, s.submitted_at`

// erpSyncWindow is the filter and order of one pass over an organization's
// changes in table (as alias), with erpSyncWindowArgs. Full scans page
// oldest-first so a backlog past erpSyncBatch drains forward without skipping
// older records.
func erpSyncWindow(table, alias string, since *time.Time) (string, bool) {
	if since == nil {
		return ` where ` + alias + `.organization_id=$1::uuid
		  and ` + alias + `.updated_at <= (select max(page.updated_at) from (
		    select b.updated_at from ` + table + ` b
		    where b.organization_id=$1::uuid
		    order by b.updated_at asc, b.id asc limit $2) page)
		order by ` + alias + `.updated_at asc, ` + alias + `.id asc`, false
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
