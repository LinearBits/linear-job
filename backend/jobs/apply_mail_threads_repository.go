package jobs

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	netmail "net/mail"
	"regexp"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// FindEmailThreadByMessageIDs resolves the thread an inbound reply belongs to
// from the message-ids it quotes. Returns nil when nothing matches, leaving the
// caller on the counterpart heuristic.
func (r *Repository) FindEmailThreadByMessageIDs(ctx context.Context, profileID string, messageIDs []string) (*EmailThread, error) {
	if len(messageIDs) == 0 {
		return nil, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	// A reply quotes RFC message-ids. Ours come back as the provider id (a
	// Resend Message-ID's local part); an employer's own earlier mail comes back
	// as the Message-ID its inbound payload recorded, which is how a colleague's
	// reply-all or a reply to our reply finds the conversation. Messages have
	// no profile index, so each branch reaches them through one: the provider
	// id's, or the profile's threads.
	var t EmailThread
	err = r.db.Pool().QueryRow(ctx, `
select t.id::text, coalesce(t.application_id::text, ''), coalesce(t.job_id::text, ''), t.subject, t.counterpart,
       t.last_message_at, t.created_at
  from (
    select m.thread_id, m.received_at
      from jobs.jobtrace_email_messages m
     where m.provider_id = any($2::text[]) and m.provider_id <> '' and m.profile_id = $1
    union all
    select m.thread_id, m.received_at
      from jobs.jobtrace_email_threads o
      join jobs.jobtrace_email_messages m on m.thread_id = o.id
     where o.profile_id = $1 and m.profile_id = $1
       and coalesce(m.raw_payload->>'message_id', '') <> ''
       and btrim(m.raw_payload->>'message_id', '<> ') = any($2::text[])
  ) hit
  join jobs.jobtrace_email_threads t on t.id = hit.thread_id
 order by hit.received_at desc
 limit 1`, pid, messageIDs).Scan(&t.ID, &t.ApplicationID, &t.JobID, &t.Subject, &t.Counterpart, &t.LastMessageAt, &t.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

// replyPrefix matches the "Re:", "Fwd:", "AW:" … prefixes mail clients stack
// on a subject, including numbered ones like "Re[2]:".
var replyPrefix = regexp.MustCompile(`^(?i)\s*((re|fw|fwd|aw|sv|wg|tr|antw)\s*(\[\d+\])?\s*:\s*)+`)

// normalizeMailSubject is a subject without reply/forward prefixes, lowercased
// with whitespace collapsed, so "Re: RE: Staff  role" equals "staff role".
func normalizeMailSubject(subject string) string {
	s := replyPrefix.ReplaceAllString(strings.TrimSpace(subject), "")
	return strings.Join(strings.Fields(strings.ToLower(s)), " ")
}

// EmailThreadReplyTarget is where a reply goes: the newest inbound message's
// Reply-To, then its sender, then the thread's counterpart. ATS mail often
// comes From a no-reply address with the recruiter in Reply-To. The caller
// validates the result.
func (r *Repository) EmailThreadReplyTarget(ctx context.Context, profileID, threadID string) ([]string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var from string
	var replyTo json.RawMessage
	err = r.db.Pool().QueryRow(ctx, `
select m.from_address, coalesce(m.raw_payload->'reply_to', 'null'::jsonb)
  from jobs.jobtrace_email_messages m
 where m.profile_id = $1 and m.thread_id = $2::uuid and m.direction = 'inbound'
 order by m.received_at desc, m.id desc
 limit 1`, pid, threadID).Scan(&from, &replyTo)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []string
	var one string
	var many []string
	if json.Unmarshal(replyTo, &one) == nil && strings.TrimSpace(one) != "" {
		out = append(out, one)
	} else if json.Unmarshal(replyTo, &many) == nil {
		out = append(out, many...)
	}
	return append(out, from), nil
}

// inboundHourlyCap is how many inbound messages an apply inbox takes in an
// hour before new ones are stored unlabeled and unannounced.
const inboundHourlyCap = 60

// InboundMailFlood reports whether the profile received more than
// inboundHourlyCap messages in the last hour. Errors read as no flood.
func (r *Repository) InboundMailFlood(ctx context.Context, profileID string) bool {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false
	}
	// Through the profile's threads, as messages have no profile index.
	var n int
	if err := r.db.Pool().QueryRow(ctx, `
select count(*)::int
  from jobs.jobtrace_email_threads t
  join jobs.jobtrace_email_messages m
    on m.thread_id = t.id and m.received_at > now() - interval '1 hour'
 where t.profile_id = $1 and m.profile_id = $1 and m.direction = 'inbound'`, pid).Scan(&n); err != nil {
		return false
	}
	return n > inboundHourlyCap
}

// isForwardedCopy reports a stored copy of a message forwarded to the
// account email (raw payload carries "forwardOf").
func isForwardedCopy(raw json.RawMessage) bool {
	var probe struct {
		ForwardOf json.RawMessage `json:"forwardOf"`
	}
	return json.Unmarshal(raw, &probe) == nil && len(probe.ForwardOf) > 0 && string(probe.ForwardOf) != "null"
}

// IsNoReplyAddress reports an automated mailbox nobody reads.
func IsNoReplyAddress(addr string) bool {
	return noReplySender.MatchString(strings.TrimSpace(addr))
}

// noReplySender matches automated mailboxes (ATS no-reply addresses) that
// send the same generic subjects for many companies.
var noReplySender = regexp.MustCompile(`(?i)^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|notifications?)([+._-]|@)`)

// FindEmailThreadBySubject is the fallback when an inbound reply quotes no
// message-id we know (a client that drops the headers, or a reply to mail the
// candidate composed): the newest live thread with the same sender whose
// subject, without reply prefixes, matches, and that holds mail the candidate
// sent. The incoming subject must itself be a reply ("Re: …"), and automated
// senders never match: a shared ATS no-reply address mails "Interview
// invitation" for many companies, and gluing those together would file one
// company's interview against another's application.
func (r *Repository) FindEmailThreadBySubject(ctx context.Context, profileID, counterpart, subject string) (*EmailThread, error) {
	normalized := normalizeMailSubject(subject)
	counterpart = strings.TrimSpace(counterpart)
	if len(normalized) < 4 || counterpart == "" {
		return nil, nil
	}
	if !replyPrefix.MatchString(strings.TrimSpace(subject)) || noReplySender.MatchString(counterpart) {
		return nil, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var t EmailThread
	err = r.db.Pool().QueryRow(ctx, `
select t.id::text, coalesce(t.application_id::text, ''), coalesce(t.job_id::text, ''), t.subject, t.counterpart,
       t.last_message_at, t.created_at
  from jobs.jobtrace_email_threads t
 where t.profile_id = $1 and t.deleted_at is null
   and lower(t.counterpart) = lower($2)
   and t.last_message_at > now() - interval '120 days'
   and exists (
     select 1 from jobs.jobtrace_email_messages o
      where o.thread_id = t.id and o.direction = 'outbound')
   and regexp_replace(
         regexp_replace(lower(btrim(t.subject)), '^\s*((re|fw|fwd|aw|sv|wg|tr|antw)\s*(\[[0-9]+\])?\s*:\s*)+', ''),
         '\s+', ' ', 'g') = $3
 order by t.last_message_at desc
 limit 1`, pid, counterpart, normalized).Scan(&t.ID, &t.ApplicationID, &t.JobID, &t.Subject, &t.Counterpart, &t.LastMessageAt, &t.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

func (r *Repository) ListEmailMessages(ctx context.Context, threadID, profileID string) ([]EmailMessage, error) {
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobtraceEmailMessages(ctx, postgres.ListJobtraceEmailMessagesParams{
		ThreadID:  tid,
		ProfileID: pid,
	})
	if err != nil {
		return nil, err
	}
	out := make([]EmailMessage, len(rows))
	for i, row := range rows {
		out[i] = EmailMessage{
			ID:             row.ID,
			ThreadID:       row.ThreadID,
			Direction:      row.Direction,
			ProviderID:     row.ProviderID,
			FromAddress:    row.FromAddress,
			FromName:       senderName(rawPayloadFrom(row.RawPayload)),
			ForwardOf:      rawPayloadForwardOf(row.RawPayload),
			ToAddresses:    row.ToAddresses,
			Subject:        row.Subject,
			BodyText:       row.BodyText,
			BodyHTML:       row.BodyHtml,
			Label:          row.Label,
			ReadAt:         pgReadAt(row.ReadAt),
			ReceivedAt:     database.PgTimestamptzTime(row.ReceivedAt),
			SenderVerified: row.SenderVerified,
			DeliveryStatus: rawPayloadDeliveryStatus(row.RawPayload),
			DeliveryError:  rawPayloadDeliveryError(row.RawPayload),
		}
	}
	return out, nil
}

// rawPayloadFrom reads the From header a provider payload recorded.
func rawPayloadFrom(raw []byte) string {
	var payload struct {
		From string `json:"from"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &payload) != nil {
		return ""
	}
	return payload.From
}

// rawPayloadForwardOf reads the id of the message a forwarded copy records
// ("forwardOf", set by handleForwardMailMessage), or 0.
func rawPayloadForwardOf(raw []byte) int64 {
	var payload struct {
		ForwardOf int64 `json:"forwardOf"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &payload) != nil {
		return 0
	}
	return payload.ForwardOf
}

func rawPayloadDeliveryStatus(raw []byte) string {
	var payload struct {
		DeliveryStatus string `json:"deliveryStatus"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &payload) != nil {
		return ""
	}
	return strings.TrimSpace(payload.DeliveryStatus)
}

func rawPayloadDeliveryError(raw []byte) string {
	var payload struct {
		DeliveryError string `json:"deliveryError"`
	}
	if len(raw) == 0 || json.Unmarshal(raw, &payload) != nil {
		return ""
	}
	return strings.TrimSpace(payload.DeliveryError)
}

// senderName is the display name in a From header ("Priya Shah <p@x>"), or ""
// when there is none or it only repeats the address.
func senderName(from string) string {
	addr, err := netmail.ParseAddress(strings.TrimSpace(from))
	if err != nil {
		return ""
	}
	name := strings.TrimSpace(addr.Name)
	if strings.EqualFold(strings.Trim(name, "'\""), addr.Address) {
		return ""
	}
	return name
}

// AppendEmailMessageToThread appends to a thread the caller has already
// resolved, skipping AppendEmailMessage's counterpart heuristic. Used when the
// thread is known exactly (a user reply, or an inbound mail correlated by
// message-id), where guessing by counterpart could attach to the wrong thread.
func (r *Repository) AppendEmailMessageToThread(ctx context.Context, threadID, profileID, subject, direction, providerID, from string, to []string, bodyText, bodyHTML string, raw json.RawMessage) (EmailMessage, error) {
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return EmailMessage{}, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return EmailMessage{}, err
	}
	if raw == nil {
		raw = json.RawMessage("{}")
	}
	if to == nil {
		to = []string{}
	}
	msgRow, err := r.db.Q.InsertJobtraceEmailMessage(ctx, postgres.InsertJobtraceEmailMessageParams{
		ThreadID:    tid,
		ProfileID:   pid,
		Direction:   direction,
		ProviderID:  providerID,
		FromAddress: from,
		ToAddresses: to,
		Subject:     subject,
		BodyText:    bodyText,
		BodyHtml:    bodyHTML,
		RawPayload:  raw,
	})
	if err != nil {
		return EmailMessage{}, err
	}
	if err := r.enqueueEmailForward(ctx, r.db.Pool(), msgRow.ID, profileID, from, direction); err != nil {
		return EmailMessage{}, err
	}
	// A forwarded copy is a record of a forward, not conversation: it must not
	// bump the thread up the list or reset how long it has waited for a reply.
	if !isForwardedCopy(raw) {
		_ = r.db.Q.TouchJobtraceEmailThread(ctx, tid)
	}
	return EmailMessage{
		ID:          msgRow.ID,
		ThreadID:    msgRow.ThreadID,
		Direction:   msgRow.Direction,
		ProviderID:  msgRow.ProviderID,
		FromAddress: msgRow.FromAddress,
		ToAddresses: msgRow.ToAddresses,
		Subject:     msgRow.Subject,
		BodyText:    msgRow.BodyText,
		BodyHTML:    msgRow.BodyHtml,
		ReceivedAt:  database.PgTimestamptzTime(msgRow.ReceivedAt),
	}, nil
}

func (r *Repository) AppendEmailMessage(ctx context.Context, profileID string, applicationID, jobID *string, counterpart, subject, direction, providerID, from string, to []string, bodyText, bodyHTML string, raw json.RawMessage) (EmailThread, EmailMessage, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return EmailThread{}, EmailMessage{}, err
	}
	// Anchors are an application the profile owns and a job that exists. A
	// stale or foreign id is dropped rather than failing the insert: callers
	// store mail that has already been sent, and losing it invites a resend.
	var appUUID, jobUUID pgtype.UUID
	if applicationID != nil && *applicationID != "" {
		aid, err := database.ParseUUID(*applicationID)
		if err != nil {
			return EmailThread{}, EmailMessage{}, err
		}
		if err := r.db.Pool().QueryRow(ctx, `
select id from jobs.jobtrace_applications where id = $1 and profile_id = $2`, aid, pid).Scan(&appUUID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return EmailThread{}, EmailMessage{}, err
		}
	}
	if jobID != nil && *jobID != "" {
		jid, err := database.ParseUUID(*jobID)
		if err != nil {
			return EmailThread{}, EmailMessage{}, err
		}
		if err := r.db.Pool().QueryRow(ctx, `
select id from jobs.jobtrace_jobs where id = $1`, jid).Scan(&jobUUID); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return EmailThread{}, EmailMessage{}, err
		}
	}
	const baseThread = `select id::text, coalesce(application_id::text, ''), coalesce(job_id::text, ''),
  subject, counterpart, last_message_at, created_at
from jobs.jobtrace_email_threads`
	scanBase := func(row pgx.Row) (EmailThread, error) {
		var id, app, job, subj, cp string
		var last, created pgtype.Timestamptz
		if err := row.Scan(&id, &app, &job, &subj, &cp, &last, &created); err != nil {
			return EmailThread{}, err
		}
		return emailThreadFromRow(id, app, job, subj, cp, last, created), nil
	}
	// Threads in Trash are skipped: mail added to one would stay hidden there.
	var thread EmailThread
	// An application's thread is a conversation with one counterpart: new mail
	// to someone else on the same application starts its own thread, or a
	// later Reply there would go to the old address.
	if appUUID.Valid {
		found, err := scanBase(r.db.Pool().QueryRow(ctx, baseThread+`
where profile_id = $1 and application_id = $2 and deleted_at is null
  and ($3 = '' or lower(counterpart) = lower($3))
order by last_message_at desc limit 1`, pid, appUUID, strings.TrimSpace(counterpart)))
		if err == nil {
			thread = found
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return EmailThread{}, EmailMessage{}, err
		}
	}
	// Counterpart merge is only safe when the caller already anchored the mail
	// to an application or job. Uncorrelated inbound (nil app/job) must open a
	// new thread — shared ATS no-reply addresses otherwise glue unrelated
	// applications onto whichever thread was most recently active. Nor may it
	// cross anchors: mail for one application never joins another's thread.
	hasAnchor := appUUID.Valid || jobUUID.Valid
	if thread.ID == "" && counterpart != "" && hasAnchor {
		found, err := scanBase(r.db.Pool().QueryRow(ctx, baseThread+`
where profile_id = $1 and counterpart = $2 and deleted_at is null
  and ($3::uuid is null or application_id is null or application_id = $3::uuid)
  and ($4::uuid is null or job_id is null or job_id = $4::uuid)
order by last_message_at desc limit 1`, pid, counterpart, appUUID, jobUUID))
		if err == nil {
			thread = found
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return EmailThread{}, EmailMessage{}, err
		}
	}
	queries := r.db.Q
	var tx pgx.Tx
	if thread.ID == "" {
		pool := r.db.Pool()
		if pool == nil {
			return EmailThread{}, EmailMessage{}, fmt.Errorf("database unavailable")
		}
		tx, err = pool.Begin(ctx)
		if err != nil {
			return EmailThread{}, EmailMessage{}, err
		}
		defer func() { _ = tx.Rollback(ctx) }()
		queries = r.db.Q.WithTx(tx)
		row, err := queries.InsertJobtraceEmailThread(ctx, postgres.InsertJobtraceEmailThreadParams{
			ProfileID:     pid,
			ApplicationID: appUUID,
			JobID:         jobUUID,
			Subject:       subject,
			Counterpart:   counterpart,
		})
		if err != nil {
			return EmailThread{}, EmailMessage{}, err
		}
		thread = emailThreadFromRow(row.ID, row.ApplicationID, row.JobID, row.Subject, row.Counterpart, row.LastMessageAt, row.CreatedAt)
	} else {
		tid, err := database.ParseUUID(thread.ID)
		if err != nil {
			return EmailThread{}, EmailMessage{}, err
		}
		// An unlinked thread the anchored mail joined takes its anchors.
		if err := r.db.Pool().QueryRow(ctx, `
update jobs.jobtrace_email_threads
   set last_message_at = now(),
       application_id = coalesce(application_id, $2::uuid),
       job_id = coalesce(job_id, $3::uuid)
 where id = $1
returning coalesce(application_id::text, ''), coalesce(job_id::text, '')`, tid, appUUID, jobUUID).Scan(&thread.ApplicationID, &thread.JobID); err != nil {
			return EmailThread{}, EmailMessage{}, err
		}
	}

	tid, err := database.ParseUUID(thread.ID)
	if err != nil {
		return EmailThread{}, EmailMessage{}, err
	}
	if raw == nil {
		raw = json.RawMessage("{}")
	}
	if to == nil {
		to = []string{}
	}
	msgRow, err := queries.InsertJobtraceEmailMessage(ctx, postgres.InsertJobtraceEmailMessageParams{
		ThreadID:    tid,
		ProfileID:   pid,
		Direction:   direction,
		ProviderID:  providerID,
		FromAddress: from,
		ToAddresses: to,
		Subject:     subject,
		BodyText:    bodyText,
		BodyHtml:    bodyHTML,
		RawPayload:  raw,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		// The provider id belongs to another profile's message; never move it.
		return EmailThread{}, EmailMessage{}, fmt.Errorf("provider id already stored for another profile")
	}
	if err != nil {
		return EmailThread{}, EmailMessage{}, err
	}
	if msgRow.ThreadID != thread.ID {
		// A retry of mail already stored: it stays in its thread, and the thread
		// this call opened for it is rolled back rather than left empty.
		if tx != nil {
			_ = tx.Rollback(ctx)
		}
		existing, gerr := r.GetEmailThread(ctx, msgRow.ThreadID, profileID)
		if gerr != nil || existing == nil {
			return EmailThread{}, EmailMessage{}, fmt.Errorf("stored message thread lookup failed: %w", gerr)
		}
		thread = *existing
	} else {
		var q postgres.DBTX = r.db.Pool()
		if tx != nil {
			q = tx
		}
		if err := r.enqueueEmailForward(ctx, q, msgRow.ID, profileID, from, direction); err != nil {
			if tx != nil {
				_ = tx.Rollback(ctx)
			}
			return EmailThread{}, EmailMessage{}, err
		}
		if tx != nil {
			if err := tx.Commit(ctx); err != nil {
				return EmailThread{}, EmailMessage{}, err
			}
		}
	}
	msg := EmailMessage{
		ID:          msgRow.ID,
		ThreadID:    msgRow.ThreadID,
		Direction:   msgRow.Direction,
		ProviderID:  msgRow.ProviderID,
		FromAddress: msgRow.FromAddress,
		ToAddresses: msgRow.ToAddresses,
		Subject:     msgRow.Subject,
		BodyText:    msgRow.BodyText,
		BodyHTML:    msgRow.BodyHtml,
		ReceivedAt:  database.PgTimestamptzTime(msgRow.ReceivedAt),
	}
	return thread, msg, nil
}

func emailThreadFromRow(id, applicationID, jobID, subject, counterpart string, last, created pgtype.Timestamptz) EmailThread {
	return EmailThread{
		ID:            id,
		ApplicationID: applicationID,
		JobID:         jobID,
		Subject:       subject,
		Counterpart:   counterpart,
		LastMessageAt: database.PgTimestamptzTime(last),
		CreatedAt:     database.PgTimestamptzTime(created),
	}
}

func pgReadAt(t pgtype.Timestamptz) *time.Time {
	if !t.Valid {
		return nil
	}
	v := t.Time
	return &v
}

func newApplyInboxLocalPart(name, email string) (string, error) {
	stem := applyInboxNameStem(name)
	if stem == "" {
		local, _, _ := strings.Cut(email, "@")
		local, _, _ = strings.Cut(local, "+")
		stem = applyInboxNameStem(local)
	}
	if stem == "" {
		stem = "applicant"
	}
	var b [4]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return stem + "." + hex.EncodeToString(b[:]), nil
}

func applyInboxNameStem(value string) string {
	var out strings.Builder
	separator := false
	for _, r := range strings.ToLower(strings.TrimSpace(value)) {
		if r >= 'a' && r <= 'z' || r >= '0' && r <= '9' {
			if separator && out.Len() > 0 && out.Len() < 23 {
				out.WriteByte('.')
			}
			separator = false
			if out.Len() >= 24 {
				break
			}
			out.WriteRune(r)
		} else {
			separator = true
		}
	}
	return out.String()
}
