package employer

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

const employerMessageThreadColumns = `
	t.id::text, t.organization_id::text, t.submission_id::text,
	t.subject,
	coalesce(nullif(s.contact_snapshot->>'fullName', ''), ''),
	s.candidate_profile_id::text,
	t.candidate_email, p.title,
	coalesce((
	  select message.body
	  from linear_job.employer_messages message
	  where message.thread_id=t.id
	    and message.organization_id=t.organization_id
	  order by message.created_at desc, message.id desc
	  limit 1
	), ''),
	t.last_message_at,
	(
	  select count(*)::int
	  from linear_job.employer_messages unread
	  where unread.thread_id=t.id
	    and unread.organization_id=t.organization_id
	    and unread.direction='candidate'
	    and unread.read_at is null
	)`

const employerMessageThreadJoins = `
	from linear_job.employer_message_threads t
	join linear_job.employer_application_submissions s
	  on s.id=t.submission_id and s.organization_id=t.organization_id
	join linear_job.employer_job_postings p
	  on p.id=s.posting_id and p.organization_id=s.organization_id`

const employerMessageThreadSearch = `
	and (
	  $2=''
	  or strpos(lower(t.subject), lower($2)) > 0
	  or strpos(
	    lower(coalesce(s.contact_snapshot->>'fullName', '')),
	    lower($2)
	  ) > 0
	  or (coalesce(s.contact_snapshot->>'fullName', '') = '' and s.candidate_profile_id = any($6::uuid[]))
	  or strpos(lower(t.candidate_email), lower($2)) > 0
	  or strpos(lower(p.title), lower($2)) > 0
	  or exists (
	    select 1
	    from linear_job.employer_messages searched
	    where searched.thread_id=t.id
	      and searched.organization_id=t.organization_id
	      and strpos(lower(searched.body), lower($2)) > 0
	  )
	)`

const employerMessageThreadUnread = `
	exists (
	  select 1
	  from linear_job.employer_messages unread_filter
	  where unread_filter.thread_id=t.id
	    and unread_filter.organization_id=t.organization_id
	    and unread_filter.direction='candidate'
	    and unread_filter.read_at is null
	)`

func scanMessageThread(row rowScanner) (MessageThread, string, error) {
	var thread MessageThread
	var candidateProfileID string
	err := row.Scan(
		&thread.ID, &thread.OrganizationID, &thread.SubmissionID, &thread.Subject,
		&thread.CandidateName, &candidateProfileID, &thread.CandidateEmail, &thread.JobTitle,
		&thread.LastMessage, &thread.LastMessageAt, &thread.UnreadCount,
	)
	return thread, candidateProfileID, err
}

func (r *Repository) enrichMessageThreads(ctx context.Context, threads []MessageThread, candidateProfileIDs []string) error {
	if len(threads) == 0 || r.profileLookup == nil {
		return nil
	}
	var ids []string
	for i := range threads {
		if threads[i].CandidateName == "" && candidateProfileIDs[i] != "" {
			ids = append(ids, candidateProfileIDs[i])
		}
	}
	if len(ids) == 0 {
		return nil
	}
	profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, ids)
	if err != nil {
		return err
	}
	for i := range threads {
		if threads[i].CandidateName == "" && candidateProfileIDs[i] != "" {
			threads[i].CandidateName = profiles[candidateProfileIDs[i]].DisplayName
		}
	}
	return nil
}

func normalizeMessageThreadSearch(raw string) (string, error) {
	query := strings.TrimSpace(raw)
	if len(query) > 200 {
		return "", ErrInvalidMessage
	}
	return query, nil
}

func (r *Repository) ListMessageThreads(
	ctx context.Context,
	organizationID, query string,
	unreadOnly bool,
	limit, offset int,
) (MessagePage, error) {
	query, err := normalizeMessageThreadSearch(query)
	if err != nil {
		return MessagePage{}, err
	}
	var matchedProfileIDs []string
	if query != "" && r.profileLookup != nil {
		matchedProfileIDs, err = r.profileLookup.ListProfileIDsMatchingNameOrEmail(ctx, query, 500)
		if err != nil {
			return MessagePage{}, err
		}
	}
	const countSearch = `
	and (
	  $2=''
	  or strpos(lower(t.subject), lower($2)) > 0
	  or strpos(lower(coalesce(s.contact_snapshot->>'fullName', '')), lower($2)) > 0
	  or (coalesce(s.contact_snapshot->>'fullName', '') = '' and s.candidate_profile_id = any($4::uuid[]))
	  or strpos(lower(t.candidate_email), lower($2)) > 0
	  or strpos(lower(p.title), lower($2)) > 0
	  or exists (
	    select 1
	    from linear_job.employer_messages searched
	    where searched.thread_id=t.id
	      and searched.organization_id=t.organization_id
	      and strpos(lower(searched.body), lower($2)) > 0
	  )
	)`
	var total, unreadTotal int
	if err := r.db.Pool().QueryRow(ctx, `
		select
		  count(*) filter (where not $3 or `+employerMessageThreadUnread+`),
		  count(*) filter (where `+employerMessageThreadUnread+`)
		`+employerMessageThreadJoins+`
		where t.organization_id=$1::uuid `+countSearch,
		organizationID, query, unreadOnly, matchedProfileIDs,
	).Scan(&total, &unreadTotal); err != nil {
		return MessagePage{}, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select `+employerMessageThreadColumns+` `+employerMessageThreadJoins+`
		where t.organization_id=$1::uuid `+employerMessageThreadSearch+`
		  and (not $3 or `+employerMessageThreadUnread+`)
		order by t.last_message_at desc, t.id desc
		limit $4 offset $5`, organizationID, query, unreadOnly, limit, offset, matchedProfileIDs)
	if err != nil {
		return MessagePage{}, err
	}
	defer rows.Close()
	threads := make([]MessageThread, 0)
	candidateIDs := make([]string, 0)
	for rows.Next() {
		thread, cid, err := scanMessageThread(rows)
		if err != nil {
			return MessagePage{}, err
		}
		threads = append(threads, thread)
		candidateIDs = append(candidateIDs, cid)
	}
	if err := rows.Err(); err != nil {
		return MessagePage{}, err
	}
	if err := r.enrichMessageThreads(ctx, threads, candidateIDs); err != nil {
		return MessagePage{}, err
	}
	return MessagePage{
		Threads: threads, Total: total, UnreadTotal: unreadTotal,
		Limit: limit, Offset: offset,
	}, nil
}

func (r *Repository) GetMessageThread(
	ctx context.Context,
	organizationID, threadID string,
) (MessageThread, error) {
	thread, cid, err := scanMessageThread(r.db.Pool().QueryRow(ctx, `
		select `+employerMessageThreadColumns+` `+employerMessageThreadJoins+`
		where t.organization_id=$1::uuid and t.id=$2::uuid`,
		organizationID, threadID,
	))
	if err != nil {
		return MessageThread{}, wrapNotFound(err)
	}
	threads := []MessageThread{thread}
	if err := r.enrichMessageThreads(ctx, threads, []string{cid}); err != nil {
		return MessageThread{}, err
	}
	return threads[0], nil
}

func (r *Repository) ListMessages(ctx context.Context, organizationID, threadID string) ([]Message, error) {
	tag, err := r.db.Pool().Exec(ctx, `
		update linear_job.employer_messages
		set read_at=coalesce(read_at, now())
		where organization_id=$1::uuid and thread_id=$2::uuid
		  and direction='candidate'`, organizationID, threadID)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		var exists bool
		if err := r.db.Pool().QueryRow(ctx, `
			select exists(
			  select 1 from linear_job.employer_message_threads
			  where id=$1::uuid and organization_id=$2::uuid
			)`, threadID, organizationID).Scan(&exists); err != nil {
			return nil, err
		}
		if !exists {
			return nil, ErrNotFound
		}
	}
	rows, err := r.db.Pool().Query(ctx, `
		select id, thread_id, sender_profile_id, direction, body, delivery_status, provider_id, read_at, created_at
		from (
			select id, thread_id::text as thread_id, coalesce(sender_profile_id::text, '') as sender_profile_id,
			  direction, body, delivery_status, provider_id, read_at, created_at
			from linear_job.employer_messages
			where organization_id=$1::uuid and thread_id=$2::uuid
			order by created_at desc, id desc
			limit 500
		) recent
		order by created_at, id`, organizationID, threadID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Message, 0)
	for rows.Next() {
		var message Message
		if err := rows.Scan(
			&message.ID, &message.ThreadID, &message.SenderProfileID,
			&message.Direction, &message.Body, &message.DeliveryStatus,
			&message.ProviderID, &message.ReadAt, &message.CreatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, message)
	}
	return out, rows.Err()
}

func (r *Repository) CreateReply(
	ctx context.Context,
	organizationID, threadID, senderID, body, idempotencyKey string,
) (ReplyTarget, bool, error) {
	body = strings.TrimSpace(body)
	idempotencyKey = strings.TrimSpace(idempotencyKey)
	if body == "" || utf8.RuneCountInString(body) > 20000 || idempotencyKey == "" || len(idempotencyKey) > 200 {
		return ReplyTarget{}, false, ErrInvalidMessage
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ReplyTarget{}, false, err
	}
	defer tx.Rollback(ctx)
	var target ReplyTarget
	err = tx.QueryRow(ctx, `
		select t.candidate_email, t.subject, s.candidate_profile_id::text, p.title,
		  coalesce(s.catalog_job_id::text, ''), coalesce(s.private_application_id::text, '')
		from linear_job.employer_message_threads t
		join linear_job.employer_application_submissions s
		  on s.id=t.submission_id and s.organization_id=t.organization_id
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		where t.id=$1::uuid and t.organization_id=$2::uuid
		for update`, threadID, organizationID,
	).Scan(
		&target.CandidateEmail, &target.Subject, &target.CandidateID, &target.JobTitle,
		&target.CatalogJobID, &target.PrivateApplicationID,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return ReplyTarget{}, false, ErrNotFound
	}
	if err != nil {
		return ReplyTarget{}, false, err
	}
	var existing Message
	err = tx.QueryRow(ctx, `
		select id, thread_id::text, coalesce(sender_profile_id::text, ''),
		  direction, body, delivery_status, provider_id, read_at, created_at
		from linear_job.employer_messages
		where organization_id=$1::uuid
		  and thread_id=$2::uuid
		  and direction='employer'
		  and idempotency_key=$3`,
		organizationID, threadID, idempotencyKey,
	).Scan(
		&existing.ID, &existing.ThreadID, &existing.SenderProfileID,
		&existing.Direction, &existing.Body, &existing.DeliveryStatus,
		&existing.ProviderID, &existing.ReadAt, &existing.CreatedAt,
	)
	if err == nil {
		if err := validateEmployerReplyReplay(existing, senderID, body); err != nil {
			return ReplyTarget{}, false, err
		}
		target.Message = existing
		if err := tx.Commit(ctx); err != nil {
			return ReplyTarget{}, false, err
		}
		return target, false, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return ReplyTarget{}, false, err
	}
	target.Message.ThreadID = threadID
	target.Message.SenderProfileID = senderID
	target.Message.Direction = "employer"
	target.Message.Body = body
	target.Message.DeliveryStatus = "queued"
	err = tx.QueryRow(ctx, `
		insert into linear_job.employer_messages(
		  organization_id, thread_id, sender_profile_id, direction, body, idempotency_key
		) values ($1::uuid, $2::uuid, $3::uuid, 'employer', $4, $5)
		returning id, created_at`,
		organizationID, threadID, senderID, body, idempotencyKey,
	).Scan(&target.Message.ID, &target.Message.CreatedAt)
	if err != nil {
		return ReplyTarget{}, false, err
	}
	if _, err := tx.Exec(ctx, `
		update linear_job.employer_message_threads
		set last_message_at=now() where id=$1::uuid`, threadID); err != nil {
		return ReplyTarget{}, false, err
	}
	notificationTitle := "New employer message"
	notificationBody := "Reply about " + target.JobTitle + ":\n\n" + body
	if _, err := tx.Exec(ctx, `
		insert into linear_job.jobtrace_notifications(
		  profile_id, kind, title, body, job_id, application_id
		) values (
		  $1::uuid, 'employer_reply', $2, $3,
		  nullif($4, '')::uuid, nullif($5, '')::uuid
		)`,
		target.CandidateID, notificationTitle, notificationBody,
		target.CatalogJobID, target.PrivateApplicationID); err != nil {
		return ReplyTarget{}, false, err
	}
	queued, err := r.enqueueCandidateNotificationEmail(
		ctx, tx, target.CandidateID, "reply",
		fmt.Sprintf("employer-message:%d:candidate", target.Message.ID),
		target.Subject, body, &target.Message.ID,
	)
	if err != nil {
		return ReplyTarget{}, false, err
	}
	auditAction := "message.queued"
	if !queued {
		target.Message.DeliveryStatus = "received"
		auditAction = "message.in_app_only"
		if _, err := tx.Exec(ctx, `
			update linear_job.employer_messages
			set delivery_status='received'
				where id=$1 and organization_id=$2::uuid`,
			target.Message.ID, organizationID); err != nil {
			return ReplyTarget{}, false, err
		}
	}
	if err := auditTx(ctx, tx, organizationID, senderID, auditAction, "thread", threadID, `{}`); err != nil {
		return ReplyTarget{}, false, err
	}
	return target, true, tx.Commit(ctx)
}

func validateEmployerReplyReplay(existing Message, senderID, body string) error {
	if existing.SenderProfileID != senderID || existing.Body != body {
		return ErrIdempotencyConflict
	}
	return nil
}
