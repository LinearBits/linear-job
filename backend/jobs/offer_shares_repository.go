package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// CreateOfferShare inserts a new read-only offer snapshot share link.
func (r *Repository) CreateOfferShare(ctx context.Context, ownerID, slug, title string, snapshot json.RawMessage, expiresAt time.Time) (OfferShare, error) {
	pid, err := database.ParseUUID(ownerID)
	if err != nil {
		return OfferShare{}, err
	}
	var out OfferShare
	err = r.db.Pool().QueryRow(ctx, `
insert into jobs.offer_share_links (owner_profile_id, slug, title, snapshot, expires_at)
values ($1, $2, $3, $4::jsonb, $5)
returning id::text, slug, title, snapshot, view_count, expires_at, revoked_at, created_at`,
		pid, slug, title, []byte(snapshot), expiresAt,
	).Scan(&out.ID, &out.Slug, &out.Title, &out.Snapshot, &out.ViewCount, &out.ExpiresAt, &out.RevokedAt, &out.CreatedAt)
	return out, err
}

// ListOfferShares lists the signed-in owner's offer share links, newest first.
func (r *Repository) ListOfferShares(ctx context.Context, ownerID string, limit int) ([]OfferShare, error) {
	pid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, slug, title, snapshot, view_count, expires_at, revoked_at, created_at
from jobs.offer_share_links
where owner_profile_id = $1
order by created_at desc
limit $2`, pid, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []OfferShare{}
	for rows.Next() {
		var row OfferShare
		if err := rows.Scan(&row.ID, &row.Slug, &row.Title, &row.Snapshot, &row.ViewCount, &row.ExpiresAt, &row.RevokedAt, &row.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

// RevokeOfferShare revokes one offer share link owned by ownerID.
func (r *Repository) RevokeOfferShare(ctx context.Context, ownerID, id string) (bool, error) {
	pid, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	sid, err := database.ParseUUID(id)
	if err != nil {
		return false, nil //nolint:nilerr // invalid UUID cannot match an existing share link
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.offer_share_links
set revoked_at = now(), updated_at = now()
where id = $1 and owner_profile_id = $2 and revoked_at is null`, sid, pid)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

// CountActiveOfferShares returns how many unrevoked, unexpired share links ownerID holds.
func (r *Repository) CountActiveOfferShares(ctx context.Context, ownerID string) (int, error) {
	pid, err := database.ParseUUID(ownerID)
	if err != nil {
		return 0, err
	}
	var count int
	err = r.db.Pool().QueryRow(ctx, `
select count(*)::int
from jobs.offer_share_links
where owner_profile_id = $1 and revoked_at is null and expires_at > now()`, pid).
		Scan(&count)
	return count, err
}

// GetPublicOfferShare resolves an active, unexpired share link without mutating its view count.
func (r *Repository) GetPublicOfferShare(ctx context.Context, slug string) (*PublicOfferShare, error) {
	var out PublicOfferShare
	err := r.db.Pool().QueryRow(ctx, `
select owner_profile_id::text, title, snapshot, expires_at, created_at
from jobs.offer_share_links
where slug = $1 and revoked_at is null and expires_at > now()`, slug).
		Scan(&out.OwnerID, &out.Title, &out.Snapshot, &out.ExpiresAt, &out.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &out, nil
}

// CountOfferShareView increments view_count for an active, unexpired offer share link.
func (r *Repository) CountOfferShareView(ctx context.Context, slug string) error {
	_, err := r.db.Pool().Exec(ctx, `
update jobs.offer_share_links
set view_count = view_count + 1, updated_at = now()
where slug = $1 and revoked_at is null and expires_at > now()`, slug)
	return err
}
