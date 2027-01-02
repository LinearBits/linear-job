package employer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"

	"github.com/LinearBits/linear-job/eligibility"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/resumefocus"
)

func (r *Repository) GetApplyTarget(ctx context.Context, catalogJobID string) (ApplyTarget, error) {
	var target ApplyTarget
	err := r.db.Pool().QueryRow(ctx, `
		select o.id::text, o.name, p.id::text, p.catalog_job_id::text, p.title,
		  p.status, o.verification_status, p.screening_questions
		from jobs.employer_job_postings p
		join jobs.employer_organizations o on o.id=p.organization_id
		where p.catalog_job_id=$1::uuid and p.application_route='internal'`,
		catalogJobID).Scan(
		&target.OrganizationID, &target.OrganizationName, &target.PostingID,
		&target.CatalogJobID, &target.Title, &target.Status,
		&target.VerificationStatus, &target.ScreeningQuestions,
	)
	return target, wrapNotFound(err)
}

func (r *Repository) CreateSubmission(ctx context.Context, candidateID string, target ApplyTarget, input ApplyInput) (ApplyResult, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplyResult{}, err
	}
	defer database.RollbackTx(ctx, tx)

	var locked ApplyTarget
	var applicationRoute string
	err = tx.QueryRow(ctx, `
		select organization_id::text, id::text, coalesce(catalog_job_id::text, ''),
		  title, status, screening_questions, application_route, version
		from jobs.employer_job_postings
		where id=$1::uuid
		  and organization_id=$2::uuid
		  and catalog_job_id=$3::uuid
		for share`,
		target.PostingID, target.OrganizationID, target.CatalogJobID,
	).Scan(
		&locked.OrganizationID, &locked.PostingID, &locked.CatalogJobID,
		&locked.Title, &locked.Status, &locked.ScreeningQuestions, &applicationRoute,
		&locked.Version,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return ApplyResult{}, ErrNotFound
	}
	if err != nil {
		return ApplyResult{}, err
	}
	err = tx.QueryRow(ctx, `
		select name, verification_status
		from jobs.employer_organizations
		where id=$1::uuid
		for share`,
		locked.OrganizationID,
	).Scan(&locked.OrganizationName, &locked.VerificationStatus)
	if errors.Is(err, pgx.ErrNoRows) {
		return ApplyResult{}, ErrNotFound
	}
	if err != nil {
		return ApplyResult{}, err
	}
	if err := validateLockedApplyTarget(locked, target, applicationRoute); err != nil {
		return ApplyResult{}, err
	}
	target = locked
	if r.profileLookup == nil {
		return ApplyResult{}, errors.New("profile lookup is required")
	}
	var (
		lockedCandidate *jobcontract.ProfileSummary
		lookupErr       error
	)
	if locker, ok := r.profileLookup.(interface {
		LockProfileSummaryTx(context.Context, pgx.Tx, string) (*jobcontract.ProfileSummary, error)
	}); ok {
		lockedCandidate, lookupErr = locker.LockProfileSummaryTx(ctx, tx, candidateID)
	} else {
		if _, lockErr := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('employer-submission:' || $1, 0))`, candidateID); lockErr != nil {
			return ApplyResult{}, lockErr
		}
		lockedCandidate, lookupErr = r.profileLookup.ProfileSummaryByID(ctx, candidateID)
	}
	if lookupErr != nil {
		return ApplyResult{}, lookupErr
	}
	if lockedCandidate == nil {
		return ApplyResult{}, ErrNotFound
	}
	missing, err := validateScreeningAnswers(target.ScreeningQuestions, input.Answers)
	if err != nil || len(missing) > 0 {
		return ApplyResult{}, ErrInvalidAnswers
	}

	if input.IdempotencyKey != "" {
		var replay CandidateSubmissionReceipt
		var usedPosting string
		err = tx.QueryRow(ctx, `
			select id::text, posting_id::text, submitted_at, updated_at
			from jobs.employer_application_submissions
			where candidate_profile_id=$1::uuid and idempotency_key=$2`,
			candidateID, input.IdempotencyKey,
		).Scan(&replay.ID, &usedPosting, &replay.SubmittedAt, &replay.UpdatedAt)
		if err == nil {
			if usedPosting != target.PostingID {
				return ApplyResult{}, ErrIdempotencyConflict
			}
			if err := tx.Commit(ctx); err != nil {
				return ApplyResult{}, err
			}
			return ApplyResult{Submission: replay, Created: false}, nil
		}
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return ApplyResult{}, err
		}
	}
	var existing CandidateSubmissionReceipt
	err = tx.QueryRow(ctx, `
		select id::text, submitted_at, updated_at
		from jobs.employer_application_submissions
		where posting_id=$1::uuid and candidate_profile_id=$2::uuid`,
		target.PostingID, candidateID,
	).Scan(&existing.ID, &existing.SubmittedAt, &existing.UpdatedAt)
	if err == nil {
		if err := tx.Commit(ctx); err != nil {
			return ApplyResult{}, err
		}
		return ApplyResult{Submission: existing, Created: false}, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return ApplyResult{}, err
	}

	var jobStatus string
	var postedAt *time.Time
	var firstSeenAt, lastSeenAt, dbNow time.Time
	// Evaluate against Postgres's clock so row timestamps and "now" share the same clock.
	if err := tx.QueryRow(ctx, `select status, posted_at, first_seen_at, last_seen_at, now()
		from jobs.jobtrace_jobs where id=$1::uuid for share`, target.CatalogJobID).
		Scan(&jobStatus, &postedAt, &firstSeenAt, &lastSeenAt, &dbNow); err != nil {
		return ApplyResult{}, wrapNotFound(err)
	}
	if result := eligibility.EvaluateWithLastSeen(jobStatus, postedAt, firstSeenAt, lastSeenAt, dbNow); !result.CanApply {
		return ApplyResult{}, fmt.Errorf("%w: %s", ErrJobNotAccepting, result.Reason)
	}

	var resumeID, resumeTitle, filename, contentType, parseStatus string
	var resumeFile []byte
	var resumeSnapshot json.RawMessage
	resumeVariantID := strings.TrimSpace(input.ResumeVariantID)
	resumeInputID := strings.TrimSpace(input.ResumeID)
	if resumeVariantID == "" && resumeInputID == "" {
		return ApplyResult{}, ErrInvalidResume
	}
	if resumeVariantID != "" {
		if !validUUID(resumeVariantID) || (resumeInputID != "" && !validUUID(resumeInputID)) {
			return ApplyResult{}, ErrInvalidResume
		}
		err = tx.QueryRow(ctx, `
			select r.id::text, r.title, r.original_filename, r.content_type,
			  r.file_bytes, v.mapping, r.parse_status
			from jobs.resume_variants v
			join jobs.resumes r on r.id=v.resume_id
			where v.id=$1::uuid and v.owner_profile_id=$2::uuid
			  and r.deleted_at is null
			  and ($3::text='' or r.id::text=$3::text)`,
			resumeVariantID, candidateID, resumeInputID,
		).Scan(&resumeID, &resumeTitle, &filename, &contentType, &resumeFile, &resumeSnapshot, &parseStatus)
	} else {
		if !validUUID(resumeInputID) {
			return ApplyResult{}, ErrInvalidResume
		}
		err = tx.QueryRow(ctx, `
			select id::text, title, original_filename, content_type, file_bytes, mapping, parse_status
			from jobs.resumes
			where id=$1::uuid and owner_profile_id=$2::uuid and deleted_at is null`,
			resumeInputID, candidateID,
		).Scan(&resumeID, &resumeTitle, &filename, &contentType, &resumeFile, &resumeSnapshot, &parseStatus)
	}
	if err == nil && len(resumeFile) == 0 && r.resumeSource != nil {
		var found bool
		filename, contentType, resumeFile, found, err = r.resumeSource.ResumeFileForOwner(ctx, resumeID, candidateID)
		if err == nil && !found {
			return ApplyResult{}, ErrInvalidResume
		}
	}
	if errors.Is(err, pgx.ErrNoRows) || err == nil && (len(resumeFile) == 0 || len(resumeSnapshot) == 0) {
		return ApplyResult{}, ErrInvalidResume
	}
	if err != nil {
		return ApplyResult{}, err
	}
	// The submission keeps only what the candidate chose to show: sections
	// they hid and private client keys never reach the employer.
	resumeSnapshot = resumefocus.PublicMapping(resumeSnapshot)
	// The employer gets the résumé the candidate picked (a tailored variant, or
	// a ready résumé with content) rather than the first upload; anything else,
	// or a failed render, keeps the upload.
	filename, contentType, resumeFile = r.submissionResumeFile(submissionResume{
		resumeID: resumeID, title: resumeTitle, mapping: resumeSnapshot,
		variant: input.ResumeVariantID != "", parseStatus: parseStatus,
		filename: filename, contentType: contentType, original: resumeFile,
	})

	resumeFileSize := len(resumeFile)
	var (
		resumeStorageKey *string
		resumeFileSHA256 string
		dbResumeFile     = resumeFile
		uploadedKey      string
		committed        bool
	)
	key, sha, uploaded, upErr := uploadSubmissionResumeObject(ctx, r.files, target.OrganizationID, filename, contentType, resumeFile)
	resumeFileSHA256 = sha
	if upErr != nil {
		slog.WarnContext(ctx, "employer: submission resume bucket upload failed; falling back to database copy",
			"organization", target.OrganizationID, "error", upErr)
	} else if uploaded {
		resumeStorageKey = &key
		uploadedKey = key
		dbResumeFile = nil
		defer func() {
			if !committed && uploadedKey != "" {
				deleteSubmissionResumeObject(ctx, r.files, uploadedKey)
			}
		}()
	}

	var contactSnapshot json.RawMessage
	err = tx.QueryRow(ctx, `
		select jsonb_build_object(
		  'fullName', coalesce(nullif(a.full_name, ''), $2::text),
		  'email', coalesce(nullif(a.email, ''), $3::text),
		  'phone', coalesce(a.phone, ''),
		  'location', coalesce(a.location, ''),
		  'address', coalesce(a.address, ''),
		  'linkedInUrl', coalesce(a.linkedin_url, ''),
		  'githubUrl', coalesce(a.github_url, ''),
		  'portfolioUrl', coalesce(a.portfolio_url, ''),
		  'workAuthorized', a.work_authorized,
		  'needsSponsorship', a.needs_sponsorship
		)
		from (select $1::uuid as profile_id) seed
		left join jobs.jobtrace_applicant_profile a on a.profile_id=seed.profile_id`,
		candidateID, lockedCandidate.DisplayName, lockedCandidate.Email,
	).Scan(&contactSnapshot)
	if err != nil {
		return ApplyResult{}, err
	}
	var contact map[string]any
	if err := json.Unmarshal(contactSnapshot, &contact); err != nil {
		return ApplyResult{}, fmt.Errorf("decode candidate contact: %w", err)
	}
	candidateEmail, _ := contact["email"].(string)
	if strings.TrimSpace(candidateEmail) == "" {
		return ApplyResult{}, ErrCandidateEmailRequired
	}

	var privateApplicationID string
	err = tx.QueryRow(ctx, `
		insert into jobs.jobtrace_applications(
		  profile_id, job_id, status, resume_id, resume_variant_id,
		  job_title, job_company, applied_at, apply_method, kit_ready,
		  answers_snapshot, updated_at
		) values (
		  $1::uuid, $2::uuid, 'applied', $3::uuid, nullif($4, '')::uuid,
		  $5, $6, now(), 'internal', true, $7::jsonb, now()
		)
		on conflict (profile_id, job_id) do update set
		  status=case
		    when jobs.jobtrace_applications.status in ('tentative', 'saved', 'in_progress', 'rejected', 'withdrawn', 'no_response') then 'applied'
		    else jobs.jobtrace_applications.status
		  end,
		  in_progress_reminded_at=case
		    when jobs.jobtrace_applications.status = 'in_progress' then null
		    else jobs.jobtrace_applications.in_progress_reminded_at
		  end,
		  resume_id=excluded.resume_id,
		  resume_variant_id=excluded.resume_variant_id,
		  applied_at=coalesce(jobs.jobtrace_applications.applied_at, now()),
		  apply_method='internal',
		  kit_ready=true,
		  answers_snapshot=excluded.answers_snapshot,
		  updated_at=now()
		returning id::text`,
		candidateID, target.CatalogJobID, resumeID, input.ResumeVariantID,
		target.Title, target.OrganizationName, input.Answers,
	).Scan(&privateApplicationID)
	if err != nil {
		return ApplyResult{}, err
	}

	var submission CandidateSubmissionReceipt
	err = tx.QueryRow(ctx, `
		insert into jobs.employer_application_submissions(
		  organization_id, posting_id, catalog_job_id, candidate_profile_id,
		  private_application_id, resume_id, resume_variant_id, resume_title,
		  resume_filename, resume_content_type, resume_file, resume_storage_key,
		  resume_file_sha256, resume_file_size_bytes, resume_snapshot,
		  contact_snapshot, cover_letter, answers_snapshot, consent_version,
		  consented_at, idempotency_key
		) values (
		  $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid, $6::uuid,
		  nullif($7, '')::uuid, $8, $9, $10, $11, $12, $13, $14, $15::jsonb,
		  $16::jsonb, $17, $18::jsonb, $19, now(), $20
		)
		returning id::text, submitted_at, updated_at`,
		target.OrganizationID, target.PostingID, target.CatalogJobID, candidateID,
		privateApplicationID, resumeID, input.ResumeVariantID, resumeTitle,
		filename, contentType, dbResumeFile, resumeStorageKey,
		resumeFileSHA256, resumeFileSize, resumeSnapshot, contactSnapshot,
		input.CoverLetter, input.Answers, input.ConsentVersion, input.IdempotencyKey,
	).Scan(&submission.ID, &submission.SubmittedAt, &submission.UpdatedAt)
	if err != nil {
		return ApplyResult{}, err
	}
	// postingVersion pins the screening questions this application answered,
	// so later edits to the posting never relabel them.
	var submittedEventID int64
	if err := tx.QueryRow(ctx, `
		insert into jobs.employer_applicant_events(
		  organization_id, submission_id, kind, to_stage, payload
		) values (
		  $1::uuid, $2::uuid, 'submitted', 'new',
		  jsonb_build_object('consentVersion', $3::text, 'postingVersion', $4::integer)
		)
		returning id`,
		target.OrganizationID, submission.ID, input.ConsentVersion, target.Version).Scan(&submittedEventID); err != nil {
		return ApplyResult{}, err
	}
	if _, err := tx.Exec(ctx, `
		insert into jobs.employer_message_threads(
		  organization_id, submission_id, subject, candidate_email
		) values ($1::uuid, $2::uuid, $3, $4)`,
		target.OrganizationID, submission.ID, "Application: "+target.Title, candidateEmail); err != nil {
		return ApplyResult{}, err
	}
	employerTitle := "New application: " + target.Title
	candidateName, _ := contact["fullName"].(string)
	if candidateName = strings.TrimSpace(candidateName); candidateName == "" {
		candidateName = "A candidate"
	}
	employerBody := fmt.Sprintf("%s applied for %s.", candidateName, target.Title)
	if err := r.notifyOrganizationMembers(
		ctx, tx, target.OrganizationID, "", "new_application", "new_application",
		fmt.Sprintf("application-event:%d:employer", submittedEventID),
		employerTitle, employerBody, submission.ID, target.PostingID,
	); err != nil {
		return ApplyResult{}, err
	}
	if _, err := tx.Exec(ctx, `
		insert into jobs.jobtrace_notifications(
		  profile_id, kind, title, body, job_id, application_id
		) values ($1::uuid, 'applied', $2, $3, $4::uuid, $5::uuid)`,
		candidateID, "Application sent", "Your application to "+target.OrganizationName+" was submitted.",
		target.CatalogJobID, privateApplicationID); err != nil {
		return ApplyResult{}, err
	}
	if err := auditTx(ctx, tx, target.OrganizationID, "", "application.received", "submission", submission.ID,
		fmt.Sprintf(`{"candidateProfileId":%q}`, candidateID)); err != nil {
		return ApplyResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ApplyResult{}, err
	}
	committed = true
	return ApplyResult{Submission: submission, Created: true}, nil
}

func validateLockedApplyTarget(locked, initial ApplyTarget, applicationRoute string) error {
	if applicationRoute != "internal" || locked.Status != "published" ||
		!isVerifiedStatus(locked.VerificationStatus) {
		return ErrJobNotAccepting
	}
	if string(locked.ScreeningQuestions) != string(initial.ScreeningQuestions) {
		return ErrStalePosting
	}
	return nil
}

func (r *Repository) Analytics(ctx context.Context, organizationID string) (Analytics, error) {
	out := Analytics{StageCounts: map[string]int{}}
	if err := r.db.Pool().QueryRow(ctx, `
		select count(*) filter (where status='published')
		from jobs.employer_job_postings where organization_id=$1::uuid`,
		organizationID).Scan(&out.OpenJobs); err != nil {
		return Analytics{}, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select stage, count(*)
		from jobs.employer_application_submissions
		where organization_id=$1::uuid
		group by stage`, organizationID)
	if err != nil {
		return Analytics{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var stage string
		var count int
		if err := rows.Scan(&stage, &count); err != nil {
			return Analytics{}, err
		}
		out.StageCounts[stage] = count
		out.TotalApplications += count
		if stage == "hired" {
			out.Hired = count
		}
	}
	if err := rows.Err(); err != nil {
		return Analytics{}, err
	}
	rows.Close()
	if err := r.db.Pool().QueryRow(ctx, `
		select count(*)
		from jobs.employer_application_submissions s
		left join jobs.employer_applicant_assignments a
		  on a.submission_id=s.id and a.organization_id=s.organization_id
		where s.organization_id=$1::uuid
		  and s.stage in ('new', 'screening', 'interview', 'offer')
		  and a.assignee_profile_id is null`,
		organizationID).Scan(&out.Unassigned); err != nil {
		return Analytics{}, err
	}
	if out.TotalApplications > 0 {
		out.ConversionRate = float64(out.Hired) / float64(out.TotalApplications)
	}
	return out, nil
}

// ApplicantResumeSections is the submitted résumé's content as it was when the
// candidate applied. An application erased since then has none.
func (r *Repository) ApplicantResumeSections(ctx context.Context, organizationID, submissionID string) (json.RawMessage, error) {
	var sections json.RawMessage
	err := r.db.Pool().QueryRow(ctx, `
		select resume_snapshot
		from jobs.employer_application_submissions
		where id=$1::uuid and organization_id=$2::uuid`,
		submissionID, organizationID).Scan(&sections)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && (len(sections) == 0 || string(sections) == "{}") {
		return nil, ErrNotFound
	}
	return sections, err
}
