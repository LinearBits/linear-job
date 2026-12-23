package jobs

import (
	"context"
	"errors"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
)

func (r *Repository) GetTelegramLink(ctx context.Context, profileID string) (*TelegramLink, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	var link TelegramLink
	var chatID *int64
	err = r.db.Pool().QueryRow(ctx, `
select chat_id, daily_summary, summary_hour from linear_job.jobtrace_telegram_links where profile_id = $1`, pid).
		Scan(&chatID, &link.DailySummary, &link.SummaryHour)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if chatID != nil {
		link.Linked, link.chatID = true, *chatID
	}
	return &link, nil
}

func (r *Repository) SetTelegramLinkCode(ctx context.Context, profileID, codeHash string, expires time.Time) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_telegram_links (profile_id, link_code_hash, code_expires_at)
values ($1, $2, $3)
on conflict (profile_id) do update
   set link_code_hash = excluded.link_code_hash, code_expires_at = excluded.code_expires_at, updated_at = now()`,
		pid, codeHash, expires)
	return err
}

// LinkTelegramChat redeems a link code. A chat belongs to one candidate, so
// linking it here unlinks it anywhere else.
func (r *Repository) LinkTelegramChat(ctx context.Context, codeHash string, chatID int64) (string, bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return "", false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if r.profileLookup == nil {
		return "", false, errors.New("profile lookup is required")
	}
	var profileID string
	err = tx.QueryRow(ctx, `select l.profile_id::text from linear_job.jobtrace_telegram_links l
 where l.link_code_hash = $1 and l.code_expires_at > now() for update of l`, codeHash).Scan(&profileID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
	if err != nil {
		return "", false, err
	}
	if profile == nil || profile.AccountStatus == "suspended" || profile.IsAnonymous {
		return "", false, nil
	}
	if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_telegram_links set chat_id = null, linked_at = null, updated_at = now()
 where chat_id = $1 and profile_id <> $2::uuid`, chatID, profileID); err != nil {
		return "", false, err
	}
	if _, err := tx.Exec(ctx, `
update linear_job.jobtrace_telegram_links
   set chat_id = $2, linked_at = now(), link_code_hash = null, code_expires_at = null, updated_at = now()
 where profile_id = $1::uuid`, profileID, chatID); err != nil {
		return "", false, err
	}
	return profileID, true, tx.Commit(ctx)
}

func (r *Repository) ProfileForTelegramChat(ctx context.Context, chatID int64) (string, bool, error) {
	var profileID string
	err := r.db.Pool().QueryRow(ctx, `
select profile_id::text from linear_job.jobtrace_telegram_links where chat_id = $1`, chatID).Scan(&profileID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	return profileID, err == nil, err
}

func (r *Repository) UpdateTelegramSettings(ctx context.Context, profileID string, daily *bool, hour *int) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into linear_job.jobtrace_telegram_links (profile_id, daily_summary, summary_hour)
values ($1, coalesce($2, true), coalesce($3::smallint, 8))
on conflict (profile_id) do update
   set daily_summary = coalesce($2, jobtrace_telegram_links.daily_summary),
       summary_hour = coalesce($3::smallint, jobtrace_telegram_links.summary_hour),
       updated_at = now()`, pid, daily, hour)
	return err
}

func (r *Repository) DeleteTelegramLink(ctx context.Context, profileID string) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_telegram_links where profile_id = $1`, pid)
	return err
}

func (r *Repository) UnlinkTelegramChat(ctx context.Context, chatID int64) error {
	_, err := r.db.Pool().Exec(ctx, `delete from linear_job.jobtrace_telegram_links where chat_id = $1`, chatID)
	return err
}

func (r *Repository) ClaimTelegramSummaries(ctx context.Context, hour int, today time.Time) ([]telegramDue, error) {
	rows, err := r.db.Pool().Query(ctx, `
update linear_job.jobtrace_telegram_links l set last_summary_on = $2::date
 where l.profile_id in (
   select profile_id from linear_job.jobtrace_telegram_links
    where chat_id is not null and daily_summary and summary_hour = $1
      and (last_summary_on is null or last_summary_on < $2::date)
    limit 500 for update skip locked)
returning l.profile_id::text, l.chat_id`, hour, today.Format(time.DateOnly))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []telegramDue{}
	for rows.Next() {
		var d telegramDue
		if err := rows.Scan(&d.ProfileID, &d.ChatID); err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, rows.Err()
}

func (r *Repository) ReleaseTelegramSummary(ctx context.Context, due telegramDue, today time.Time) error {
	pid, err := database.ParseUUID(due.ProfileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `update linear_job.jobtrace_telegram_links set last_summary_on = null
		where profile_id = $1 and chat_id = $2 and last_summary_on = $3::date`, pid, due.ChatID, today.Format(time.DateOnly))
	return err
}
