package jobs

import (
	"context"
	"errors"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"strconv"
	"strings"
)

// MailThreadFilter narrows the apply-inbox thread list.
type MailThreadFilter struct {
	Q string
	// Folder is one of MailFolders; "" means inbox.
	Folder string
	// Label keeps threads tagged with it, or untagged ones whose newest inbound
	// message carries it.
	Label      string
	UnreadOnly bool
	// ApplicationID keeps threads linked to that application.
	ApplicationID string
	// From matches the counterpart, or any message's sender address or name.
	From string
}

// MailFolders are the thread-list folders. "all" is every thread not in Trash.
var MailFolders = []string{"inbox", "archived", "starred", "snoozed", "awaiting", "sent", "trash", "all"}

func knownMailFolder(folder string) bool {
	for _, f := range MailFolders {
		if f == folder {
			return true
		}
	}
	return false
}

// MailForwardSettings says which categories reach the personal inbox.
type MailForwardSettings struct {
	ForwardAll bool     `json:"forwardAll"`
	Labels     []string `json:"labels"`
}

// mailThreadStore is the thread-action storage. *Repository satisfies it;
// handlers fall back to the plain list when a fake does not.
type mailThreadStore interface {
	SearchEmailMessagesInFolder(ctx context.Context, profileID, q, label, folder string, limit, offset int32) ([]EmailMessage, error)
	EmailThreadArchived(ctx context.Context, profileID, threadID string) (bool, error)
	ListEmailThreads(ctx context.Context, profileID string, f MailThreadFilter, limit, offset int32) ([]EmailThread, int, error)
	SetEmailThreadArchived(ctx context.Context, profileID, threadID string, archived bool) (bool, error)
	SetEmailThreadDeleted(ctx context.Context, profileID, threadID string, deleted bool) (bool, error)
	LinkEmailThreadApplication(ctx context.Context, profileID, threadID, applicationID string) (bool, error)
	GetEmailMessage(ctx context.Context, profileID string, messageID int64) (*EmailMessage, error)
	GetMailForwardSettings(ctx context.Context, profileID string) (MailForwardSettings, error)
	PutMailForwardSettings(ctx context.Context, profileID string, in MailForwardSettings) (MailForwardSettings, error)
}

// Folder predicates over threadFrom's columns. A thread is snoozed while
// snoozed_until is in the future; after that it is back in the inbox.
const (
	threadInInbox  = `t.deleted_at is null and t.archived_at is null and (t.snoozed_until is null or t.snoozed_until <= now())`
	threadSnoozed  = `t.deleted_at is null and t.snoozed_until > now()`
	threadStarred  = `t.deleted_at is null and t.starred_at is not null`
	threadArchived = `t.deleted_at is null and t.archived_at is not null`
	threadAwaiting = `t.deleted_at is null and t.archived_at is null and newest.direction = 'outbound'`
	threadSent     = `t.deleted_at is null and counts.outbound > 0`
	threadTrash    = `t.deleted_at is not null`
	threadAll      = `t.deleted_at is null`
)

// forwardedCopy is true for the copy a candidate forwarded to their own
// email (stored as outbound with "forwardOf"). It is a record, not a message
// to the employer, so it never makes a thread look answered or awaited.
func forwardedCopy(alias string) string {
	return `coalesce(` + alias + `.raw_payload ? 'forwardOf', false)`
}

// mailFolderSQL returns the folder's predicate and order. Both are literals.
func mailFolderSQL(folder string) (string, string) {
	const byLatest = `t.last_message_at desc, t.id desc`
	switch folder {
	case "archived":
		return threadArchived, byLatest
	case "starred":
		return threadStarred, byLatest
	case "snoozed":
		return threadSnoozed, byLatest
	case "awaiting":
		return threadAwaiting, byLatest
	case "sent":
		return threadSent, byLatest
	case "trash":
		return threadTrash, byLatest
	case "all":
		return threadAll, byLatest
	}
	// A woken snooze rises to its wake time.
	return threadInInbox, `greatest(t.last_message_at, coalesce(t.snoozed_until, t.last_message_at)) desc, t.id desc`
}

const threadTable = `
from linear_job.jobtrace_email_threads t`

// Per-thread message reads: the newest inbound label, the newest message (its
// id and direction), and message counts.
var (
	threadLatestLabel = `
left join lateral (
  select m.label
  from linear_job.jobtrace_email_messages m
  where m.thread_id = t.id and m.direction = 'inbound'
  order by m.received_at desc, m.id desc
  limit 1
) latest on true`
	threadNewest = `
left join lateral (
  select m.id, m.direction
  from linear_job.jobtrace_email_messages m
  where m.thread_id = t.id and not ` + forwardedCopy("m") + `
  order by m.received_at desc, m.id desc
  limit 1
) newest on true`
	threadCounts = `
left join lateral (
  select count(*) filter (where u.read_at is null and u.direction = 'inbound')::int as unread,
         count(*) filter (where u.direction = 'outbound' and not ` + forwardedCopy("u") + `)::int as outbound,
         count(*)::int as total
  from linear_job.jobtrace_email_messages u
  where u.thread_id = t.id
) counts on true`
)

// threadJoins adds what a thread row shows to a set of threads t.
var threadJoins = `
left join linear_job.jobtrace_applications a on a.id = t.application_id and a.profile_id = t.profile_id` +
	threadLatestLabel + threadNewest + threadCounts

// threadFrom reads every thread with its joins. ListEmailThreads picks its
// page first instead, so a long mailbox pays for the returned rows only.
var threadFrom = threadTable + threadJoins

const threadColumns = `
select t.id::text, coalesce(t.application_id::text, ''), coalesce(t.job_id::text, ''), t.subject, t.counterpart,
  t.last_message_at, t.created_at, coalesce(counts.unread, 0), coalesce(t.user_label, latest.label, ''),
  coalesce((
    select case when p.direction = 'outbound' then 'You: ' else '' end
      || left(regexp_replace(left(p.body_text, 2000), '\s+', ' ', 'g'), 160)
      from linear_job.jobtrace_email_messages p where p.id = newest.id), ''),
  t.archived_at is not null, t.user_label is not null,
  coalesce((
    select n.raw_payload->>'from' from linear_job.jobtrace_email_messages n
     where n.thread_id = t.id and n.direction = 'inbound' and lower(n.from_address) = lower(t.counterpart)
     order by n.received_at desc, n.id desc limit 1), ''),
  t.starred_at is not null, case when t.snoozed_until > now() then t.snoozed_until end, t.deleted_at is not null,
  coalesce(newest.direction, ''), coalesce(counts.total, 0),
  coalesce(a.job_title, ''), coalesce(a.job_company, ''), coalesce(a.status, '')`

func scanEmailThread(row pgx.Row) (EmailThread, error) {
	var t EmailThread
	var tagged bool
	var rawFrom string
	var snoozed pgtype.Timestamptz
	if err := row.Scan(&t.ID, &t.ApplicationID, &t.JobID, &t.Subject, &t.Counterpart, &t.LastMessageAt,
		&t.CreatedAt, &t.UnreadCount, &t.Label, &t.Preview, &t.Archived, &tagged, &rawFrom,
		&t.Starred, &snoozed, &t.Deleted, &t.LastDirection, &t.MessageCount,
		&t.JobTitle, &t.JobCompany, &t.ApplicationStatus); err != nil {
		return EmailThread{}, err
	}
	if snoozed.Valid {
		v := snoozed.Time
		t.SnoozedUntil = &v
	}
	t.CounterpartName = senderName(rawFrom)
	t.LabelSource = threadLabelSource(t.Label, tagged)
	t.Preview = strings.TrimSpace(t.Preview)
	return t, nil
}

// optionalUUID parses s, or returns a NULL uuid when s is empty.
func optionalUUID(s string) (pgtype.UUID, error) {
	if strings.TrimSpace(s) == "" {
		return pgtype.UUID{}, nil
	}
	return database.ParseUUID(strings.TrimSpace(s))
}

// ListEmailThreads lists one folder's threads with each thread's label (the
// candidate's tag, else the newest inbound label), a preview of its newest
// message ("You: …" when it was sent), its flags, and its application.
func (r *Repository) ListEmailThreads(ctx context.Context, profileID string, f MailThreadFilter, limit, offset int32) ([]EmailThread, int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, 0, err
	}
	appID, err := optionalUUID(f.ApplicationID)
	if err != nil {
		return nil, 0, err
	}
	folderWhere, order := mailFolderSQL(f.Folder)
	args := []any{pid}
	arg := func(value any) string {
		args = append(args, value)
		return "$" + strconv.Itoa(len(args))
	}
	where := `
where t.profile_id = $1 and ` + folderWhere
	// Matched literally: a % or _ in the search is not a wildcard.
	if q := likeEscaper.Replace(strings.TrimSpace(f.Q)); q != "" {
		like := ` ilike '%' || ` + arg(q) + `::text || '%' escape '\'`
		where += `
  and (t.subject` + like + ` or t.counterpart` + like + `
    or exists (
      select 1 from linear_job.jobtrace_email_messages s
      where s.thread_id = t.id
        and (s.subject` + like + ` or s.body_text` + like + ` or s.from_address` + like + `)))`
	}
	label := strings.TrimSpace(f.Label)
	if label != "" {
		where += `
  and coalesce(t.user_label, latest.label, '') = ` + arg(label)
	}
	if f.UnreadOnly {
		where += `
  and coalesce(counts.unread, 0) > 0`
	}
	if appID.Valid {
		where += `
  and t.application_id = ` + arg(appID)
	}
	if from := likeEscaper.Replace(strings.TrimSpace(f.From)); from != "" {
		like := ` ilike '%' || ` + arg(from) + `::text || '%' escape '\'`
		where += `
  and (t.counterpart` + like + `
    or exists (
      select 1 from linear_job.jobtrace_email_messages s
      where s.thread_id = t.id
        and (s.from_address` + like + ` or coalesce(s.raw_payload->>'from', '')` + like + `)))`
	}
	matching := threadTable
	if label != "" {
		matching += threadLatestLabel
	}
	if strings.Contains(folderWhere, "newest.") {
		matching += threadNewest
	}
	if f.UnreadOnly || strings.Contains(folderWhere, "counts.") {
		matching += threadCounts
	}
	matching += where
	var total int
	if err := r.db.Pool().QueryRow(ctx, `select count(*)::int `+matching, args...).Scan(&total); err != nil {
		return nil, 0, err
	}
	page := threadColumns + `
from (
  select t.* ` + matching + `
  order by ` + order + `
  limit ` + arg(limit) + ` offset ` + arg(offset) + `
) t` + threadJoins + `
order by ` + order
	rows, err := r.db.Pool().Query(ctx, page, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := make([]EmailThread, 0)
	for rows.Next() {
		t, err := scanEmailThread(rows)
		if err != nil {
			return nil, 0, err
		}
		out = append(out, t)
	}
	return out, total, rows.Err()
}

// GetEmailThread reads one of the profile's threads with the same fields as
// the list, including a thread in Trash (Deleted), so Trash can open it.
// Callers that act on a thread refuse a Deleted one.
func (r *Repository) GetEmailThread(ctx context.Context, threadID, profileID string) (*EmailThread, error) {
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return nil, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	t, err := scanEmailThread(r.db.Pool().QueryRow(ctx, threadColumns+threadFrom+`
where t.id = $1 and t.profile_id = $2`, tid, pid))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &t, nil
}

// SetEmailThreadArchived moves a thread out of (or back into) the inbox.
// Archiving marks it read, so the inbox badge only counts what is in view.
func (r *Repository) SetEmailThreadArchived(ctx context.Context, profileID, threadID string, archived bool) (bool, error) {
	return r.setThreadFlag(ctx, profileID, threadID, "archived_at", archived)
}

// SetEmailThreadDeleted hides a thread everywhere, or restores it.
func (r *Repository) SetEmailThreadDeleted(ctx context.Context, profileID, threadID string, deleted bool) (bool, error) {
	return r.setThreadFlag(ctx, profileID, threadID, "deleted_at", deleted)
}

func (r *Repository) setThreadFlag(ctx context.Context, profileID, threadID, column string, on bool) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return false, err
	}
	value := "null"
	if on {
		value = "now()"
	}
	// column is one of two literals chosen above, never caller input. A thread
	// in Trash is not archived or unarchived; restore it first.
	scope, also := "", ""
	if column == "archived_at" {
		scope = " and deleted_at is null"
		// Archiving ends a snooze: a woken thread would otherwise stay hidden.
		if on {
			also = ", snoozed_until = null"
		}
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_threads set `+column+` = `+value+also+`
where id = $1 and profile_id = $2`+scope, tid, pid)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, nil
	}
	if on {
		if _, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_messages set read_at = now()
where thread_id = $1 and profile_id = $2 and read_at is null and direction = 'inbound'`, tid, pid); err != nil {
			return true, err
		}
	}
	return true, nil
}

// ReviveEmailThread returns a thread to the inbox when new mail arrives on
// it: out of Archived, Trash, and any snooze.
func (r *Repository) ReviveEmailThread(ctx context.Context, profileID, threadID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_threads set archived_at = null, deleted_at = null, snoozed_until = null
where id = $1 and profile_id = $2
  and (archived_at is not null or deleted_at is not null or snoozed_until is not null)`, tid, pid)
	return err
}

// LinkEmailThreadApplication attaches a thread to one of the profile's
// applications (and its job), or detaches it when applicationID is "". A
// thread in Trash is not linked.
func (r *Repository) LinkEmailThreadApplication(ctx context.Context, profileID, threadID, applicationID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return false, err
	}
	if applicationID == "" {
		tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_threads set application_id = null, job_id = null
where id = $1 and profile_id = $2 and deleted_at is null`, tid, pid)
		return err == nil && tag.RowsAffected() > 0, err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_threads t
set application_id = a.id, job_id = a.job_id
from linear_job.jobtrace_applications a
where t.id = $1 and t.profile_id = $2 and t.deleted_at is null and a.id = $3 and a.profile_id = $2`, tid, pid, aid)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// GetEmailMessage reads one message the profile owns from a visible thread.
func (r *Repository) GetEmailMessage(ctx context.Context, profileID string, messageID int64) (*EmailMessage, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var m EmailMessage
	err = r.db.Pool().QueryRow(ctx, `
select m.id, m.thread_id::text, m.direction, m.provider_id, m.from_address, m.to_addresses, m.subject,
  m.body_text, m.body_html, m.label, m.read_at, m.received_at
from linear_job.jobtrace_email_messages m
join linear_job.jobtrace_email_threads t on t.id = m.thread_id and t.deleted_at is null
where m.id = $1 and m.profile_id = $2`, messageID, pid).Scan(
		&m.ID, &m.ThreadID, &m.Direction, &m.ProviderID, &m.FromAddress, &m.ToAddresses, &m.Subject,
		&m.BodyText, &m.BodyHTML, &m.Label, &m.ReadAt, &m.ReceivedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &m, nil
}

func (r *Repository) GetMailForwardSettings(ctx context.Context, profileID string) (MailForwardSettings, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return MailForwardSettings{}, err
	}
	s := MailForwardSettings{ForwardAll: true, Labels: []string{}}
	err = r.db.Pool().QueryRow(ctx, `
select forward_all, labels from linear_job.jobtrace_mail_forward_settings where profile_id = $1`, pid).
		Scan(&s.ForwardAll, &s.Labels)
	if errors.Is(err, pgx.ErrNoRows) {
		return MailForwardSettings{ForwardAll: true, Labels: []string{}}, nil
	}
	if s.Labels == nil {
		s.Labels = []string{}
	}
	return s, err
}

func (r *Repository) PutMailForwardSettings(ctx context.Context, profileID string, in MailForwardSettings) (MailForwardSettings, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return MailForwardSettings{}, err
	}
	out := MailForwardSettings{}
	err = r.db.Pool().QueryRow(ctx, `
insert into linear_job.jobtrace_mail_forward_settings (profile_id, forward_all, labels)
values ($1, $2, $3)
on conflict (profile_id) do update set forward_all = excluded.forward_all, labels = excluded.labels, updated_at = now()
returning forward_all, labels`, pid, in.ForwardAll, nonNilSlice(in.Labels)).Scan(&out.ForwardAll, &out.Labels)
	if out.Labels == nil {
		out.Labels = []string{}
	}
	return out, err
}

// ShouldForwardLabel reports whether a message with this label is copied to
// the personal inbox. A settings read failure forwards, as before settings existed.
func (r *Repository) ShouldForwardLabel(ctx context.Context, profileID, label string) bool {
	s, err := r.GetMailForwardSettings(ctx, profileID)
	if err != nil || s.ForwardAll {
		return true
	}
	if label == "" {
		label = "other"
	}
	for _, l := range s.Labels {
		if l == label {
			return true
		}
	}
	return false
}

// EmailThreadArchived reports whether a visible thread sits in Archived.
func threadLabelSource(label string, tagged bool) string {
	switch {
	case tagged:
		return "user"
	case label != "":
		return "auto"
	}
	return ""
}

// SetEmailThreadLabel tags a visible thread with one of MailLabels; an empty
// label clears the tag so the classifier's label shows again.
func (r *Repository) SetEmailThreadLabel(ctx context.Context, profileID, threadID, label string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_threads set user_label = nullif($3, '')
 where profile_id = $1 and id = $2 and deleted_at is null`, pid, tid, strings.TrimSpace(label))
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// EmailThreadLabel returns a visible thread's effective label and its source.
func (r *Repository) EmailThreadLabel(ctx context.Context, profileID, threadID string) (string, string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", "", err
	}
	var label string
	var tagged bool
	err = r.db.Pool().QueryRow(ctx, `
select coalesce(t.user_label, (
         select m.label from linear_job.jobtrace_email_messages m
          where m.thread_id = t.id and m.direction = 'inbound'
          order by m.received_at desc, m.id desc limit 1), ''),
       t.user_label is not null
  from linear_job.jobtrace_email_threads t
 where t.profile_id = $1 and t.id = $2::uuid and t.deleted_at is null`, pid, threadID).Scan(&label, &tagged)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", nil
	}
	if err != nil {
		return "", "", err
	}
	return label, threadLabelSource(label, tagged), nil
}

// EmailThreadReplyIDs returns the RFC message-ids of a thread's inbound mail,
// oldest first, so a reply can carry In-Reply-To/References.
func (r *Repository) EmailThreadReplyIDs(ctx context.Context, profileID, threadID string) ([]string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select coalesce(m.raw_payload->>'message_id', '')
  from linear_job.jobtrace_email_messages m
 where m.profile_id = $1 and m.thread_id = $2::uuid and m.direction = 'inbound'
 order by m.received_at, m.id`, pid, threadID)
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
		if id = strings.TrimSpace(id); id != "" {
			out = append(out, id)
		}
	}
	return out, rows.Err()
}

func (r *Repository) EmailThreadArchived(ctx context.Context, profileID, threadID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	var archived bool
	err = r.db.Pool().QueryRow(ctx, `
select archived_at is not null from linear_job.jobtrace_email_threads
 where profile_id = $1 and id = $2::uuid and deleted_at is null`, pid, threadID).Scan(&archived)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return archived, err
}
