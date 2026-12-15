package jobs

import (
	"context"
	"encoding/json"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func scanKit(row interface{ Scan(...any) error }, extra ...any) (Kit, error) {
	var k Kit
	var followUp []byte
	dest := append([]any{&k.ApplicationID, &k.JobTitle, &k.Company, &k.Location, &k.JobURL, &k.Status,
		&k.ResumeID, &k.ResumeVariantID, &k.CoverLetterID, &followUp, &k.CreatedAt}, extra...)
	if err := row.Scan(dest...); err != nil {
		return Kit{}, err
	}
	var draft FollowUpDraft
	if len(followUp) > 2 && json.Unmarshal(followUp, &draft) == nil && draft.Body != "" {
		k.FollowUp = &draft
	}
	return k, nil
}

func (r *Repository) CreatePastedApplication(ctx context.Context, profileID, resumeID, title, company, location, jobURL, description, instructions string) (string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", err
	}
	var id string
	err = r.db.Pool().QueryRow(ctx, `
insert into linear_job.jobtrace_applications (
  profile_id, job_id, status, job_title, job_company, apply_method, source_url, resume_id, capture_payload
) values (
  $1, null, 'saved', $2, $3, 'external', $4, nullif($5, '')::uuid,
  jsonb_build_object('source', 'kit', 'location', $6::text, 'description', $7::text, 'instructions', $8::text)
)
returning id::text`, pid, title, company, jobURL, resumeID, location, description, instructions).Scan(&id)
	return id, err
}

func (r *Repository) SetKitParts(ctx context.Context, profileID, applicationID, variantID, coverLetterID string, followUp *FollowUpDraft) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	draft := []byte("{}")
	if followUp != nil {
		if draft, err = json.Marshal(followUp); err != nil {
			return err
		}
	}
	_, err = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_applications
   set resume_variant_id = coalesce(nullif($3, '')::uuid, resume_variant_id),
       cover_letter_id = coalesce(nullif($4, '')::uuid, cover_letter_id),
       kit_ready = kit_ready or nullif($4, '') is not null,
       follow_up_draft = $5::jsonb,
       updated_at = now()
 where id = $2::uuid and profile_id = $1`, pid, applicationID, variantID, coverLetterID, string(draft))
	return err
}

func (r *Repository) ListKits(ctx context.Context, profileID string, limit int) ([]Kit, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `select `+kitColumns+`
  from linear_job.jobtrace_applications a
 where a.profile_id = $1 and a.capture_payload ->> 'source' = 'kit'
 order by a.created_at desc
 limit $2`, pid, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Kit{}
	for rows.Next() {
		k, err := scanKit(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (r *Repository) GetKit(ctx context.Context, profileID, applicationID string) (*Kit, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row := r.db.Pool().QueryRow(ctx, `select `+kitColumns+`,
       coalesce(a.capture_payload ->> 'description', ''), coalesce(a.capture_payload ->> 'instructions', '')
  from linear_job.jobtrace_applications a
 where a.profile_id = $1 and a.id = $2::uuid and a.capture_payload ->> 'source' = 'kit'`, pid, applicationID)
	var description, instructions string
	k, err := scanKit(row, &description, &instructions)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	k.JobDescription, k.Instructions = description, instructions
	return &k, nil
}

func (r *Repository) SetFollowUpDraft(ctx context.Context, profileID, applicationID string, draft FollowUpDraft) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	raw, err := json.Marshal(draft)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_applications set follow_up_draft = $3::jsonb, updated_at = now()
 where id = $2::uuid and profile_id = $1`, pid, applicationID, string(raw))
	return tag.RowsAffected() == 1, err
}

func (r *Repository) LatestApplicationMail(ctx context.Context, profileID, applicationID string) (string, string, string, time.Time, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", "", "", time.Time{}, false, err
	}
	var subject, preview, direction string
	var at time.Time
	// Pick the newest message first and read only its body: the preview regex
	// used to run over the full body of every message on the application's
	// threads before the sort and limit.
	err = r.db.Pool().QueryRow(ctx, `
select m.subject, left(regexp_replace(left(m.body_text, 2000), '\s+', ' ', 'g'), 400), m.direction, m.received_at
  from linear_job.jobtrace_email_messages m
 where m.id = (
   select n.id
     from linear_job.jobtrace_email_messages n
     join linear_job.jobtrace_email_threads t on t.id = n.thread_id
    where t.profile_id = $1 and t.application_id = $2::uuid and t.deleted_at is null
    order by n.received_at desc, n.id desc
    limit 1)`, pid, applicationID).Scan(&subject, &preview, &direction, &at)
	if database.IsNoRows(err) {
		return "", "", "", time.Time{}, false, nil
	}
	if err != nil {
		return "", "", "", time.Time{}, false, err
	}
	return subject, preview, direction, at, true, nil
}
