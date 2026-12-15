package jobs

import (
	"context"
	"strings"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// MarkEmailMessageSenderVerified records that the receiving server
// authenticated an inbound message's sender (applymail.SenderVerified).
func (r *Repository) MarkEmailMessageSenderVerified(ctx context.Context, id int64, profileID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
update linear_job.jobtrace_email_messages
   set sender_verified = true
 where id = $1 and profile_id = $2 and direction = 'inbound' and not sender_verified`, id, pid)
	return err
}

// HeldInboxProfile resolves an apply alias whose owner is suspended but not
// erased: mail to it is held (stored, not delivered) so a suspension that is
// lifted loses nothing. Nil for any other alias.
func (r *Repository) HeldInboxProfile(ctx context.Context, localPart string) (*applymail.InboxProfile, error) {
	localPart = strings.TrimSpace(strings.ToLower(localPart))
	if localPart == "" {
		return nil, nil
	}
	var out applymail.InboxProfile
	err := r.db.Pool().QueryRow(ctx, `
select pr.id::text, coalesce(ap.apply_inbox_enabled, false)
  from public.profiles pr
  left join linear_job.jobtrace_applicant_profile ap on ap.profile_id = pr.id
 where pr.id = coalesce(
         (select p.profile_id from linear_job.jobtrace_applicant_profile p
           where p.apply_inbox_local_part = $1 and p.apply_inbox_local_part <> ''),
         (select a.profile_id from linear_job.jobtrace_apply_inbox_aliases a where a.local_part = $1))
   and pr.account_status = 'suspended'
   and not (pr.is_anonymous and pr.email is null and pr.display_name = 'Deleted user')`, localPart).Scan(&out.ProfileID, &out.ApplyInboxEnabled)
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &out, nil
}

// ThreadsSenderVerified reports, per thread id, whether every inbound message
// on it came from an authenticated sender. Threads without inbound mail are
// absent.
func (r *Repository) ThreadsSenderVerified(ctx context.Context, profileID string, threadIDs []string) (map[string]bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(threadIDs))
	for _, id := range threadIDs {
		if _, err := database.ParseUUID(id); err == nil {
			ids = append(ids, id)
		}
	}
	out := make(map[string]bool, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select m.thread_id::text, bool_and(m.sender_verified)
  from linear_job.jobtrace_email_messages m
 where m.profile_id = $1 and m.thread_id = any($2::uuid[]) and m.direction = 'inbound'
 group by m.thread_id`, pid, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var verified bool
		if err := rows.Scan(&id, &verified); err != nil {
			return nil, err
		}
		out[id] = verified
	}
	return out, rows.Err()
}
