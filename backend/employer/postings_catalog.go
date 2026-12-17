package employer

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/postingtext"
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/jackc/pgx/v5"
)

func ensureCatalogCompanyTx(ctx context.Context, tx pgx.Tx, organizationID string) (string, error) {
	var companyID, name, slug string
	err := tx.QueryRow(ctx, `
		select coalesce(catalog_company_id::text, ''), name, slug
		from linear_job.employer_organizations
		where id=$1::uuid for update`, organizationID).Scan(&companyID, &name, &slug)
	if err != nil {
		return "", err
	}
	if companyID != "" {
		return companyID, nil
	}
	catalogSlug := fmt.Sprintf("employer-%s-%s", slug, strings.ReplaceAll(organizationID[:8], "-", ""))
	err = tx.QueryRow(ctx, `
		insert into linear_job.jobtrace_companies(
		  name, slug, ats_provider, board_token, poll_enabled, auto_created
		) values ($1, $2, 'manual', $3, false, false)
		returning id::text`, name, catalogSlug, "employer:"+organizationID).Scan(&companyID)
	if err != nil {
		return "", err
	}
	_, err = tx.Exec(ctx, `
		update linear_job.employer_organizations
		set catalog_company_id=$2::uuid, updated_at=now()
		where id=$1::uuid`, organizationID, companyID)
	return companyID, err
}

func lockPublishedPostingsTx(ctx context.Context, tx pgx.Tx, organizationID string) ([]Posting, error) {
	rows, err := tx.Query(ctx, `
		select `+postingColumns+`
		from linear_job.employer_job_postings
		where organization_id=$1::uuid and status='published'
		order by id
		for update`,
		organizationID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	postings := make([]Posting, 0)
	for rows.Next() {
		posting, err := scanPosting(rows)
		if err != nil {
			return nil, err
		}
		postings = append(postings, posting)
	}
	return postings, rows.Err()
}

// hidePostingsPublishedSinceTx takes off the board any posting published after
// lockPublishedPostingsTx read the set. A claim path calls it once it holds the
// organization row and has moved the company out of verified: a publish that
// committed in between is visible now, and one still running waits on the
// organization row and then finds the company unverified. It takes no posting
// locks, so the claims → postings → organization order stays intact.
func hidePostingsPublishedSinceTx(ctx context.Context, tx pgx.Tx, organizationID string, locked []Posting) error {
	rows, err := tx.Query(ctx, `
		select `+postingColumns+`
		from linear_job.employer_job_postings
		where organization_id=$1::uuid and status='published'
		order by id`,
		organizationID,
	)
	if err != nil {
		return err
	}
	current := make([]Posting, 0)
	for rows.Next() {
		posting, err := scanPosting(rows)
		if err != nil {
			rows.Close()
			return err
		}
		current = append(current, posting)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	seen := make(map[string]bool, len(locked))
	for _, posting := range locked {
		seen[posting.ID] = true
	}
	late := make([]Posting, 0)
	for _, posting := range current {
		if !seen[posting.ID] {
			late = append(late, posting)
		}
	}
	return projectPublishedPostingsTx(ctx, tx, late, false)
}

func projectPublishedPostingsTx(ctx context.Context, tx pgx.Tx, postings []Posting, active bool) error {
	for i := range postings {
		if err := projectPostingTx(ctx, tx, &postings[i], active); err != nil {
			return err
		}
	}
	return nil
}

func projectPostingTx(ctx context.Context, tx pgx.Tx, p *Posting, active bool) error {
	if p.CatalogJobID == "" && !active {
		return nil
	}
	companyID, err := ensureCatalogCompanyTx(ctx, tx, p.OrganizationID)
	if err != nil {
		return err
	}
	if !active {
		_, err := tx.Exec(ctx, `
			update linear_job.jobtrace_jobs
			set status='gone', hidden=true, disappeared_at=coalesce(disappeared_at, now()),
			  last_changed_at=now()
			where id=$1::uuid and company_id=$2::uuid`, p.CatalogJobID, companyID)
		return err
	}
	hashInput, err := json.Marshal(struct {
		Title              string          `json:"title"`
		Department         string          `json:"department"`
		Location           string          `json:"location"`
		WorkMode           string          `json:"workMode"`
		EmploymentType     string          `json:"employmentType"`
		Seniority          string          `json:"seniority"`
		Industry           string          `json:"industry"`
		CompanySize        string          `json:"companySize"`
		SalaryMin          *int            `json:"salaryMin"`
		SalaryMax          *int            `json:"salaryMax"`
		SalaryCurrency     string          `json:"salaryCurrency"`
		Sponsorship        bool            `json:"sponsorship"`
		Skills             []string        `json:"skills"`
		Benefits           []string        `json:"benefits"`
		Description        string          `json:"description"`
		ScreeningQuestions json.RawMessage `json:"screeningQuestions"`
		ApplicationRoute   string          `json:"applicationRoute"`
		ApplyURL           string          `json:"applyUrl"`
		ApplyEmail         string          `json:"applyEmail"`
	}{
		Title: p.Title, Department: p.Department, Location: p.Location,
		WorkMode: p.WorkMode, EmploymentType: p.EmploymentType,
		Seniority: p.Seniority, Industry: p.Industry, CompanySize: p.CompanySize,
		SalaryMin: p.SalaryMin, SalaryMax: p.SalaryMax,
		SalaryCurrency: p.SalaryCurrency, Sponsorship: p.Sponsorship,
		Skills: p.Skills, Benefits: p.Benefits, Description: p.Description,
		ScreeningQuestions: p.ScreeningQuestions, ApplicationRoute: p.ApplicationRoute,
		ApplyURL: p.ApplyURL, ApplyEmail: p.ApplyEmail,
	})
	if err != nil {
		return err
	}
	hashBytes := sha256.Sum256(hashInput)
	contentHash := hex.EncodeToString(hashBytes[:])
	postedAt := p.PublishedAt
	if postedAt == nil {
		now := time.Now().UTC()
		postedAt = &now
	}
	applyURL, canonicalApplyURL, compMin, compMax, compCurrency, compUnit := employerCatalogFields(*p)
	applyEmail := ""
	if p.ApplicationRoute == "email" {
		applyEmail = p.ApplyEmail
	}
	classifiedRole := string(roles.Classify(p.Title, p.Department))
	var jobID string
	err = tx.QueryRow(ctx, `
		insert into linear_job.jobtrace_jobs(
		  company_id, external_id, title, location, remote, department,
		  apply_url, canonical_apply_url, apply_email, content_hash, status, description, hidden,
		  posted_at, skills, role, work_mode, employment_type, seniority,
		  salary_min, salary_max, salary_currency, comp_min, comp_max, comp_currency, comp_unit,
		  sponsorship, benefits, industry, company_size, application_channel, screening_questions,
		  role_category, is_canonical, canonical_job_id, first_seen_at, last_seen_at, last_changed_at, disappeared_at
		) values (
		  $1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'active', $11, false,
		  $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24,
		  $25, $26, $27, $28, $29, $30::jsonb, $31, true, null, now(), now(), now(), null
		)
		on conflict (company_id, external_id) do update set
		  title=excluded.title,
		  location=excluded.location,
		  remote=excluded.remote,
		  department=excluded.department,
		  apply_url=excluded.apply_url,
		  canonical_apply_url=excluded.canonical_apply_url,
		  apply_email=excluded.apply_email,
		  content_hash=excluded.content_hash,
		  status='active',
		  description=excluded.description,
		  hidden=false,
		  posted_at=coalesce(linear_job.jobtrace_jobs.posted_at, excluded.posted_at),
		  skills=excluded.skills,
		  role=excluded.role,
		  work_mode=excluded.work_mode,
		  employment_type=excluded.employment_type,
		  seniority=excluded.seniority,
		  salary_min=excluded.salary_min,
		  salary_max=excluded.salary_max,
		  salary_currency=excluded.salary_currency,
		  comp_min=excluded.comp_min,
		  comp_max=excluded.comp_max,
		  comp_currency=excluded.comp_currency,
		  comp_unit=excluded.comp_unit,
		  sponsorship=excluded.sponsorship,
		  benefits=excluded.benefits,
		  industry=excluded.industry,
		  company_size=excluded.company_size,
		  application_channel=excluded.application_channel,
		  screening_questions=excluded.screening_questions,
		  role_category=excluded.role_category,
		  is_canonical=true,
		  canonical_job_id=null,
		  last_seen_at=now(),
		  last_changed_at=case
		    when linear_job.jobtrace_jobs.content_hash is distinct from excluded.content_hash
		      or linear_job.jobtrace_jobs.status <> 'active'
		      or linear_job.jobtrace_jobs.hidden
		    then now()
		    else linear_job.jobtrace_jobs.last_changed_at
		  end,
		  disappeared_at=null
		returning id::text`,
		companyID, "employer:"+p.ID, p.Title, p.Location, p.WorkMode == "remote",
		p.Department, applyURL, canonicalApplyURL, applyEmail, contentHash, p.Description,
		postedAt, p.Skills, classifiedRole, p.WorkMode, p.EmploymentType, p.Seniority,
		p.SalaryMin, p.SalaryMax, p.SalaryCurrency, compMin, compMax, compCurrency, compUnit,
		p.Sponsorship, p.Benefits, p.Industry, p.CompanySize, p.ApplicationRoute, p.ScreeningQuestions,
		classifiedRole,
	).Scan(&jobID)
	if err != nil {
		return err
	}
	if p.ApplicationRoute == "internal" {
		applyURL = InternalApplyPath(jobID)
		if _, err := tx.Exec(ctx, `
			update linear_job.jobtrace_jobs set apply_url=$2, canonical_apply_url=$2 where id=$1::uuid`,
			jobID, applyURL); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(ctx, `
		update linear_job.employer_job_postings
		set catalog_job_id=$2::uuid, updated_at=now()
		where id=$1::uuid`, p.ID, jobID); err != nil {
		return err
	}
	p.CatalogJobID = jobID
	return nil
}

// InternalApplyPath is the catalog apply_url of a posting that takes
// applications on LinearBits: the Jobs search page opened on that job.
func InternalApplyPath(jobID string) string {
	return "/jobs/search?job=" + url.QueryEscape(jobID)
}

func employerCatalogFields(p Posting) (applyURL, canonicalApplyURL string, compMin, compMax *int, compCurrency, compUnit string) {
	applyURL = strings.TrimSpace(p.ApplyURL)
	if applyURL != "" && p.ApplicationRoute != "internal" {
		canonicalApplyURL = postingtext.CanonicalizeApplyURL(applyURL)
	}
	if p.SalaryMin != nil || p.SalaryMax != nil {
		compMin = p.SalaryMin
		compMax = p.SalaryMax
		compCurrency = strings.TrimSpace(p.SalaryCurrency)
		compUnit = "year"
	}
	return applyURL, canonicalApplyURL, compMin, compMax, compCurrency, compUnit
}
