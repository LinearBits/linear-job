package employer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
)

func scanApplicant(row rowScanner, includePrivate bool) (Applicant, error) {
	var a Applicant
	var contactSnapshot, answersSnapshot json.RawMessage
	err := row.Scan(
		&a.ID, &a.OrganizationID, &a.PostingID, &a.CatalogJobID,
		&a.CandidateProfileID, &a.PrivateApplicationID, &a.JobTitle,
		&a.CandidateName, &a.CandidateEmail, &a.ResumeID, &a.ResumeVariantID,
		&a.ResumeTitle, &a.ResumeFilename, &a.ResumeContentType,
		&contactSnapshot, &a.CoverLetter, &answersSnapshot,
		&a.ConsentVersion, &a.ConsentedAt, &a.Stage,
		&a.AssigneeProfileID, &a.AssigneeDisplayName, &a.SubmittedAt, &a.UpdatedAt,
	)
	if includePrivate {
		a.ContactSnapshot = contactSnapshot
		a.AnswersSnapshot = answersSnapshot
	}
	return a, err
}

const applicantColumns = `
	s.id::text, s.organization_id::text, s.posting_id::text,
	coalesce(s.catalog_job_id::text, ''), s.candidate_profile_id::text,
	coalesce(s.private_application_id::text, ''), p.title,
	coalesce(nullif(s.contact_snapshot->>'fullName', ''), cp.display_name),
	coalesce(nullif(s.contact_snapshot->>'email', ''), cp.email, ''),
	coalesce(s.resume_id::text, ''), coalesce(s.resume_variant_id::text, ''),
	s.resume_title, s.resume_filename, s.resume_content_type,
	s.contact_snapshot, s.cover_letter, s.answers_snapshot,
	s.consent_version, s.consented_at, s.stage,
	coalesce(a.assignee_profile_id::text, ''), coalesce(ap.display_name, ''),
	s.submitted_at, s.updated_at`

const applicantJoins = `
	from linear_job.employer_application_submissions s
	join linear_job.employer_job_postings p
	  on p.id=s.posting_id and p.organization_id=s.organization_id
	join public.profiles cp on cp.id=s.candidate_profile_id
	left join linear_job.employer_applicant_assignments a
	  on a.submission_id=s.id and a.organization_id=s.organization_id
	left join public.profiles ap on ap.id=a.assignee_profile_id`

func (r *Repository) ListApplicants(ctx context.Context, organizationID string, filter ApplicantFilter) (ApplicantPage, error) {
	// The search is a substring, so % and _ typed by the user match themselves.
	search := escapeLike(filter.Query)
	var total int
	err := r.db.Pool().QueryRow(ctx, `
		select count(*) `+applicantJoins+`
		where s.organization_id=$1::uuid
		  and ($2='' or s.posting_id::text=$2 or s.catalog_job_id::text=$2)
		  and ($3='' or s.stage=$3)
		  and ($4='' or a.assignee_profile_id::text=$4)
		  and (
		    $5='' or p.title ilike '%' || $5 || '%'
		    or cp.display_name ilike '%' || $5 || '%'
		    or coalesce(cp.email, '') ilike '%' || $5 || '%'
		    or coalesce(s.contact_snapshot->>'fullName', '') ilike '%' || $5 || '%'
		    or coalesce(s.contact_snapshot->>'email', '') ilike '%' || $5 || '%'
		  )`,
		organizationID, filter.JobID, filter.Stage, filter.AssigneeID, search,
	).Scan(&total)
	if err != nil {
		return ApplicantPage{}, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select `+applicantColumns+` `+applicantJoins+`
		where s.organization_id=$1::uuid
		  and ($2='' or s.posting_id::text=$2 or s.catalog_job_id::text=$2)
		  and ($3='' or s.stage=$3)
		  and ($4='' or a.assignee_profile_id::text=$4)
		  and (
		    $5='' or p.title ilike '%' || $5 || '%'
		    or cp.display_name ilike '%' || $5 || '%'
		    or coalesce(cp.email, '') ilike '%' || $5 || '%'
		    or coalesce(s.contact_snapshot->>'fullName', '') ilike '%' || $5 || '%'
		    or coalesce(s.contact_snapshot->>'email', '') ilike '%' || $5 || '%'
		  )
		order by s.submitted_at desc, s.id desc
		limit $6 offset $7`,
		organizationID, filter.JobID, filter.Stage, filter.AssigneeID, search,
		filter.Limit, filter.Offset,
	)
	if err != nil {
		return ApplicantPage{}, err
	}
	defer rows.Close()
	applicants := make([]Applicant, 0)
	for rows.Next() {
		a, err := scanApplicant(rows, false)
		if err != nil {
			return ApplicantPage{}, err
		}
		applicants = append(applicants, a)
	}
	if err := rows.Err(); err != nil {
		return ApplicantPage{}, err
	}
	return ApplicantPage{
		Applicants: applicants, Total: total, Limit: filter.Limit, Offset: filter.Offset,
	}, nil
}

func (r *Repository) GetApplicant(ctx context.Context, organizationID, submissionID string) (Applicant, error) {
	a, err := scanApplicant(r.db.Pool().QueryRow(ctx, `
		select `+applicantColumns+` `+applicantJoins+`
		where s.id=$1::uuid and s.organization_id=$2::uuid`,
		submissionID, organizationID), true)
	if err != nil {
		return Applicant{}, wrapNotFound(err)
	}
	answered, current, err := r.answeredScreeningQuestions(ctx, organizationID, submissionID)
	if err != nil {
		return Applicant{}, err
	}
	a.AnswersSnapshot, a.AnswersQuestionsChanged = labelledAnswers(answered, current, a.AnswersSnapshot)
	events, err := r.listApplicantEvents(ctx, organizationID, submissionID)
	if err != nil {
		return Applicant{}, err
	}
	notes, err := r.ListApplicantNotes(ctx, organizationID, submissionID)
	if err != nil {
		return Applicant{}, err
	}
	a.Events = events
	a.Notes = notes
	return a, nil
}

// answeredScreeningQuestions is the question set the candidate answered and
// the posting's current one. The answered set is the posting version the
// application was submitted against (recorded on the submitted event since
// postingVersion existed); an older application takes the latest version saved
// before it was submitted, and a posting with no saved versions its current
// questions. Applying refuses questions that changed mid-submit
// (ErrStalePosting), so the version live at submit time is the one answered.
func (r *Repository) answeredScreeningQuestions(
	ctx context.Context, organizationID, submissionID string,
) (json.RawMessage, json.RawMessage, error) {
	var answered, current json.RawMessage
	err := r.db.Pool().QueryRow(ctx, `
		select
		  coalesce(
		    (
		      select v.snapshot->'screeningQuestions'
		      from linear_job.employer_job_posting_versions v
		      where v.posting_id=s.posting_id
		        and jsonb_typeof(v.snapshot->'screeningQuestions')='array'
		        and v.version=(
		          select case when e.payload->>'postingVersion' ~ '^[0-9]{1,9}$'
		            then (e.payload->>'postingVersion')::integer end
		          from linear_job.employer_applicant_events e
		          where e.submission_id=s.id
		            and e.organization_id=s.organization_id
		            and e.kind='submitted'
		          order by e.id
		          limit 1
		        )
		    ),
		    (
		      select v.snapshot->'screeningQuestions'
		      from linear_job.employer_job_posting_versions v
		      where v.posting_id=s.posting_id
		        and jsonb_typeof(v.snapshot->'screeningQuestions')='array'
		        and v.created_at <= s.submitted_at
		      order by v.version desc
		      limit 1
		    ),
		    p.screening_questions
		  ),
		  p.screening_questions
		from linear_job.employer_application_submissions s
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		where s.id=$1::uuid and s.organization_id=$2::uuid`,
		submissionID, organizationID).Scan(&answered, &current)
	if err != nil {
		return nil, nil, wrapNotFound(err)
	}
	return answered, current, nil
}

func (r *Repository) listApplicantEvents(ctx context.Context, organizationID, submissionID string) ([]ApplicantEvent, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select id, coalesce(actor_profile_id::text, ''), kind,
		  coalesce(from_stage, ''), coalesce(to_stage, ''), payload, created_at
		from linear_job.employer_applicant_events
		where organization_id=$1::uuid and submission_id=$2::uuid
		order by created_at desc, id desc`, organizationID, submissionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ApplicantEvent, 0)
	for rows.Next() {
		var event ApplicantEvent
		if err := rows.Scan(
			&event.ID, &event.ActorProfileID, &event.Kind, &event.FromStage,
			&event.ToStage, &event.Payload, &event.CreatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, event)
	}
	return out, rows.Err()
}

// UpdateApplicantStage moves an applicant to stage on behalf of a team member.
func (r *Repository) UpdateApplicantStage(ctx context.Context, organizationID, submissionID, actorID, stage string) (Applicant, error) {
	if _, err := r.updateApplicantStage(ctx, organizationID, submissionID, actorID, stage, nil); err != nil {
		return Applicant{}, err
	}
	return r.GetApplicant(ctx, organizationID, submissionID)
}

func (r *Repository) updateApplicantStage(ctx context.Context, organizationID, submissionID, actorID, stage string, link *ERPLink) (bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx)
	if link != nil {
		current, err := lockCurrentERPLink(ctx, tx, *link)
		if err != nil || !current {
			return false, err
		}
	}
	var oldStage, privateID, candidateID, catalogJobID, postingID, jobTitle string
	err = tx.QueryRow(ctx, `
		select s.stage, coalesce(s.private_application_id::text, ''),
		  s.candidate_profile_id::text, coalesce(s.catalog_job_id::text, ''),
		  p.id::text, p.title
		from linear_job.employer_application_submissions s
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		where s.id=$1::uuid and s.organization_id=$2::uuid
		for update`, submissionID, organizationID,
	).Scan(&oldStage, &privateID, &candidateID, &catalogJobID, &postingID, &jobTitle)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, ErrNotFound
	}
	if err != nil {
		return false, err
	}
	if !validStageTransition(oldStage, stage) {
		return false, ErrInvalidTransition
	}
	if oldStage == stage {
		return false, tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, `
		update linear_job.employer_application_submissions
		set stage=$3, updated_at=now()
		where id=$1::uuid and organization_id=$2::uuid`,
		submissionID, organizationID, stage); err != nil {
		return false, err
	}
	var cancelledInterviews int64
	if cancel, includeStarted := interviewCancelScope(stage); cancel {
		tag, err := tx.Exec(ctx, `
			update linear_job.employer_interviews
			set status='cancelled', updated_at=now()
			where organization_id=$1::uuid and submission_id=$2::uuid
			  and status='scheduled' and ($3 or starts_at > now())`,
			organizationID, submissionID, includeStarted)
		if err != nil {
			return false, err
		}
		cancelledInterviews = tag.RowsAffected()
	}
	var stageEventID int64
	if err := tx.QueryRow(ctx, `
		insert into linear_job.employer_applicant_events(
		  organization_id, submission_id, actor_profile_id, kind, from_stage, to_stage
		) values ($1::uuid, $2::uuid, nullif($3, '')::uuid, 'stage_changed', $4, $5)
		returning id`,
		organizationID, submissionID, actorID, oldStage, stage).Scan(&stageEventID); err != nil {
		return false, err
	}
	if privateID != "" {
		privateStatus := candidatePipelineStatus(stage)
		if _, err := tx.Exec(ctx, `
			update linear_job.jobtrace_applications
			set status=$2, updated_at=now()
			where id=$1::uuid and profile_id=$3::uuid`, privateID, privateStatus, candidateID); err != nil {
			return false, err
		}
	}
	var jobArg any
	if catalogJobID != "" {
		jobArg = catalogJobID
	}
	notificationTitle := jobTitle + " application updated"
	notificationBody := candidateStageMessage(stage)
	if _, err := tx.Exec(ctx, `
		insert into linear_job.jobtrace_notifications(profile_id, kind, title, body, job_id, application_id)
		values ($1::uuid, 'employer_stage_change', $2, $3, $4::uuid, nullif($5, '')::uuid)`,
		candidateID, notificationTitle, notificationBody,
		jobArg, privateID); err != nil {
		return false, err
	}
	if _, err := r.enqueueCandidateNotificationEmail(
		ctx, tx, candidateID, "stage_change",
		fmt.Sprintf("applicant-stage:%d:candidate", stageEventID),
		notificationTitle, notificationBody, nil,
	); err != nil {
		return false, err
	}
	if err := r.notifyOrganizationMembers(
		ctx, tx, organizationID, actorID, "stage_change", "applicant_stage_change",
		fmt.Sprintf("applicant-stage:%d:employer", stageEventID),
		notificationTitle, "Moved from "+stageLabel(oldStage)+" to "+stageLabel(stage)+".", submissionID, postingID,
	); err != nil {
		return false, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "applicant.stage_changed", "submission", submissionID,
		fmt.Sprintf(`{"from":%q,"to":%q,"cancelledInterviews":%d}`, oldStage, stage, cancelledInterviews)); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

func terminalStage(stage string) bool {
	return stage == "hired" || stage == "rejected" || stage == "withdrawn"
}

// terminalInterviewPatch is the only interview change a closed application
// accepts: closing a scheduled interview out (cancelled or completed), with an
// optional note. Rescheduling or reopening needs a live application.
func terminalInterviewPatch(patch interviewBody) bool {
	if patch.Status == nil || patch.StartsAt != nil || patch.EndsAt != nil ||
		patch.Timezone != nil || patch.Location != nil || patch.MeetingURL != nil {
		return false
	}
	status := strings.TrimSpace(*patch.Status)
	return status == "cancelled" || status == "completed"
}

func validStageTransition(from, to string) bool {
	if from == to {
		return true
	}
	if from == "hired" || from == "rejected" || from == "withdrawn" {
		return false
	}
	return validStages[to]
}

func candidatePipelineStatus(stage string) string {
	switch stage {
	case "interview":
		return "interviewing"
	case "offer", "hired":
		return "offer"
	case "rejected":
		return "rejected"
	case "withdrawn":
		return "withdrawn"
	default:
		return "applied"
	}
}

func (r *Repository) SetApplicantAssignment(ctx context.Context, organizationID, submissionID, actorID, assigneeID string) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var exists bool
	if err := tx.QueryRow(ctx, `
		select exists(
		  select 1 from linear_job.employer_application_submissions
		  where id=$1::uuid and organization_id=$2::uuid
		)`, submissionID, organizationID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	action := "applicant.unassigned"
	if assigneeID == "" {
		if _, err := tx.Exec(ctx, `
			delete from linear_job.employer_applicant_assignments
			where submission_id=$1::uuid and organization_id=$2::uuid`,
			submissionID, organizationID); err != nil {
			return err
		}
	} else {
		var active bool
		if err := tx.QueryRow(ctx, `
			select exists(
			  select 1 from linear_job.employer_memberships
			  where organization_id=$1::uuid and profile_id=$2::uuid and status='active'
			)`, organizationID, assigneeID).Scan(&active); err != nil {
			return err
		}
		if !active {
			return ErrInvalidAssignee
		}
		if _, err := tx.Exec(ctx, `
			insert into linear_job.employer_applicant_assignments(
			  submission_id, organization_id, assignee_profile_id, assigned_by_profile_id
			) values ($1::uuid, $2::uuid, $3::uuid, $4::uuid)
			on conflict (submission_id) do update set
			  organization_id=excluded.organization_id,
			  assignee_profile_id=excluded.assignee_profile_id,
			  assigned_by_profile_id=excluded.assigned_by_profile_id,
			  assigned_at=now()`,
			submissionID, organizationID, assigneeID, actorID); err != nil {
			return err
		}
		action = "applicant.assigned"
	}
	if _, err := tx.Exec(ctx, `
		insert into linear_job.employer_applicant_events(
		  organization_id, submission_id, actor_profile_id, kind, payload
		) values ($1::uuid, $2::uuid, $3::uuid, $4, jsonb_build_object('assigneeProfileId', $5::text))`,
		organizationID, submissionID, actorID, action, assigneeID); err != nil {
		return err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, action, "submission", submissionID, `{}`); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// RequireApplicant returns ErrNotFound unless submissionID is an applicant of
// organizationID, so list routes 404 like every other applicant route instead
// of answering an empty list for someone else's (or no) applicant.
func (r *Repository) RequireApplicant(ctx context.Context, organizationID, submissionID string) error {
	var exists bool
	if err := r.db.Pool().QueryRow(ctx, `
		select exists(
		  select 1 from linear_job.employer_application_submissions
		  where id=$1::uuid and organization_id=$2::uuid
		)`, submissionID, organizationID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return ErrNotFound
	}
	return nil
}

func (r *Repository) ListApplicantNotes(ctx context.Context, organizationID, submissionID string) ([]ApplicantNote, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select n.id::text, n.author_profile_id::text, p.display_name,
		  n.body, n.created_at, n.updated_at
		from linear_job.employer_applicant_notes n
		join public.profiles p on p.id=n.author_profile_id
		where n.organization_id=$1::uuid and n.submission_id=$2::uuid
		order by n.created_at desc`, organizationID, submissionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ApplicantNote, 0)
	for rows.Next() {
		var note ApplicantNote
		if err := rows.Scan(
			&note.ID, &note.AuthorProfileID, &note.AuthorName,
			&note.Body, &note.CreatedAt, &note.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, note)
	}
	return out, rows.Err()
}

func (r *Repository) AddApplicantNote(ctx context.Context, organizationID, submissionID, actorID, body string) (ApplicantNote, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplicantNote{}, err
	}
	defer tx.Rollback(ctx)
	var note ApplicantNote
	err = tx.QueryRow(ctx, `
		insert into linear_job.employer_applicant_notes(
		  organization_id, submission_id, author_profile_id, body
		)
		select $1::uuid, s.id, $3::uuid, $4
		from linear_job.employer_application_submissions s
		where s.id=$2::uuid and s.organization_id=$1::uuid
		returning id::text, author_profile_id::text, body, created_at, updated_at`,
		organizationID, submissionID, actorID, body,
	).Scan(&note.ID, &note.AuthorProfileID, &note.Body, &note.CreatedAt, &note.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return ApplicantNote{}, ErrNotFound
	}
	if err != nil {
		return ApplicantNote{}, err
	}
	if err := tx.QueryRow(ctx, `select display_name from public.profiles where id=$1::uuid`, actorID).Scan(&note.AuthorName); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return ApplicantNote{}, err
	}
	if _, err := tx.Exec(ctx, `
		insert into linear_job.employer_applicant_events(
		  organization_id, submission_id, actor_profile_id, kind,
		  payload
		) values ($1::uuid, $2::uuid, $3::uuid, 'note_added', jsonb_build_object('noteId', $4::text))`,
		organizationID, submissionID, actorID, note.ID); err != nil {
		return ApplicantNote{}, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "applicant.note_added", "submission", submissionID, `{}`); err != nil {
		return ApplicantNote{}, err
	}
	return note, tx.Commit(ctx)
}

func (r *Repository) ApplicantResume(ctx context.Context, organizationID, submissionID string) (string, string, []byte, error) {
	var filename, contentType string
	var data []byte
	err := r.db.Pool().QueryRow(ctx, `
		select resume_filename, resume_content_type, resume_file
		from linear_job.employer_application_submissions
		where id=$1::uuid and organization_id=$2::uuid`,
		submissionID, organizationID).Scan(&filename, &contentType, &data)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && len(data) == 0 {
		return "", "", nil, ErrNotFound
	}
	return filename, contentType, data, err
}

// escapeLike makes a search term match itself literally inside ILIKE '%…%'.
func escapeLike(value string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(value)
}

var stageLabels = map[string]string{
	"new": "New", "screening": "Screening", "interview": "Interview", "offer": "Offer",
	"hired": "Hired", "rejected": "Rejected", "withdrawn": "Withdrawn",
}

// stageLabel is the stage as people read it ("Screening"), never the stored key.
func stageLabel(stage string) string {
	if label, ok := stageLabels[stage]; ok {
		return label
	}
	return stage
}

// candidateStageMessage tells the candidate, in plain words, what an employer's
// stage move means for their application.
func candidateStageMessage(stage string) string {
	switch stage {
	case "new":
		return "Your application is in review."
	case "screening":
		return "Your application moved to screening."
	case "interview":
		return "You moved to the interview stage."
	case "offer":
		return "You reached the offer stage."
	case "hired":
		return "Congratulations, you were hired."
	case "rejected":
		return "The employer decided not to move forward with your application."
	case "withdrawn":
		return "Your application was marked as withdrawn."
	}
	return "Your application was updated."
}

// labelledAnswers turns the stored answers (keyed by question id) into the
// questions as the candidate saw them, in that order, so the employer reads
// "Are you authorized to work in Switzerland?" rather than a slug. An id the
// answered set lacks takes the current posting's prompt, then the id itself.
// changed reports that the posting's current questions word an answered
// question differently, or no longer ask it.
func labelledAnswers(answeredQuestions, currentQuestions, rawAnswers json.RawMessage) (json.RawMessage, bool) {
	var answers map[string]json.RawMessage
	if len(rawAnswers) == 0 || json.Unmarshal(rawAnswers, &answers) != nil || len(answers) == 0 {
		return rawAnswers, false
	}
	var asked, now []ScreeningQuestion
	_ = json.Unmarshal(answeredQuestions, &asked)
	_ = json.Unmarshal(currentQuestions, &now)
	currentPrompts := make(map[string]string, len(now))
	for _, question := range now {
		if _, seen := currentPrompts[question.ID]; !seen {
			currentPrompts[question.ID] = strings.TrimSpace(question.Prompt)
		}
	}
	type labelled struct {
		ID       string          `json:"id"`
		Question string          `json:"question"`
		Answer   json.RawMessage `json:"answer"`
	}
	out := make([]labelled, 0, len(answers))
	used := make(map[string]bool, len(answers))
	changed := false
	for _, question := range asked {
		answer, ok := answers[question.ID]
		if !ok || used[question.ID] {
			continue
		}
		used[question.ID] = true
		prompt := strings.TrimSpace(question.Prompt)
		if currentPrompt, still := currentPrompts[question.ID]; !still || currentPrompt != prompt {
			changed = true
		}
		if prompt == "" {
			prompt = question.ID
		}
		out = append(out, labelled{ID: question.ID, Question: prompt, Answer: answer})
	}
	rest := make([]string, 0)
	for id := range answers {
		if !used[id] {
			rest = append(rest, id)
		}
	}
	slices.Sort(rest)
	for _, id := range rest {
		prompt := currentPrompts[id]
		if prompt == "" {
			prompt = id
		}
		out = append(out, labelled{ID: id, Question: prompt, Answer: answers[id]})
	}
	body, err := json.Marshal(out)
	if err != nil {
		return rawAnswers, false
	}
	return body, changed
}
