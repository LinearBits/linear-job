package jobs

import (
	"context"
	"errors"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"strings"
	"time"
)

// MailFolderCounts are the thread counts per folder, by MailFolders' rules.
type MailFolderCounts struct {
	Inbox    int `json:"inbox"`
	Unread   int `json:"unread"`
	Starred  int `json:"starred"`
	Snoozed  int `json:"snoozed"`
	Awaiting int `json:"awaiting"`
	Sent     int `json:"sent"`
	Archived int `json:"archived"`
	Trash    int `json:"trash"`
	// Labels counts inbox threads per effective label; unlabeled ones are left out.
	Labels map[string]int `json:"labels"`
}

// ApplicationMailSummary is the mail on one application's threads.
type ApplicationMailSummary struct {
	ApplicationID string    `json:"applicationId"`
	Threads       int       `json:"threads"`
	Unread        int       `json:"unread"`
	LastMessageAt time.Time `json:"lastMessageAt"`
	LastDirection string    `json:"lastDirection"`
	// LatestThreadID is the application's most recently active thread.
	LatestThreadID string `json:"latestThreadId"`
}

// Bulk thread actions, by the same rules as the one-thread endpoints.
var mailBulkActions = []string{"archive", "unarchive", "delete", "restore", "read", "unread", "star", "unstar", "label", "purge"}

func knownMailBulkAction(action string) bool {
	for _, a := range mailBulkActions {
		if a == action {
			return true
		}
	}
	return false
}

// SetEmailThreadStarred stars or unstars a thread that is not in Trash.
func (r *Repository) SetEmailThreadStarred(ctx context.Context, profileID, threadID string, starred bool) (bool, error) {
	pid, tid, err := parseThreadIDs(profileID, threadID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_threads
   set starred_at = case when $3 then coalesce(starred_at, now()) end
 where id = $1 and profile_id = $2 and deleted_at is null`, tid, pid, starred)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// SetEmailThreadSnoozed hides a thread that is not in Trash from the inbox
// until the given time; nil wakes it now. It does not change read state.
func (r *Repository) SetEmailThreadSnoozed(ctx context.Context, profileID, threadID string, until *time.Time) (bool, error) {
	pid, tid, err := parseThreadIDs(profileID, threadID)
	if err != nil {
		return false, err
	}
	var at pgtype.Timestamptz
	if until != nil {
		at = pgtype.Timestamptz{Time: *until, Valid: true}
	}
	tag, err := r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_threads
   set snoozed_until = $3,
       -- A snoozed thread comes back to the inbox, so it cannot stay archived.
       archived_at = case when $3::timestamptz is null then archived_at end
 where id = $1 and profile_id = $2 and deleted_at is null`, tid, pid, at)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// MarkEmailThreadUnread marks the newest inbound message of one of the
// profile's threads unread. found is false when the profile has no such
// thread; updated is 0 when the thread has no inbound mail or it was unread.
func (r *Repository) MarkEmailThreadUnread(ctx context.Context, profileID, threadID string) (found bool, updated int, err error) {
	pid, tid, err := parseThreadIDs(profileID, threadID)
	if err != nil {
		return false, 0, err
	}
	err = r.db.Pool().QueryRow(ctx, `
with th as (
  select id from linear_job.jobtrace_email_threads where id = $1 and profile_id = $2
), target as (
  select m.id from linear_job.jobtrace_email_messages m
   where m.thread_id in (select id from th) and m.direction = 'inbound'
   order by m.received_at desc, m.id desc limit 1
), upd as (
  update linear_job.jobtrace_email_messages set read_at = null
   where id in (select id from target) and read_at is not null
  returning 1
)
select exists (select 1 from th), (select count(*) from upd)::int`, tid, pid).Scan(&found, &updated)
	return found, updated, err
}

// PurgeEmailThread permanently deletes a thread in Trash and its messages.
// The foreign keys cascade: interview events detected from its mail (and
// their reminders) and pending forwards of its messages go with it.
func (r *Repository) PurgeEmailThread(ctx context.Context, profileID, threadID string) (bool, error) {
	pid, tid, err := parseThreadIDs(profileID, threadID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
delete from linear_job.jobtrace_email_threads
 where id = $1 and profile_id = $2 and deleted_at is not null`, tid, pid)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// BulkUpdateEmailThreads applies one action to the profile's threads among
// ids. It returns how many threads the action applied to, except read and
// unread, which return how many messages changed (as the one-thread
// endpoints do). Threads in Trash only take restore, purge, read and unread.
func (r *Repository) BulkUpdateEmailThreads(ctx context.Context, profileID string, ids []string, action, label string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	tids := make([]pgtype.UUID, 0, len(ids))
	for _, id := range ids {
		tid, err := database.ParseUUID(id)
		if err != nil {
			return 0, err
		}
		tids = append(tids, tid)
	}
	if len(tids) == 0 {
		return 0, nil
	}
	const owned = `profile_id = $1 and id = any($2::uuid[])`
	// Archiving or deleting marks the inbound mail read, as one thread does.
	markRead := func(set, extra string) string {
		return `
with upd as (
  update linear_job.jobtrace_email_threads set ` + set + `
   where ` + owned + extra + `
  returning id
), seen as (
  update linear_job.jobtrace_email_messages set read_at = now()
   where thread_id in (select id from upd) and read_at is null and direction = 'inbound'
)
select count(*)::int from upd`
	}
	plain := func(set, extra string) string {
		return `
with upd as (
  update linear_job.jobtrace_email_threads set ` + set + `
   where ` + owned + extra + `
  returning id
)
select count(*)::int from upd`
	}
	args := []any{pid, tids}
	var stmt string
	switch action {
	case "archive":
		stmt = markRead(`archived_at = coalesce(archived_at, now()), snoozed_until = null`, ` and deleted_at is null`)
	case "unarchive":
		stmt = plain(`archived_at = null`, ` and deleted_at is null`)
	case "delete":
		stmt = markRead(`deleted_at = coalesce(deleted_at, now())`, ``)
	case "restore":
		stmt = plain(`deleted_at = null`, ` and deleted_at is not null`)
	case "star":
		stmt = plain(`starred_at = coalesce(starred_at, now())`, ` and deleted_at is null`)
	case "unstar":
		stmt = plain(`starred_at = null`, ` and deleted_at is null`)
	case "label":
		stmt = plain(`user_label = nullif($3, '')`, ` and deleted_at is null`)
		args = append(args, strings.TrimSpace(label))
	case "purge":
		stmt = `
with del as (
  delete from linear_job.jobtrace_email_threads
   where ` + owned + ` and deleted_at is not null
  returning id
)
select count(*)::int from del`
	case "read":
		stmt = `
with upd as (
  update linear_job.jobtrace_email_messages set read_at = now()
   where profile_id = $1 and thread_id = any($2::uuid[]) and read_at is null and direction = 'inbound'
  returning 1
)
select count(*)::int from upd`
	case "unread":
		stmt = `
with target as (
  select distinct on (m.thread_id) m.id
    from linear_job.jobtrace_email_messages m
   where m.profile_id = $1 and m.thread_id = any($2::uuid[]) and m.direction = 'inbound'
   order by m.thread_id, m.received_at desc, m.id desc
), upd as (
  update linear_job.jobtrace_email_messages set read_at = null
   where id in (select id from target) and read_at is not null
  returning 1
)
select count(*)::int from upd`
	default:
		return 0, errors.New("unknown bulk action")
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, stmt, args...).Scan(&n)
	return n, err
}

// CountMailFolders counts the profile's threads per folder in one pass.
func (r *Repository) CountMailFolders(ctx context.Context, profileID string) (MailFolderCounts, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return MailFolderCounts{}, err
	}
	out := MailFolderCounts{Labels: map[string]int{}}
	var labels map[string]int
	err = r.db.Pool().QueryRow(ctx, `
with th as (
  select (`+threadInInbox+`) as inbox,
         (`+threadStarred+`) as starred,
         (`+threadSnoozed+`) as snoozed,
         (`+threadAwaiting+`) as awaiting,
         (`+threadSent+`) as sent,
         (`+threadArchived+`) as archived,
         (`+threadTrash+`) as trash,
         coalesce(counts.unread, 0) > 0 as unread,
         coalesce(t.user_label, latest.label, '') as label
  `+threadFrom+`
  where t.profile_id = $1
)
select count(*) filter (where inbox)::int,
       count(*) filter (where inbox and unread)::int,
       count(*) filter (where starred)::int,
       count(*) filter (where snoozed)::int,
       count(*) filter (where awaiting)::int,
       count(*) filter (where sent)::int,
       count(*) filter (where archived)::int,
       count(*) filter (where trash)::int,
       coalesce((select jsonb_object_agg(g.label, g.n)
                   from (select label, count(*)::int as n from th
                          where inbox and label <> '' group by label) g), '{}'::jsonb)
  from th`, pid).Scan(&out.Inbox, &out.Unread, &out.Starred, &out.Snoozed, &out.Awaiting,
		&out.Sent, &out.Archived, &out.Trash, &labels)
	if err != nil {
		return MailFolderCounts{}, err
	}
	for k, v := range labels {
		out.Labels[k] = v
	}
	return out, nil
}

// SummarizeApplicationMail aggregates the profile's threads (not in Trash)
// per linked application; with applicationIDs, only those applications.
func (r *Repository) SummarizeApplicationMail(ctx context.Context, profileID string, applicationIDs []string) ([]ApplicationMailSummary, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	aids := make([]pgtype.UUID, 0, len(applicationIDs))
	for _, id := range applicationIDs {
		aid, err := database.ParseUUID(id)
		if err != nil {
			return nil, err
		}
		aids = append(aids, aid)
	}
	rows, err := r.db.Pool().Query(ctx, `
select t.application_id::text,
       count(*)::int,
       coalesce(sum(counts.unread), 0)::int,
       max(t.last_message_at),
       coalesce((array_agg(newest.direction order by t.last_message_at desc, t.id desc))[1], ''),
       (array_agg(t.id::text order by t.last_message_at desc, t.id desc))[1]
  from linear_job.jobtrace_email_threads t
  left join lateral (
    select m.direction from linear_job.jobtrace_email_messages m
     where m.thread_id = t.id and not `+forwardedCopy("m")+`
     order by m.received_at desc, m.id desc limit 1
  ) newest on true
  left join lateral (
    select count(*) filter (where u.read_at is null and u.direction = 'inbound')::int as unread
      from linear_job.jobtrace_email_messages u where u.thread_id = t.id
  ) counts on true
 where t.profile_id = $1 and t.deleted_at is null and t.application_id is not null
   and (cardinality($2::uuid[]) = 0 or t.application_id = any($2::uuid[]))
 group by t.application_id
 order by max(t.last_message_at) desc`, pid, aids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ApplicationMailSummary, 0)
	for rows.Next() {
		var s ApplicationMailSummary
		if err := rows.Scan(&s.ApplicationID, &s.Threads, &s.Unread, &s.LastMessageAt, &s.LastDirection, &s.LatestThreadID); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// GetMailSignature returns the profile's reply signature ("" when unset).
func (r *Repository) GetMailSignature(ctx context.Context, profileID string) (string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", err
	}
	var sig string
	err = r.db.Pool().QueryRow(ctx, `
select signature from linear_job.jobtrace_mail_forward_settings where profile_id = $1`, pid).Scan(&sig)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	return sig, err
}

// PutMailSignature saves the signature and leaves the forwarding choices as
// they are; a new row keeps forwarding's defaults.
func (r *Repository) PutMailSignature(ctx context.Context, profileID, signature string) (string, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return "", err
	}
	var saved string
	err = r.db.Pool().QueryRow(ctx, `
insert into linear_job.jobtrace_mail_forward_settings (profile_id, signature)
values ($1, $2)
on conflict (profile_id) do update set signature = excluded.signature, updated_at = now()
returning signature`, pid, signature).Scan(&saved)
	return saved, err
}

func parseThreadIDs(profileID, threadID string) (pgtype.UUID, pgtype.UUID, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return pgtype.UUID{}, pgtype.UUID{}, err
	}
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return pgtype.UUID{}, pgtype.UUID{}, err
	}
	return pid, tid, nil
}
