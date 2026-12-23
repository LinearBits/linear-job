package jobs

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const maxApplyInboxCollisionRetries = 5

var legacyApplyInboxLocal = regexp.MustCompile(`^u_[0-9a-f]{32}$`)

func (r *Repository) EnableApplyInbox(ctx context.Context, profileID, domain string) (ApplicantProfile, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ApplicantProfile{}, err
	}
	domain = mail.CareersDomain(domain)
	existing, err := r.GetApplicantProfile(ctx, profileID)
	if err != nil {
		return ApplicantProfile{}, err
	}
	local, address := existingApplyInboxIdentity(existing, domain)
	if local != "" && address != "" && !legacyApplyInboxLocal.MatchString(local) {
		if existing != nil && existing.ApplyInboxEnabled &&
			strings.TrimSpace(existing.ApplyInboxLocalPart) != "" &&
			strings.EqualFold(strings.TrimSpace(existing.ApplyInboxAddress), address) {
			return *existing, nil
		}
	}
	if err := r.db.Q.EnsureJobtraceApplicantProfileRow(ctx, pid); err != nil {
		return ApplicantProfile{}, err
	}
	if local != "" && address != "" && !legacyApplyInboxLocal.MatchString(local) {
		return r.setApplyInbox(ctx, pid, local, address)
	}
	if r.profileLookup == nil {
		return ApplicantProfile{}, errors.New("profile lookup is required")
	}
	accountProfile, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
	if err != nil {
		return ApplicantProfile{}, err
	}
	if accountProfile == nil {
		return ApplicantProfile{}, pgx.ErrNoRows
	}
	accountName, accountEmail := accountProfile.DisplayName, accountProfile.Email
	if existing != nil {
		accountName = firstNonBlank(existing.FullName, accountName)
		accountEmail = firstNonBlank(existing.Email, accountEmail)
	}
	for attempt := 0; attempt < maxApplyInboxCollisionRetries; attempt++ {
		local, err = newApplyInboxLocalPart(accountName, accountEmail)
		if err != nil {
			return ApplicantProfile{}, err
		}
		address = local + "@" + domain
		profile, setErr := r.allocateApplyInbox(ctx, profileID, pid, local, address)
		if setErr == nil {
			return profile, nil
		}
		if !database.IsUniqueViolation(setErr) {
			return ApplicantProfile{}, setErr
		}
	}
	return ApplicantProfile{}, fmt.Errorf("could not allocate unique apply inbox after %d attempts", maxApplyInboxCollisionRetries)
}

func (r *Repository) setApplyInbox(ctx context.Context, profileID pgtype.UUID, local, address string) (ApplicantProfile, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplicantProfile{}, err
	}
	defer tx.Rollback(ctx)
	var oldAddress string
	if err = tx.QueryRow(ctx, `select coalesce(apply_inbox_address,'') from linear_job.jobtrace_applicant_profile where profile_id=$1 for update`, profileID).Scan(&oldAddress); err != nil {
		return ApplicantProfile{}, err
	}
	if oldAddress != "" && oldAddress != address {
		if _, err = tx.Exec(ctx, `update linear_job.jobtrace_site_accounts set login_email=$2 where profile_id=$1 and login_email=''`, profileID, oldAddress); err != nil {
			return ApplicantProfile{}, err
		}
	}
	if mail.IsLegacyApplyAddress(oldAddress) && oldAddress != address {
		if _, err = tx.Exec(ctx, `update linear_job.jobtrace_applicant_profile set apply_inbox_address=$2,updated_at=now() where profile_id=$1`, profileID, address); err != nil {
			return ApplicantProfile{}, err
		}
	}
	row, err := r.db.Q.WithTx(tx).SetJobtraceApplyInbox(ctx, postgres.SetJobtraceApplyInboxParams{LocalPart: pgtype.Text{String: local, Valid: true}, Address: pgtype.Text{String: address, Valid: true}, ProfileID: profileID})
	if err != nil {
		return ApplicantProfile{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return ApplicantProfile{}, err
	}
	out := applicantProfileFromSetInbox(row)
	if err := loadProfileExtras(ctx, r.db.Pool(), profileID, &out); err != nil {
		return ApplicantProfile{}, err
	}
	return out, nil
}

func (r *Repository) allocateApplyInbox(ctx context.Context, profileID string, pid pgtype.UUID, local, address string) (ApplicantProfile, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ApplicantProfile{}, err
	}
	defer tx.Rollback(ctx)
	var oldLocal, oldAddress string
	err = tx.QueryRow(ctx, `select coalesce(apply_inbox_local_part,''), coalesce(apply_inbox_address,'') from linear_job.jobtrace_applicant_profile where profile_id=$1 for update`, pid).Scan(&oldLocal, &oldAddress)
	if err != nil {
		return ApplicantProfile{}, err
	}
	oldLocal = strings.ToLower(strings.TrimSpace(oldLocal))
	oldAddress = strings.ToLower(strings.TrimSpace(oldAddress))
	if oldLocal == "" && strings.Contains(oldAddress, "@") {
		oldLocal = strings.SplitN(oldAddress, "@", 2)[0]
	}
	if oldLocal != "" && oldAddress == "" {
		oldAddress = oldLocal + address[strings.LastIndex(address, "@"):]
	}
	if oldLocal == "" || legacyApplyInboxLocal.MatchString(oldLocal) {
		if oldLocal != "" && oldAddress != "" {
			tag, aliasErr := tx.Exec(ctx, `insert into linear_job.jobtrace_apply_inbox_aliases(local_part,profile_id,address) values($1,$2,$3) on conflict(local_part) do update set address=excluded.address where jobtrace_apply_inbox_aliases.profile_id=excluded.profile_id`, oldLocal, pid, oldAddress)
			if aliasErr != nil {
				return ApplicantProfile{}, aliasErr
			}
			if tag.RowsAffected() != 1 {
				return ApplicantProfile{}, fmt.Errorf("apply inbox alias belongs to another profile")
			}
		}
		_, err = tx.Exec(ctx, `insert into linear_job.jobtrace_apply_inbox_aliases(local_part,profile_id,address) values($1,$2,$3)`, local, pid, address)
		if err != nil {
			return ApplicantProfile{}, err
		}
		_, err = tx.Exec(ctx, `update linear_job.jobtrace_applicant_profile set apply_inbox_local_part=$2,apply_inbox_address=$3,apply_inbox_enabled=true,updated_at=now() where profile_id=$1`, pid, local, address)
	} else {
		_, err = tx.Exec(ctx, `update linear_job.jobtrace_applicant_profile set apply_inbox_enabled=true where profile_id=$1`, pid)
	}
	if err != nil {
		return ApplicantProfile{}, err
	}
	if err = tx.Commit(ctx); err != nil {
		return ApplicantProfile{}, err
	}
	out, err := r.GetApplicantProfile(ctx, profileID)
	if err != nil {
		return ApplicantProfile{}, err
	}
	return *out, nil
}

func existingApplyInboxIdentity(profile *ApplicantProfile, domain string) (string, string) {
	if profile == nil {
		return "", ""
	}
	local := strings.TrimSpace(strings.ToLower(profile.ApplyInboxLocalPart))
	address := strings.TrimSpace(strings.ToLower(profile.ApplyInboxAddress))
	if local == "" && address != "" {
		if at := strings.LastIndex(address, "@"); at > 0 {
			local = address[:at]
		}
	}
	if local != "" && (address == "" || strings.Contains(address, "@apply.")) {
		address = local + "@" + domain
	}
	return local, address
}

// inboxOwnerByLocalSQL resolves an apply alias to its owning profile id.
// Caller checks profileLookup for suspension and erasure markers.
const inboxOwnerByLocalSQL = `
select coalesce(
  (select p.profile_id from linear_job.jobtrace_applicant_profile p
    where p.apply_inbox_local_part = $1 and p.apply_inbox_local_part <> ''),
  (select a.profile_id from linear_job.jobtrace_apply_inbox_aliases a where a.local_part = $1)
)`

func (r *Repository) GetApplicantProfileByInboxLocal(ctx context.Context, localPart string) (*ApplicantProfile, error) {
	if r.profileLookup == nil {
		return nil, errors.New("profile lookup is required")
	}
	localPart = strings.TrimSpace(strings.ToLower(localPart))
	if localPart == "" {
		return nil, nil
	}
	// Runs on every inbound mail, so each branch is one index lookup.
	// The explicit <> '' lets a generic plan use the partial unique index.
	var pid pgtype.UUID
	err := r.db.Pool().QueryRow(ctx, inboxOwnerByLocalSQL, localPart).Scan(&pid)
	if database.IsNoRows(err) || !pid.Valid {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, database.PgUUIDString(pid))
	if err != nil {
		return nil, err
	}
	if profile == nil || profile.AccountStatus == "suspended" || profile.IsErased() {
		return nil, nil
	}
	row, err := r.db.Q.GetJobtraceApplicantProfile(ctx, pid)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	p := applicantProfileFromRow(row)
	return &p, nil
}

func (r *Repository) LookupInboxProfile(ctx context.Context, localPart string) (*applymail.InboxProfile, error) {
	p, err := r.GetApplicantProfileByInboxLocal(ctx, localPart)
	if err != nil || p == nil {
		return nil, err
	}
	return &applymail.InboxProfile{
		ProfileID:         p.ProfileID,
		ApplyInboxEnabled: p.ApplyInboxEnabled,
	}, nil
}

// QuotesOutboundMessage reports whether messageIDs (an inbound mail's
// In-Reply-To and References, whole and as local parts) name a message the
// candidate sent on the thread. Ours come back as the provider id; a
// forwarded copy is a record, not mail to the employer, so it does not count.
func (r *Repository) QuotesOutboundMessage(ctx context.Context, profileID, threadID string, messageIDs []string) (bool, error) {
	if len(messageIDs) == 0 {
		return false, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return false, err
	}
	var quoted bool
	err = r.db.Pool().QueryRow(ctx, `
select exists (
  select 1 from linear_job.jobtrace_email_messages m
   where m.provider_id = any($3::text[]) and m.provider_id <> ''
     and m.profile_id = $1 and m.thread_id = $2 and m.direction = 'outbound'
     and not `+forwardedCopy("m")+`)`, pid, tid, messageIDs).Scan(&quoted)
	return quoted, err
}

// OutboundThreadByMessageIDs is the thread of the newest message the candidate
// sent among messageIDs, or nil. A reply's References can also name inbound
// mail filed on other threads; the candidate's own message decides.
func (r *Repository) OutboundThreadByMessageIDs(ctx context.Context, profileID string, messageIDs []string) (*EmailThread, error) {
	if len(messageIDs) == 0 {
		return nil, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var threadID string
	err = r.db.Pool().QueryRow(ctx, `
select m.thread_id::text from linear_job.jobtrace_email_messages m
 where m.provider_id = any($2::text[]) and m.provider_id <> ''
   and m.profile_id = $1 and m.direction = 'outbound'
   and not `+forwardedCopy("m")+`
 order by m.id desc
 limit 1`, pid, messageIDs).Scan(&threadID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return r.GetEmailThread(ctx, threadID, profileID)
}

// IsCandidateAddress reports whether address is the candidate's own account
// or applicant-vault email, and not one of their apply aliases (which the
// vault email may hold, and which employers know).
func (r *Repository) IsCandidateAddress(ctx context.Context, profileID, address string) (bool, error) {
	address = strings.ToLower(strings.TrimSpace(address))
	if address == "" {
		return false, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	if r.profileLookup == nil {
		return false, errors.New("profile lookup is required")
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
	if err != nil {
		return false, err
	}
	matchesProfileEmail := profile != nil && strings.EqualFold(strings.TrimSpace(profile.Email), address)
	var own bool
	err = r.db.Pool().QueryRow(ctx, `
select ($3::boolean or exists (
  select 1 from linear_job.jobtrace_applicant_profile a where a.profile_id = $1 and lower(btrim(a.email)) = $2
)) and not exists (
  select 1 from linear_job.jobtrace_applicant_profile a
   where a.profile_id = $1 and lower(btrim(a.apply_inbox_address)) = $2
  union all
  select 1 from linear_job.jobtrace_apply_inbox_aliases x where x.profile_id = $1 and lower(btrim(x.address)) = $2
)`, pid, address, matchesProfileEmail).Scan(&own)
	return own, err
}

func (r *Repository) SetJobApplyEmail(ctx context.Context, jobID, applyEmail string) error {
	id, err := database.ParseUUID(jobID)
	if err != nil {
		return err
	}
	return r.db.Q.SetJobtraceJobApplyEmail(ctx, postgres.SetJobtraceJobApplyEmailParams{
		ApplyEmail: strings.TrimSpace(strings.ToLower(applyEmail)),
		ID:         id,
	})
}

func (r *Repository) GetJobApplyEmail(ctx context.Context, jobID string) (stored, applyURL string, err error) {
	id, err := database.ParseUUID(jobID)
	if err != nil {
		return "", "", err
	}
	row, err := r.db.Q.GetJobtraceJobApplyEmail(ctx, id)
	if database.IsNoRows(err) {
		return "", "", nil
	}
	if err != nil {
		return "", "", err
	}
	return row.ApplyEmail, row.ApplyUrl, nil
}

func (r *Repository) ResendWebhookEventProcessed(ctx context.Context, eventID string) (bool, error) {
	return r.db.Q.ResendWebhookEventExists(ctx, eventID)
}

func (r *Repository) TryRecordResendWebhookEvent(ctx context.Context, eventID, eventType string) (bool, error) {
	n, err := r.db.Q.TryInsertResendWebhookEvent(ctx, postgres.TryInsertResendWebhookEventParams{
		EventID:   eventID,
		EventType: eventType,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) SearchEmailThreads(ctx context.Context, profileID, q string, limit, offset int32) ([]EmailThread, int, error) {
	if _, err := database.ParseUUID(profileID); err != nil {
		return nil, 0, err
	}
	// The inbox folder: archived and deleted threads stay out of it.
	return r.ListEmailThreads(ctx, profileID, MailThreadFilter{Q: q, Folder: "inbox"}, limit, offset)
}

func (r *Repository) SearchEmailMessages(ctx context.Context, profileID, q, label string, limit, offset int32) ([]EmailMessage, error) {
	return r.SearchEmailMessagesInFolder(ctx, profileID, q, label, "", limit, offset)
}

// SearchEmailMessagesInFolder searches one folder: "inbox", "archived", or ""
// for both. Messages on deleted threads are hidden, as the thread is.
func (r *Repository) SearchEmailMessagesInFolder(ctx context.Context, profileID, q, label, folder string, limit, offset int32) ([]EmailMessage, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select m.id, m.thread_id::text, m.direction, m.provider_id, m.from_address, m.to_addresses,
  m.subject, m.body_text, m.body_html, m.label, m.read_at, m.received_at, m.sender_verified
from linear_job.jobtrace_email_messages m
join linear_job.jobtrace_email_threads t on t.id = m.thread_id and t.profile_id = m.profile_id and t.deleted_at is null
where m.profile_id = $1
  and ($2 = '' or m.subject ilike '%' || $2 || '%' or m.body_text ilike '%' || $2 || '%'
    or m.from_address ilike '%' || $2 || '%')
  and ($3 = '' or m.label = $3)
  and ($6 = '' or (t.archived_at is not null) = ($6 = 'archived'))
order by m.received_at desc, m.id desc
limit $4 offset $5`, pid, likeEscaper.Replace(strings.TrimSpace(q)), strings.TrimSpace(label), limit, offset, folder)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]EmailMessage, 0)
	for rows.Next() {
		var m EmailMessage
		if err := rows.Scan(&m.ID, &m.ThreadID, &m.Direction, &m.ProviderID, &m.FromAddress, &m.ToAddresses,
			&m.Subject, &m.BodyText, &m.BodyHTML, &m.Label, &m.ReadAt, &m.ReceivedAt, &m.SenderVerified); err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

func (r *Repository) SetEmailMessageLabel(ctx context.Context, id int64, profileID, label string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.SetJobtraceEmailMessageLabel(ctx, postgres.SetJobtraceEmailMessageLabelParams{
		Label:     strings.TrimSpace(label),
		ID:        id,
		ProfileID: pid,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) MarkEmailThreadRead(ctx context.Context, threadID, profileID string) (int, error) {
	tid, err := database.ParseUUID(threadID)
	if err != nil {
		return 0, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.MarkJobtraceEmailThreadRead(ctx, postgres.MarkJobtraceEmailThreadReadParams{
		ThreadID:  tid,
		ProfileID: pid,
	})
	if err != nil {
		return 0, err
	}
	return int(n), nil
}

func (r *Repository) MarkAllEmailMessagesRead(ctx context.Context, profileID string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.MarkAllJobtraceEmailMessagesRead(ctx, pid)
	if err != nil {
		return 0, err
	}
	return int(n), nil
}

// CountEmailUnread is the unread badge: unread inbound messages on threads in
// the inbox. Mail in Archived, in Trash, or on a snoozed thread is out of view,
// so it does not count.
func (r *Repository) CountEmailUnread(ctx context.Context, profileID string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, `
select count(*)::int
from linear_job.jobtrace_email_messages m
join linear_job.jobtrace_email_threads t on t.id = m.thread_id and t.profile_id = m.profile_id
where m.profile_id = $1 and m.read_at is null and m.direction = 'inbound' and `+threadInInbox, pid).Scan(&n)
	return n, err
}
