package employer

import (
	"context"
	"strings"
	"time"
)

// ERPSyncFailure records a single posting or submission that failed to mirror
// into the ERP so one broken row never freezes the organization's watermark.
type ERPSyncFailure struct {
	EntityType    string    `json:"entityType"`
	EntityID      string    `json:"entityId"`
	Attempts      int       `json:"attempts"`
	LastError     string    `json:"lastError"`
	FirstFailedAt time.Time `json:"firstFailedAt"`
	LastFailedAt  time.Time `json:"lastFailedAt"`
	NextRetryAt   time.Time `json:"nextRetryAt"`
}

func erpRetryDelay(attempts int) time.Duration {
	switch {
	case attempts <= 1:
		return 5 * time.Minute
	case attempts == 2:
		return 15 * time.Minute
	case attempts == 3:
		return time.Hour
	case attempts == 4:
		return 6 * time.Hour
	default:
		return 24 * time.Hour
	}
}

func truncateSyncError(err error) string {
	if err == nil {
		return ""
	}
	msg := strings.Join(strings.Fields(strings.TrimSpace(err.Error())), " ")
	if runes := []rune(msg); len(runes) > 300 {
		return string(runes[:297]) + "..."
	}
	return msg
}

func (r *Repository) recordERPSyncFailure(ctx context.Context, organizationID, entityType, entityID string, syncErr error) error {
	msg := truncateSyncError(syncErr)
	_, err := r.db.Pool().Exec(ctx, `
insert into jobs.employer_erp_sync_failures
  (organization_id, entity_type, entity_id, attempts, last_error, first_failed_at, last_failed_at, next_retry_at, resolved_at)
values ($1::uuid, $2, $3::uuid, 1, $4, now(), now(), now() + interval '5 minutes', null)
on conflict (organization_id, entity_type, entity_id) do update set
  attempts = case when jobs.employer_erp_sync_failures.resolved_at is not null then 1 else jobs.employer_erp_sync_failures.attempts + 1 end,
  last_error = excluded.last_error,
  first_failed_at = case when jobs.employer_erp_sync_failures.resolved_at is not null then now() else jobs.employer_erp_sync_failures.first_failed_at end,
  last_failed_at = now(),
  next_retry_at = now() + case
    when jobs.employer_erp_sync_failures.resolved_at is not null then interval '5 minutes'
    when jobs.employer_erp_sync_failures.attempts + 1 = 2 then interval '15 minutes'
    when jobs.employer_erp_sync_failures.attempts + 1 = 3 then interval '1 hour'
    when jobs.employer_erp_sync_failures.attempts + 1 = 4 then interval '6 hours'
    else interval '24 hours'
  end,
  resolved_at = null`,
		organizationID, entityType, entityID, msg)
	return err
}

func (r *Repository) resolveERPSyncFailure(ctx context.Context, organizationID, entityType, entityID string) error {
	_, err := r.db.Pool().Exec(ctx, `
update jobs.employer_erp_sync_failures
set resolved_at = now(), next_retry_at = now()
where organization_id = $1::uuid and entity_type = $2 and entity_id = $3::uuid and resolved_at is null`,
		organizationID, entityType, entityID)
	return err
}

// CountERPSyncFailures returns the exact count of unresolved ERP sync
// dead-letter entries for org.
func (r *Repository) CountERPSyncFailures(ctx context.Context, organizationID string) (int, error) {
	var count int
	err := r.db.Pool().QueryRow(ctx, `
select count(*)::int
from jobs.employer_erp_sync_failures
where organization_id = $1::uuid and resolved_at is null`, organizationID).Scan(&count)
	return count, err
}

// ListERPSyncFailures returns unresolved ERP sync dead-letter entries for org.
func (r *Repository) ListERPSyncFailures(ctx context.Context, organizationID string, limit int) ([]ERPSyncFailure, error) {
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	rows, err := r.db.Pool().Query(ctx, `
select entity_type, entity_id::text, attempts, last_error, first_failed_at, last_failed_at, next_retry_at
from jobs.employer_erp_sync_failures
where organization_id = $1::uuid and resolved_at is null
order by last_failed_at desc
limit $2`, organizationID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ERPSyncFailure{}
	for rows.Next() {
		var f ERPSyncFailure
		if err := rows.Scan(&f.EntityType, &f.EntityID, &f.Attempts, &f.LastError, &f.FirstFailedAt, &f.LastFailedAt, &f.NextRetryAt); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (r *Repository) dueERPSyncFailures(ctx context.Context, organizationID string, limit int) ([]ERPSyncFailure, error) {
	rows, err := r.db.Pool().Query(ctx, `
select entity_type, entity_id::text, attempts, last_error, first_failed_at, last_failed_at, next_retry_at
from jobs.employer_erp_sync_failures
where organization_id = $1::uuid and resolved_at is null and next_retry_at <= now()
order by next_retry_at asc
limit $2`, organizationID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ERPSyncFailure{}
	for rows.Next() {
		var f ERPSyncFailure
		if err := rows.Scan(&f.EntityType, &f.EntityID, &f.Attempts, &f.LastError, &f.FirstFailedAt, &f.LastFailedAt, &f.NextRetryAt); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

func (r *Repository) resetERPSyncFailures(ctx context.Context, organizationID string) (int64, error) {
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.employer_erp_sync_failures
set next_retry_at = now()
where organization_id = $1::uuid and resolved_at is null`, organizationID)
	return tag.RowsAffected(), err
}
