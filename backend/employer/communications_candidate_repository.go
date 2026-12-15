package employer

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
)

func (r *Repository) ListCandidateMessageThreads(
	ctx context.Context,
	candidateID, query string,
	limit, offset int,
) (CandidateMessagePage, error) {
	// ilike reads % and _ as wildcards: "50%" must find "50%", not every "50".
	query = escapeLike(strings.TrimSpace(query))
	page := CandidateMessagePage{
		Threads: make([]CandidateMessageThread, 0),
		Limit:   limit,
		Offset:  offset,
	}
	if err := r.db.Pool().QueryRow(ctx, `
		select count(*)::int,
		  coalesce(sum((
		    select count(*)
		    from linear_job.employer_messages unread_message
		    where unread_message.thread_id=t.id
		      and unread_message.organization_id=t.organization_id
		      and unread_message.direction='employer'
		      and unread_message.read_at is null
		  )), 0)::int
		from linear_job.employer_message_threads t
		join linear_job.employer_application_submissions s
		  on s.id=t.submission_id and s.organization_id=t.organization_id
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		join linear_job.employer_organizations o on o.id=s.organization_id
		where s.candidate_profile_id=$1::uuid
		  and s.private_application_id is not null
		  and p.application_route='internal'
		  and o.verification_status in ('verified', 'manual_verified')
		  and exists (
		    select 1 from linear_job.employer_messages message
		    where message.thread_id=t.id
		      and message.organization_id=t.organization_id
		  )
		  and (
		    $2=''
		    or t.subject ilike '%' || $2 || '%'
		    or o.name ilike '%' || $2 || '%'
		    or p.title ilike '%' || $2 || '%'
		    or exists (
		      select 1 from linear_job.employer_messages searched_message
		      where searched_message.thread_id=t.id
		        and searched_message.organization_id=t.organization_id
		        and searched_message.body ilike '%' || $2 || '%'
		    )
		  )`,
		candidateID, query,
	).Scan(&page.Total, &page.Unread); err != nil {
		return CandidateMessagePage{}, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select t.id::text, s.private_application_id::text,
		  o.id::text, o.name, coalesce(s.catalog_job_id::text, ''),
		  p.title, t.subject, coalesce(last_message.body, ''),
		  t.last_message_at, coalesce(unread.count, 0)
		from linear_job.employer_message_threads t
		join linear_job.employer_application_submissions s
		  on s.id=t.submission_id and s.organization_id=t.organization_id
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		join linear_job.employer_organizations o on o.id=s.organization_id
		left join lateral (
		  select body
		  from linear_job.employer_messages message
		  where message.thread_id=t.id
		    and message.organization_id=t.organization_id
		  order by message.created_at desc, message.id desc
		  limit 1
		) last_message on true
		left join lateral (
		  select count(*)::int as count
		  from linear_job.employer_messages unread_message
		  where unread_message.thread_id=t.id
		    and unread_message.organization_id=t.organization_id
		    and unread_message.direction='employer'
		    and unread_message.read_at is null
		) unread on true
		where s.candidate_profile_id=$1::uuid
		  and s.private_application_id is not null
		  and p.application_route='internal'
		  and o.verification_status in ('verified', 'manual_verified')
		  and exists (
		    select 1 from linear_job.employer_messages message
		    where message.thread_id=t.id
		      and message.organization_id=t.organization_id
		  )
		  and (
		    $2=''
		    or t.subject ilike '%' || $2 || '%'
		    or o.name ilike '%' || $2 || '%'
		    or p.title ilike '%' || $2 || '%'
		    or exists (
		      select 1 from linear_job.employer_messages searched_message
		      where searched_message.thread_id=t.id
		        and searched_message.organization_id=t.organization_id
		        and searched_message.body ilike '%' || $2 || '%'
		    )
		  )
		order by t.last_message_at desc, t.id
		limit $3 offset $4`,
		candidateID, query, limit, offset,
	)
	if err != nil {
		return CandidateMessagePage{}, err
	}
	defer rows.Close()
	for rows.Next() {
		var thread CandidateMessageThread
		if err := rows.Scan(
			&thread.ID, &thread.ApplicationID,
			&thread.OrganizationID, &thread.OrganizationName, &thread.CatalogJobID,
			&thread.JobTitle, &thread.Subject, &thread.LastMessage,
			&thread.LastMessageAt, &thread.UnreadCount,
		); err != nil {
			return CandidateMessagePage{}, err
		}
		page.Threads = append(page.Threads, thread)
	}
	if err := rows.Err(); err != nil {
		return CandidateMessagePage{}, err
	}
	return page, nil
}

func (r *Repository) GetCandidateMessageThread(
	ctx context.Context,
	candidateID, threadID string,
) (CandidateMessageThread, error) {
	var thread CandidateMessageThread
	err := r.db.Pool().QueryRow(ctx, `
		select t.id::text, s.private_application_id::text,
		  o.id::text, o.name, coalesce(s.catalog_job_id::text, ''),
		  p.title, t.subject, coalesce(last_message.body, ''),
		  t.last_message_at, coalesce(unread.count, 0)
		from linear_job.employer_message_threads t
		join linear_job.employer_application_submissions s
		  on s.id=t.submission_id and s.organization_id=t.organization_id
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		join linear_job.employer_organizations o on o.id=s.organization_id
		left join lateral (
		  select body
		  from linear_job.employer_messages message
		  where message.thread_id=t.id
		    and message.organization_id=t.organization_id
		  order by message.created_at desc, message.id desc
		  limit 1
		) last_message on true
		left join lateral (
		  select count(*)::int as count
		  from linear_job.employer_messages unread_message
		  where unread_message.thread_id=t.id
		    and unread_message.organization_id=t.organization_id
		    and unread_message.direction='employer'
		    and unread_message.read_at is null
		) unread on true
		where t.id=$1::uuid
		  and s.candidate_profile_id=$2::uuid
		  and s.private_application_id is not null
		  and p.application_route='internal'
		  and o.verification_status in ('verified', 'manual_verified')
		  and exists (
		    select 1 from linear_job.employer_messages message
		    where message.thread_id=t.id
		      and message.organization_id=t.organization_id
		  )`,
		threadID, candidateID,
	).Scan(
		&thread.ID, &thread.ApplicationID,
		&thread.OrganizationID, &thread.OrganizationName, &thread.CatalogJobID,
		&thread.JobTitle, &thread.Subject, &thread.LastMessage,
		&thread.LastMessageAt, &thread.UnreadCount,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return CandidateMessageThread{}, ErrNotFound
	}
	if err != nil {
		return CandidateMessageThread{}, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select id, thread_id, sender_profile_id, direction, body, delivery_status, provider_id, read_at, created_at
		from (
			select message.id, message.thread_id::text as thread_id,
			  coalesce(message.sender_profile_id::text, '') as sender_profile_id,
			  message.direction, message.body, message.delivery_status,
			  message.provider_id, message.read_at, message.created_at
			from linear_job.employer_messages message
			join linear_job.employer_message_threads t
			  on t.id=message.thread_id and t.organization_id=message.organization_id
			join linear_job.employer_application_submissions s
			  on s.id=t.submission_id and s.organization_id=t.organization_id
			where message.thread_id=$1::uuid
			  and s.candidate_profile_id=$2::uuid
			  and s.organization_id=t.organization_id
			order by message.created_at desc, message.id desc
			limit 500
		) recent
		order by created_at, id`,
		threadID, candidateID,
	)
	if err != nil {
		return CandidateMessageThread{}, err
	}
	defer rows.Close()
	thread.Messages = make([]CandidateMessage, 0)
	for rows.Next() {
		var message Message
		if err := rows.Scan(
			&message.ID, &message.ThreadID, &message.SenderProfileID,
			&message.Direction, &message.Body, &message.DeliveryStatus,
			&message.ProviderID, &message.ReadAt, &message.CreatedAt,
		); err != nil {
			return CandidateMessageThread{}, err
		}
		thread.Messages = append(thread.Messages, candidateMessageFrom(message))
	}
	if err := rows.Err(); err != nil {
		return CandidateMessageThread{}, err
	}
	return thread, nil
}

func (r *Repository) MarkCandidateMessageThreadRead(
	ctx context.Context,
	candidateID, threadID string,
) (int64, error) {
	var owned bool
	var updated int64
	err := r.db.Pool().QueryRow(ctx, `
		with owned as materialized (
		  select t.id, t.organization_id
		  from linear_job.employer_message_threads t
		  join linear_job.employer_application_submissions s
		    on s.id=t.submission_id and s.organization_id=t.organization_id
		  join linear_job.employer_job_postings p
		    on p.id=s.posting_id and p.organization_id=s.organization_id
		  join linear_job.employer_organizations o on o.id=s.organization_id
		  where t.id=$1::uuid
		    and s.candidate_profile_id=$2::uuid
		    and s.private_application_id is not null
		    and p.application_route='internal'
		    and o.verification_status in ('verified', 'manual_verified')
		), marked as (
		  update linear_job.employer_messages message
		  set read_at=now()
		  where (message.thread_id, message.organization_id) in (
		    select id, organization_id from owned
		  )
		    and message.direction='employer'
		    and message.read_at is null
		  returning 1
		)
		select exists(select 1 from owned), count(*)::bigint
		from marked`,
		threadID, candidateID,
	).Scan(&owned, &updated)
	if err != nil {
		return 0, err
	}
	if !owned {
		return 0, ErrNotFound
	}
	return updated, nil
}

func (r *Repository) CreateCandidateReply(
	ctx context.Context,
	candidateID, applicationID, body, idempotencyKey string,
) (CandidateReplyResult, error) {
	body = strings.TrimSpace(body)
	idempotencyKey = strings.TrimSpace(idempotencyKey)
	if body == "" || utf8.RuneCountInString(body) > 20000 || idempotencyKey == "" || len(idempotencyKey) > 200 {
		return CandidateReplyResult{}, ErrInvalidMessage
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return CandidateReplyResult{}, err
	}
	defer tx.Rollback(ctx)

	var organizationID, submissionID, postingID, threadID, jobTitle, verificationStatus string
	err = tx.QueryRow(ctx, `
		select s.organization_id::text, s.id::text, s.posting_id::text,
		  t.id::text, p.title, o.verification_status
		from linear_job.employer_application_submissions s
		join linear_job.employer_message_threads t
		  on t.submission_id=s.id and t.organization_id=s.organization_id
		join linear_job.employer_job_postings p
		  on p.id=s.posting_id and p.organization_id=s.organization_id
		join linear_job.employer_organizations o on o.id=s.organization_id
		where s.private_application_id=$1::uuid
		  and s.candidate_profile_id=$2::uuid
		  and p.application_route='internal'
		  and exists (
		    select 1 from linear_job.employer_messages employer_message
		    where employer_message.thread_id=t.id
		      and employer_message.organization_id=t.organization_id
		      and employer_message.direction='employer'
		  )
		for update of t`,
		applicationID, candidateID,
	).Scan(
		&organizationID, &submissionID, &postingID,
		&threadID, &jobTitle, &verificationStatus,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return CandidateReplyResult{}, ErrNotFound
	}
	if err != nil {
		return CandidateReplyResult{}, err
	}
	if !isVerifiedStatus(verificationStatus) {
		return CandidateReplyResult{}, ErrUnverified
	}

	var existing Message
	err = tx.QueryRow(ctx, `
		select id, thread_id::text, coalesce(sender_profile_id::text, ''),
		  direction, body, delivery_status, provider_id, read_at, created_at
		from linear_job.employer_messages
		where organization_id=$1::uuid
		  and thread_id=$2::uuid
		  and direction='candidate'
		  and idempotency_key=$3`,
		organizationID, threadID, idempotencyKey,
	).Scan(
		&existing.ID, &existing.ThreadID, &existing.SenderProfileID,
		&existing.Direction, &existing.Body, &existing.DeliveryStatus,
		&existing.ProviderID, &existing.ReadAt, &existing.CreatedAt,
	)
	if err == nil {
		if err := validateCandidateReplyReplay(existing, candidateID, body); err != nil {
			return CandidateReplyResult{}, err
		}
		if err := tx.Commit(ctx); err != nil {
			return CandidateReplyResult{}, err
		}
		return CandidateReplyResult{Message: candidateMessageFrom(existing), Created: false}, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return CandidateReplyResult{}, err
	}

	message := Message{
		ThreadID:        threadID,
		SenderProfileID: candidateID,
		Direction:       "candidate",
		Body:            body,
		DeliveryStatus:  "received",
	}
	err = tx.QueryRow(ctx, `
		insert into linear_job.employer_messages(
		  organization_id, thread_id, sender_profile_id, direction, body,
		  delivery_status, idempotency_key
		) values (
		  $1::uuid, $2::uuid, $3::uuid, 'candidate', $4, 'received', $5
		)
		returning id, created_at`,
		organizationID, threadID, candidateID, body, idempotencyKey,
	).Scan(&message.ID, &message.CreatedAt)
	if err != nil {
		return CandidateReplyResult{}, err
	}
	if _, err := tx.Exec(ctx, `
		update linear_job.employer_message_threads
		set last_message_at=now()
		where id=$1::uuid and organization_id=$2::uuid`,
		threadID, organizationID); err != nil {
		return CandidateReplyResult{}, err
	}
	if _, err := tx.Exec(ctx, `
		insert into linear_job.employer_applicant_events(
		  organization_id, submission_id, actor_profile_id, kind, payload
		) values (
		  $1::uuid, $2::uuid, $3::uuid, 'candidate_replied',
		  jsonb_build_object('messageId', $4::bigint, 'threadId', $5::text)
		)`,
		organizationID, submissionID, candidateID, message.ID, threadID); err != nil {
		return CandidateReplyResult{}, err
	}
	title := "Candidate reply: " + jobTitle
	notificationBody := "A candidate replied about " + jobTitle + ":\n\n" + body
	if err := r.notifyOrganizationMembers(
		ctx, tx, organizationID, candidateID, "candidate_reply", "candidate_reply",
		fmt.Sprintf("candidate-message:%d:employer", message.ID),
		title, notificationBody, submissionID, postingID,
	); err != nil {
		return CandidateReplyResult{}, err
	}
	if err := auditTx(
		ctx, tx, organizationID, candidateID, "message.candidate_received", "message",
		fmt.Sprintf("%d", message.ID),
		fmt.Sprintf(`{"submissionId":%q,"threadId":%q}`, submissionID, threadID),
	); err != nil {
		return CandidateReplyResult{}, err
	}
	if err := tx.Commit(ctx); err != nil {
		return CandidateReplyResult{}, err
	}
	return CandidateReplyResult{Message: candidateMessageFrom(message), Created: true}, nil
}

func candidateMessageFrom(message Message) CandidateMessage {
	return CandidateMessage{
		ID: message.ID, ThreadID: message.ThreadID,
		Direction: message.Direction, Body: message.Body,
		DeliveryStatus: message.DeliveryStatus,
		ReadAt:         message.ReadAt, CreatedAt: message.CreatedAt,
	}
}

func validateCandidateReplyReplay(existing Message, candidateID, body string) error {
	if existing.SenderProfileID != candidateID || existing.Body != body {
		return ErrIdempotencyConflict
	}
	return nil
}
