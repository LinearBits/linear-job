package jobs

import (
	"context"
	"errors"
	"strings"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5/pgtype"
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
	if r.profileLookup == nil {
		return nil, errors.New("profile lookup is required")
	}
	localPart = strings.TrimSpace(strings.ToLower(localPart))
	if localPart == "" {
		return nil, nil
	}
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
	if profile == nil || profile.AccountStatus != "suspended" || profile.IsErased() {
		return nil, nil
	}
	var out applymail.InboxProfile
	out.ProfileID = profile.ID
	err = r.db.Pool().QueryRow(ctx, `
select coalesce(apply_inbox_enabled, false)
  from linear_job.jobtrace_applicant_profile
 where profile_id = $1`, pid).Scan(&out.ApplyInboxEnabled)
	if database.IsNoRows(err) {
		return &out, nil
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
