package jobs

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"
)

var errAdminOutboxSuppressed = errors.New("outbox recipient suppressed after bounce or complaint")

var outboxDeadLetterQueries = map[string]struct{ from, columns string }{
	outboxNotification: {
		from: `from linear_job.notification_email_outbox where (dead_lettered_at is not null or suppressed_at is not null)
  and ($3::text = '' or ($3::text = 'suppressed' and suppressed_at is not null) or ($3::text = 'dead_lettered' and suppressed_at is null and dead_lettered_at is not null))`,
		columns: `id::text, profile_id::text, to_address, subject, event,
  case when suppressed_at is not null then 'suppressed' else 'dead_lettered' end, attempts, last_error,
  next_attempt_at, created_at`,
	},
	outboxForward: {
		from: fmt.Sprintf(`from linear_job.jobtrace_email_forward_outbox where delivered_at is null and attempts >= %d
  and ($3::text = '' or $3::text = 'retrying')`, forwardStuckAttempts),
		columns: `message_id::text, profile_id::text, to_address, '', '', 'retrying', attempts, last_error,
  next_attempt_at, created_at`,
	},
	outboxEmailApply: {
		from: `from linear_job.jobtrace_email_apply_operations where state = 'needs_review' and completed_at is null
  and ($3::text = '' or $3::text = state)`,
		columns: `id::text, profile_id::text, to_address, subject, '', state, attempts, last_error,
  next_attempt_at, created_at`,
	},
}

// ListOutboxDeadLetters pages one kind's dead letters and suppressed items, oldest first.
func (r *Repository) ListOutboxDeadLetters(ctx context.Context, kind string, limit, offset int) ([]OutboxItem, int, error) {
	return r.ListOutboxDeadLettersByState(ctx, kind, "", limit, offset)
}

// ListOutboxDeadLettersByState pages dead-lettered/suppressed/stuck outbox rows filtered optionally by state.
func (r *Repository) ListOutboxDeadLettersByState(ctx context.Context, kind, state string, limit, offset int) ([]OutboxItem, int, error) {
	query, ok := outboxDeadLetterQueries[kind]
	if !ok {
		return nil, 0, fmt.Errorf("unknown outbox kind %q", kind)
	}
	cleanState := strings.TrimSpace(state)
	var total int
	countSQL := strings.ReplaceAll(`select count(*)::int `+query.from, "$3::text", "$1::text")
	if err := r.db.Pool().QueryRow(ctx, countSQL, cleanState).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `select `+query.columns+` `+query.from+` order by created_at limit $1 offset $2`, limit, offset, cleanState)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []OutboxItem{}
	for rows.Next() {
		item := OutboxItem{Kind: kind}
		var next *time.Time
		if err := rows.Scan(&item.ID, &item.ProfileID, &item.ToAddress, &item.Subject, &item.Event, &item.State,
			&item.Attempts, &item.LastError, &next, &item.CreatedAt); err != nil {
			return nil, 0, err
		}
		item.NextAttemptAt = next
		out = append(out, item)
	}
	return out, total, rows.Err()
}

// RetryOutboxItem re-queues one undelivered notification or forward for an
// immediate attempt with a fresh attempt budget, refusing suppressed notifications.
func (r *Repository) RetryOutboxItem(ctx context.Context, kind, id string) error {
	n, err := strconv.ParseInt(strings.TrimSpace(id), 10, 64)
	if err != nil || n <= 0 {
		return errAdminNotFound
	}
	var query string
	switch kind {
	case outboxNotification:
		query = `
update linear_job.notification_email_outbox
set dead_lettered_at = null, attempts = 0, next_attempt_at = now(), lease_token = '', lease_expires_at = null,
    last_error = '', updated_at = now()
where id = $1 and delivered_at is null and suppressed_at is null`
	case outboxForward:
		query = `
update linear_job.jobtrace_email_forward_outbox
set attempts = 0, next_attempt_at = now(), lease_token = '', lease_expires_at = null, last_error = '', updated_at = now()
where message_id = $1 and delivered_at is null`
	default:
		return fmt.Errorf("unknown outbox kind %q", kind)
	}
	tag, err := r.db.Pool().Exec(ctx, query, n)
	if err != nil {
		return err
	}
	if tag.RowsAffected() > 0 {
		return nil
	}
	if kind == outboxNotification {
		var suppressed bool
		if err := r.db.Pool().QueryRow(ctx, `
select exists(select 1 from linear_job.notification_email_outbox where id = $1 and delivered_at is null and suppressed_at is not null)`, n).Scan(&suppressed); err != nil {
			return err
		}
		if suppressed {
			return errAdminOutboxSuppressed
		}
	}
	return errAdminNotFound
}

// ListExtensionTokensForAdminFiltered pages extension connections with optional profileId or email/name/prefix search.
func (r *Repository) ListExtensionTokensForAdminFiltered(ctx context.Context, profileID, search string, activeOnly bool, limit, offset int) ([]AdminExtensionToken, int, error) {
	q := strings.TrimSpace(search)
	var matchedProfileIDs []string
	if q != "" && r.profileLookup != nil {
		var err error
		matchedProfileIDs, err = r.profileLookup.ListProfileIDsMatchingEmail(ctx, q, 500)
		if err != nil {
			return nil, 0, err
		}
	}
	const filter = `
from linear_job.jobtrace_extension_tokens t
where ($1 = '' or t.profile_id = nullif($1, '')::uuid)
  and (not $2 or (t.revoked_at is null and t.expires_at > now()))
  and ($3 = '' or t.profile_id = any($4::uuid[]) or strpos(lower(t.name), lower($3)) > 0 or strpos(lower(t.token_prefix), lower($3)) > 0 or strpos(lower(t.profile_id::text), lower($3)) > 0)`
	var total int
	if err := r.db.Pool().QueryRow(ctx, `select count(*)::int`+filter, profileID, activeOnly, q, matchedProfileIDs).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select t.id::text, t.profile_id::text, t.name, t.token_prefix, t.last_used_at, t.expires_at,
  t.revoked_at, t.created_at`+filter+`
order by t.created_at desc
limit $5 offset $6`, profileID, activeOnly, q, matchedProfileIDs, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	out := []AdminExtensionToken{}
	for rows.Next() {
		var token AdminExtensionToken
		if err := rows.Scan(&token.ID, &token.ProfileID, &token.Name, &token.TokenPrefix,
			&token.LastUsedAt, &token.ExpiresAt, &token.RevokedAt, &token.CreatedAt); err != nil {
			return nil, 0, err
		}
		out = append(out, token)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	if len(out) > 0 && r.profileLookup != nil {
		ids := make([]string, len(out))
		for i, t := range out {
			ids[i] = t.ProfileID
		}
		profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, ids)
		if err != nil {
			return nil, 0, err
		}
		for i := range out {
			out[i].Email = profiles[out[i].ProfileID].Email
		}
	}
	return out, total, nil
}
