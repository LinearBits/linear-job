// Package privacy declares the member data Linear Jobs keeps: what account
// erasure, the portability export, retention and a forced logout do to each
// jobs table. It registers the plan with the host's shared/jobcontract
// from init(), so the plan is in force whenever Jobs is compiled in, whether or
// not the runtime is mounted.
package privacy

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
)

func init() {
	jobcontract.RegisterPrivacyPlan(Plan())
}

// Plan returns the whole Jobs privacy plan. Erasure rules run in order: the
// candidate's own data first, then the employer side, so the clipped-jobs
// delete finds nothing of theirs still pointing at a job.
func Plan() jobcontract.PrivacyPlan {
	return jobcontract.PrivacyPlan{
		ErasureRules:                     slices.Concat(seekerErasureRules, employerErasureRules),
		ExportQueries:                    slices.Clone(exportQueries),
		ExportExempt:                     exportExempt,
		Retention:                        retention,
		Legacy:                           legacyArchive,
		RevokeConnectedApps:              revokeConnectedApps,
		EraseUnclaimedInvitationsByEmail: eraseUnclaimedInvitationsByEmail,
	}
}

func eraseUnclaimedInvitationsByEmail(ctx context.Context, tx pgx.Tx, email string) error {
	normalized := strings.ToLower(strings.TrimSpace(email))
	if normalized == "" {
		return nil
	}
	var hasTable bool
	if err := tx.QueryRow(ctx, `select to_regclass('jobs.employer_memberships') is not null`).Scan(&hasTable); err != nil {
		return err
	}
	if !hasTable {
		return nil
	}
	_, err := tx.Exec(ctx, `
delete from jobs.employer_memberships
 where profile_id is null
   and lower(invite_email) = $1`, normalized)
	return err
}

var retention = []jobcontract.RetentionRule{
	{
		// Cached résumé AI output is a cost saver, not a record: a row is never
		// served past expires_at, which migration 401 and the résumé cache
		// writer stamp at created_at + 14 days.
		Name:   "resume_ai_cache",
		Table:  "jobs.resume_ai_cache",
		Where:  "created_at < $1",
		Window: 14 * 24 * time.Hour,
	},
	{Name: "jobs_notification_email_outbox", Table: "jobs.notification_email_outbox",
		Where: "coalesce(delivered_at, dead_lettered_at, suppressed_at) < $1", Window: 90 * 24 * time.Hour},
	{Name: "email_forward_outbox", Table: "jobs.jobtrace_email_forward_outbox",
		Where: "delivered_at < $1 or (delivered_at is null and attempts >= 12 and updated_at < $1)", Window: 90 * 24 * time.Hour},
	{Name: "resend_webhook_events", Table: "jobs.resend_webhook_events",
		Where: "processed_at < $1", Window: 30 * 24 * time.Hour},
	{Name: "inbound_webhook_deliveries", Table: "jobs.inbound_webhook_deliveries",
		Where: "received_at < $1", Window: 30 * 24 * time.Hour},
	{Name: "extension_tokens", Table: "jobs.jobtrace_extension_tokens",
		Where: "least(expires_at, revoked_at) < $1", Window: 30 * 24 * time.Hour},
	{Name: "read_notifications", Table: "jobs.jobtrace_notifications",
		Where: "read_at < $1", Window: 180 * 24 * time.Hour},
}

// revokeConnectedApps withdraws every connected-app, browser-extension, and
// Telegram link grant the profile holds: unexchanged OAuth authorization codes
// and Telegram links are deleted, and live OAuth and extension tokens are
// revoked. Any table absent in a partial schema is skipped safely.
func revokeConnectedApps(ctx context.Context, tx pgx.Tx, profileID string) (int64, error) {
	var hasOAuth, hasExtensionTokens, hasTelegramLinks, hasSavedSearches bool
	if err := tx.QueryRow(ctx, `
select to_regclass('jobs.jobtrace_oauth_tokens') is not null
   and to_regclass('jobs.jobtrace_oauth_codes') is not null,
       to_regclass('jobs.jobtrace_extension_tokens') is not null,
       to_regclass('jobs.jobtrace_telegram_links') is not null,
       to_regclass('jobs.jobtrace_saved_searches') is not null`).Scan(
		&hasOAuth, &hasExtensionTokens, &hasTelegramLinks, &hasSavedSearches,
	); err != nil {
		return 0, err
	}
	var total int64
	if hasOAuth {
		if _, err := tx.Exec(ctx, `
delete from jobs.jobtrace_oauth_codes where profile_id = $1::uuid`, profileID); err != nil {
			return 0, err
		}
		tag, err := tx.Exec(ctx, `
update jobs.jobtrace_oauth_tokens set revoked_at = now()
where profile_id = $1::uuid and revoked_at is null`, profileID)
		if err != nil {
			return 0, err
		}
		total += tag.RowsAffected()
	}
	if hasExtensionTokens {
		tag, err := tx.Exec(ctx, `
update jobs.jobtrace_extension_tokens set revoked_at = now()
where profile_id = $1::uuid and revoked_at is null`, profileID)
		if err != nil {
			return 0, err
		}
		total += tag.RowsAffected()
	}
	if hasTelegramLinks {
		tag, err := tx.Exec(ctx, `
delete from jobs.jobtrace_telegram_links where profile_id = $1::uuid`, profileID)
		if err != nil {
			return 0, err
		}
		total += tag.RowsAffected()
	}
	if hasSavedSearches {
		tag, err := tx.Exec(ctx, `
update jobs.jobtrace_saved_searches
   set feed_token = '', webhook_url = '', updated_at = now()
 where profile_id = $1::uuid
   and (feed_token <> '' or webhook_url <> '')`, profileID)
		if err != nil {
			return 0, err
		}
		total += tag.RowsAffected()
	}
	return total, nil
}
