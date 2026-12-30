package employer

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type rowScanner interface {
	Scan(dest ...any) error
}

func scanPosting(row rowScanner) (Posting, error) {
	var p Posting
	err := row.Scan(
		&p.ID, &p.OrganizationID, &p.CatalogJobID, &p.CreatedByProfileID,
		&p.Title, &p.Department, &p.Location, &p.WorkMode, &p.EmploymentType,
		&p.Seniority, &p.Industry, &p.CompanySize,
		&p.SalaryMin, &p.SalaryMax, &p.SalaryCurrency,
		&p.Sponsorship, &p.Skills, &p.Benefits, &p.Description,
		&p.ScreeningQuestions, &p.ApplicationRoute, &p.ApplyURL, &p.ApplyEmail,
		&p.Status, &p.Version, &p.PublishedAt, &p.ClosedAt, &p.CreatedAt, &p.UpdatedAt,
	)
	if p.Skills == nil {
		p.Skills = []string{}
	}
	if p.Benefits == nil {
		p.Benefits = []string{}
	}
	if len(p.ScreeningQuestions) == 0 {
		p.ScreeningQuestions = json.RawMessage(`[]`)
	}
	return p, err
}

const postingColumns = `
	id::text, organization_id::text, coalesce(catalog_job_id::text, ''),
	created_by_profile_id::text, title, department, location, work_mode,
	employment_type, seniority, industry, company_size,
	salary_min, salary_max, salary_currency,
	sponsorship, skills, benefits, description, screening_questions,
	application_route, apply_url, apply_email, status, version,
	published_at, closed_at, created_at, updated_at`

func (r *Repository) ListPostings(ctx context.Context, organizationID string) ([]Posting, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select `+postingColumns+`
		from jobs.employer_job_postings
		where organization_id=$1::uuid
		order by
		  case status when 'published' then 0 when 'draft' then 1 when 'paused' then 2 else 3 end,
		  updated_at desc`, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Posting, 0)
	for rows.Next() {
		p, err := scanPosting(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	return out, r.attachApplicantCounts(ctx, organizationID, out)
}

// attachApplicantCounts fills ApplicantCount so job lists can show volume
// without a second client round trip per posting.
func (r *Repository) attachApplicantCounts(ctx context.Context, organizationID string, postings []Posting) error {
	if len(postings) == 0 {
		return nil
	}
	rows, err := r.db.Pool().Query(ctx, `
		select posting_id::text, count(*)::int
		from jobs.employer_application_submissions
		where organization_id=$1::uuid
		group by posting_id`, organizationID)
	if err != nil {
		return err
	}
	defer rows.Close()
	counts := make(map[string]int, len(postings))
	for rows.Next() {
		var id string
		var count int
		if err := rows.Scan(&id, &count); err != nil {
			return err
		}
		counts[id] = count
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for i := range postings {
		count := counts[postings[i].ID]
		postings[i].ApplicantCount = &count
	}
	return nil
}

func (r *Repository) GetPosting(ctx context.Context, organizationID, postingID string) (Posting, error) {
	p, err := scanPosting(r.db.Pool().QueryRow(ctx, `
		select `+postingColumns+`
		from jobs.employer_job_postings
		where id=$1::uuid and organization_id=$2::uuid`, postingID, organizationID))
	return p, wrapNotFound(err)
}

func (r *Repository) CreatePosting(ctx context.Context, organizationID, actorID string, input PostingInput) (Posting, bool, error) {
	input = normalizePostingInput(input)
	if err := validatePostingInput(input, false); err != nil {
		return Posting{}, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Posting{}, false, err
	}
	defer database.RollbackTx(ctx, tx)
	p, err := scanPosting(tx.QueryRow(ctx, `
		insert into jobs.employer_job_postings(
		  organization_id, created_by_profile_id, idempotency_key, title, department,
		  location, work_mode, employment_type, seniority, industry, company_size,
		  salary_min, salary_max, salary_currency, sponsorship, skills, benefits, description,
		  screening_questions, application_route, apply_url, apply_email
		) values (
		  $1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11,
		  $12, $13, $14, $15, $16, $17, $18, $19::jsonb, $20, $21, $22
		)
		on conflict (organization_id, idempotency_key) where idempotency_key <> ''
		  do nothing
		returning `+postingColumns,
		organizationID, actorID, input.IdempotencyKey, input.Title, input.Department,
		input.Location, input.WorkMode, input.EmploymentType, input.Seniority,
		input.Industry, input.CompanySize, input.SalaryMin, input.SalaryMax,
		input.SalaryCurrency, input.Sponsorship, input.Skills, input.Benefits,
		input.Description, input.ScreeningQuestions,
		input.ApplicationRoute, input.ApplyURL, input.ApplyEmail,
	))
	created := true
	if errors.Is(err, pgx.ErrNoRows) && input.IdempotencyKey != "" {
		created = false
		p, err = scanPosting(tx.QueryRow(ctx, `
			select `+postingColumns+`
			from jobs.employer_job_postings
			where organization_id=$1::uuid and idempotency_key=$2`,
			organizationID, input.IdempotencyKey))
	}
	if err != nil {
		return Posting{}, false, err
	}
	if !created && !postingMatchesInput(p, input) {
		return Posting{}, false, ErrIdempotencyConflict
	}
	if created {
		if err := snapshotPostingTx(ctx, tx, p, actorID); err != nil {
			return Posting{}, false, err
		}
		if err := auditTx(ctx, tx, organizationID, actorID, "posting.created", "posting", p.ID, `{}`); err != nil {
			return Posting{}, false, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Posting{}, false, err
	}
	return p, created, nil
}

func postingMatchesInput(posting Posting, input PostingInput) bool {
	current := postingToInput(posting)
	return current.Title == input.Title &&
		current.Department == input.Department &&
		current.Location == input.Location &&
		current.WorkMode == input.WorkMode &&
		current.EmploymentType == input.EmploymentType &&
		current.Seniority == input.Seniority &&
		current.Industry == input.Industry &&
		current.CompanySize == input.CompanySize &&
		equalOptionalInt(current.SalaryMin, input.SalaryMin) &&
		equalOptionalInt(current.SalaryMax, input.SalaryMax) &&
		current.SalaryCurrency == input.SalaryCurrency &&
		current.Sponsorship == input.Sponsorship &&
		slices.Equal(current.Skills, input.Skills) &&
		slices.Equal(current.Benefits, input.Benefits) &&
		current.Description == input.Description &&
		equalJSON(current.ScreeningQuestions, input.ScreeningQuestions) &&
		current.ApplicationRoute == input.ApplicationRoute &&
		current.ApplyURL == input.ApplyURL &&
		current.ApplyEmail == input.ApplyEmail
}

func equalOptionalInt(left, right *int) bool {
	return left == nil && right == nil ||
		left != nil && right != nil && *left == *right
}

func equalJSON(left, right json.RawMessage) bool {
	var leftValue, rightValue any
	if json.Unmarshal(left, &leftValue) != nil || json.Unmarshal(right, &rightValue) != nil {
		return false
	}
	return reflect.DeepEqual(leftValue, rightValue)
}

func validatePostingUpdate(currentStatus string, currentVersion, expectedVersion int, canPublish bool) error {
	if currentVersion != expectedVersion {
		return ErrStalePosting
	}
	if currentStatus == "closed" {
		return ErrInvalidTransition
	}
	if currentStatus == "published" && !canPublish {
		return ErrInsufficientRole
	}
	return nil
}

func (r *Repository) UpdatePosting(
	ctx context.Context,
	organizationID, postingID, actorID string,
	input PostingInput,
	expectedVersion int,
	canPublish bool,
) (Posting, error) {
	input = normalizePostingInput(input)
	if err := validatePostingInput(input, false); err != nil {
		return Posting{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Posting{}, err
	}
	defer database.RollbackTx(ctx, tx)
	var currentStatus string
	var currentVersion int
	if err := tx.QueryRow(ctx, `
		select status, version from jobs.employer_job_postings
		where id=$1::uuid and organization_id=$2::uuid for update`,
		postingID, organizationID).Scan(&currentStatus, &currentVersion); errors.Is(err, pgx.ErrNoRows) {
		return Posting{}, ErrNotFound
	} else if err != nil {
		return Posting{}, err
	}
	if err := validatePostingUpdate(currentStatus, currentVersion, expectedVersion, canPublish); err != nil {
		return Posting{}, err
	}
	p, err := scanPosting(tx.QueryRow(ctx, `
		update jobs.employer_job_postings
		set title=$3, department=$4, location=$5, work_mode=$6,
		  employment_type=$7, seniority=$8, industry=$9, company_size=$10,
		  salary_min=$11, salary_max=$12, salary_currency=$13,
		  sponsorship=$14, skills=$15, benefits=$16,
		  description=$17, screening_questions=$18::jsonb,
		  application_route=$19, apply_url=$20, apply_email=$21,
		  version=version+1, updated_at=now()
		where id=$1::uuid and organization_id=$2::uuid
		returning `+postingColumns,
		postingID, organizationID, input.Title, input.Department,
		input.Location, input.WorkMode, input.EmploymentType, input.Seniority,
		input.Industry, input.CompanySize, input.SalaryMin, input.SalaryMax,
		input.SalaryCurrency, input.Sponsorship, input.Skills, input.Benefits,
		input.Description, input.ScreeningQuestions,
		input.ApplicationRoute, input.ApplyURL, input.ApplyEmail,
	))
	if err != nil {
		return Posting{}, err
	}
	if p.Status == "published" {
		if err := validatePostingInput(input, true); err != nil {
			return Posting{}, err
		}
		// Editing a live role while the company is re-verifying must not put it
		// back on the board. Posting, then organization: the publish order.
		var verification string
		if err := tx.QueryRow(ctx, `
			select verification_status from jobs.employer_organizations
			where id=$1::uuid for update`, organizationID).Scan(&verification); err != nil {
			return Posting{}, err
		}
		if err := projectPostingTx(ctx, tx, &p, isVerifiedStatus(verification)); err != nil {
			return Posting{}, err
		}
	}
	if err := snapshotPostingTx(ctx, tx, p, actorID); err != nil {
		return Posting{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "posting.updated", "posting", postingID, `{}`); err != nil {
		return Posting{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Posting{}, err
	}
	return p, nil
}

func (r *Repository) TransitionPosting(ctx context.Context, organizationID, postingID, actorID, action string) (Posting, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Posting{}, err
	}
	defer database.RollbackTx(ctx, tx)
	p, err := scanPosting(tx.QueryRow(ctx, `
		select `+postingColumns+`
		from jobs.employer_job_postings
		where id=$1::uuid and organization_id=$2::uuid for update`,
		postingID, organizationID))
	if err != nil {
		return Posting{}, wrapNotFound(err)
	}
	switch action {
	case "publish":
		var verification string
		if err := tx.QueryRow(ctx, `
			select verification_status from jobs.employer_organizations
			where id=$1::uuid for update`, organizationID).Scan(&verification); err != nil {
			return Posting{}, err
		}
		if !isVerifiedStatus(verification) {
			return Posting{}, ErrUnverified
		}
		input := postingToInput(p)
		if err := validatePostingInput(input, true); err != nil {
			return Posting{}, err
		}
		if p.Status != "draft" && p.Status != "paused" && p.Status != "published" {
			return Posting{}, ErrInvalidTransition
		}
		p.Status = "published"
		if p.PublishedAt == nil {
			now := time.Now().UTC()
			p.PublishedAt = &now
		}
		p.ClosedAt = nil
		p.Version++
		_, err = tx.Exec(ctx, `
			update jobs.employer_job_postings
			set status='published', published_at=coalesce(published_at, now()),
			  closed_at=null, version=version+1, updated_at=now()
			where id=$1::uuid`, postingID)
		if err != nil {
			return Posting{}, err
		}
		if err := projectPostingTx(ctx, tx, &p, true); err != nil {
			return Posting{}, err
		}
	case "pause":
		if p.Status != "published" {
			return Posting{}, ErrInvalidTransition
		}
		p.Status = "paused"
		p.Version++
		if _, err := tx.Exec(ctx, `
			update jobs.employer_job_postings
			set status='paused', version=version+1, updated_at=now()
			where id=$1::uuid`, postingID); err != nil {
			return Posting{}, err
		}
		if err := projectPostingTx(ctx, tx, &p, false); err != nil {
			return Posting{}, err
		}
	case "close":
		if p.Status == "closed" {
			return Posting{}, ErrInvalidTransition
		}
		now := time.Now().UTC()
		p.Status = "closed"
		p.ClosedAt = &now
		p.Version++
		if _, err := tx.Exec(ctx, `
			update jobs.employer_job_postings
			set status='closed', closed_at=now(), version=version+1, updated_at=now()
			where id=$1::uuid`, postingID); err != nil {
			return Posting{}, err
		}
		if err := projectPostingTx(ctx, tx, &p, false); err != nil {
			return Posting{}, err
		}
	default:
		return Posting{}, ErrInvalidTransition
	}
	if err := snapshotPostingTx(ctx, tx, p, actorID); err != nil {
		return Posting{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "posting."+action, "posting", postingID, `{}`); err != nil {
		return Posting{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return Posting{}, err
	}
	p.UpdatedAt = time.Now().UTC()
	return p, nil
}

func (r *Repository) DuplicatePosting(ctx context.Context, organizationID, postingID, actorID string) (Posting, error) {
	original, err := r.GetPosting(ctx, organizationID, postingID)
	if err != nil {
		return Posting{}, err
	}
	input := postingToInput(original)
	input.Title = duplicateTitle(input.Title)
	input.IdempotencyKey = ""
	p, _, err := r.CreatePosting(ctx, organizationID, actorID, input)
	return p, err
}

// duplicateTitle is the title of a copy: "Copy of …", cut to the title limit so
// duplicating a long title still saves.
func duplicateTitle(title string) string {
	title = strings.TrimSpace(title)
	if title == "" {
		return "Copy of untitled role"
	}
	copied := []rune("Copy of " + title)
	if len(copied) > maxPostingTitle {
		copied = copied[:maxPostingTitle]
	}
	return strings.TrimSpace(string(copied))
}

func postingToInput(p Posting) PostingInput {
	return PostingInput{
		Title: p.Title, Department: p.Department, Location: p.Location,
		WorkMode: p.WorkMode, EmploymentType: p.EmploymentType,
		Seniority: p.Seniority, Industry: p.Industry, CompanySize: p.CompanySize,
		SalaryMin: p.SalaryMin, SalaryMax: p.SalaryMax,
		SalaryCurrency: p.SalaryCurrency, Sponsorship: p.Sponsorship,
		Skills: p.Skills, Benefits: p.Benefits, Description: p.Description,
		ScreeningQuestions: p.ScreeningQuestions, ApplicationRoute: p.ApplicationRoute,
		ApplyURL: p.ApplyURL, ApplyEmail: p.ApplyEmail,
	}
}

func snapshotPostingTx(ctx context.Context, tx pgx.Tx, p Posting, actorID string) error {
	body, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		insert into jobs.employer_job_posting_versions(
		  posting_id, version, changed_by_profile_id, snapshot
		) values ($1::uuid, $2, $3::uuid, $4::jsonb)
		on conflict (posting_id, version) do nothing`,
		p.ID, p.Version, actorID, body)
	return err
}
