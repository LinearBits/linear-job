package jobs

import (
	"context"
	"errors"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

var (
	errExtensionTokenGone    = errors.New("extension connection is no longer active")
	errExtensionTokenRotated = errors.New("extension connection was already renewed")
)

const extensionDeviceColumns = `id::text, name, token_prefix, scopes, last_used_at, expires_at, created_at, client_version, client_build`

type extensionRowScanner interface {
	Scan(dest ...any) error
}

func scanExtensionDevice(row extensionRowScanner) (ExtensionDevice, error) {
	var device ExtensionDevice
	err := row.Scan(&device.ID, &device.Name, &device.TokenPrefix, &device.Scopes, &device.LastUsedAt,
		&device.ExpiresAt, &device.CreatedAt, &device.ClientVersion, &device.ClientBuild)
	return device, err
}

type extensionDeviceInput struct {
	name        string
	tokenHash   string
	tokenPrefix string
	scopes      []string
	expiresAt   time.Time
	client      extensionClient
}

// lockExtensionConnections serializes connection changes for one profile, so
// the live-connection cap holds when two browsers pair at once.
func lockExtensionConnections(ctx context.Context, tx pgx.Tx, pid pgtype.UUID) error {
	_, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('linear_job.jobtrace_extension_tokens:' || $1::text, 0))`, pid)
	return err
}

func insertExtensionDeviceRow(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, in extensionDeviceInput) (ExtensionDevice, error) {
	if len(in.scopes) == 0 {
		return ExtensionDevice{}, errors.New("extension token scopes are required")
	}
	return scanExtensionDevice(tx.QueryRow(ctx, `
		insert into linear_job.jobtrace_extension_tokens
			(profile_id, name, token_hash, token_prefix, scopes, expires_at, client_version, client_build)
		values ($1, $2, $3, $4, $5, $6, $7, $8)
		returning `+extensionDeviceColumns,
		pid, in.name, in.tokenHash, in.tokenPrefix, in.scopes, in.expiresAt, in.client.Version, in.client.Build))
}

// insertExtensionDevice adds a connection and revokes the least recently used
// live ones past maxLiveExtensionTokens, with their rotation predecessors.
func insertExtensionDevice(ctx context.Context, tx pgx.Tx, pid pgtype.UUID, in extensionDeviceInput) (ExtensionDevice, error) {
	if err := lockExtensionConnections(ctx, tx, pid); err != nil {
		return ExtensionDevice{}, err
	}
	device, err := insertExtensionDeviceRow(ctx, tx, pid, in)
	if err != nil {
		return ExtensionDevice{}, err
	}
	_, err = tx.Exec(ctx, `
		with evicted as (
			select id from linear_job.jobtrace_extension_tokens
			where profile_id = $1 and revoked_at is null and rotated_at is null and expires_at > now()
			order by (id = $3::uuid) desc, coalesce(last_used_at, created_at) desc, created_at desc
			offset $2
		)
		update linear_job.jobtrace_extension_tokens
		set revoked_at = now()
		where profile_id = $1 and revoked_at is null
		  and (id in (select id from evicted) or replaced_by in (select id from evicted))
	`, pid, maxLiveExtensionTokens, device.ID)
	return device, err
}

// InspectExtensionToken resolves a token whatever its state, and for a live
// one records its use (at most every five minutes, as for OAuth tokens) and
// the client version and build it reported. A suspended account's token reads
// as revoked: suspension does not revoke extension tokens.
func (r *Repository) InspectExtensionToken(ctx context.Context, tokenHash string, client extensionClient) (extensionConnection, extensionTokenState, error) {
	if r.profileLookup == nil {
		return extensionConnection{}, 0, errors.New("profile lookup is required")
	}
	var conn extensionConnection
	var revoked, expired, shouldTouch bool
	err := r.db.Pool().QueryRow(ctx, `
		select id::text, profile_id::text, name, scopes, created_at, expires_at,
			revoked_at is not null as revoked,
			expires_at <= now() as expired,
			rotated_at is not null as rotated,
			(last_used_at is null or last_used_at < now() - interval '5 minutes'
				or ($2 <> '' and client_version <> $2) or ($3 <> '' and client_build <> $3))
		from linear_job.jobtrace_extension_tokens
		where token_hash = $1
	`, tokenHash, client.Version, client.Build).Scan(&conn.ID, &conn.ProfileID, &conn.Name, &conn.Scopes,
		&conn.CreatedAt, &conn.ExpiresAt, &revoked, &expired, &conn.Rotated, &shouldTouch)
	if errors.Is(err, pgx.ErrNoRows) {
		return extensionConnection{}, extensionTokenUnknown, nil
	}
	if err != nil {
		return extensionConnection{}, 0, err
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, conn.ProfileID)
	if err != nil {
		return extensionConnection{}, 0, err
	}
	if revoked || profile == nil || profile.AccountStatus == "suspended" {
		return extensionConnection{}, extensionTokenRevoked, nil
	}
	if expired {
		return extensionConnection{}, extensionTokenExpired, nil
	}
	if shouldTouch {
		_, _ = r.db.Pool().Exec(ctx, `
			update linear_job.jobtrace_extension_tokens
			set last_used_at = case when last_used_at is null or last_used_at < now() - interval '5 minutes' then now() else last_used_at end,
				client_version = case when $2 <> '' then $2 else client_version end,
				client_build = case when $3 <> '' then $3 else client_build end
			where id = $1::uuid
			  and (last_used_at is null or last_used_at < now() - interval '5 minutes'
				or ($2 <> '' and client_version <> $2) or ($3 <> '' and client_build <> $3))`,
			conn.ID, client.Version, client.Build,
		)
	}
	return conn, extensionTokenActive, nil
}

// RotateExtensionToken replaces a live token with a new secret under the same
// name and scopes. The old token keeps working for grace, then expires.
// Rotating again within that grace, as when the first response was lost,
// revokes the replacement if it was never used and issues another; the grace
// still ends when the first rotation set it to. A replacement already in use
// is errExtensionTokenRotated.
func (r *Repository) RotateExtensionToken(ctx context.Context, profileID, tokenID, tokenHash, tokenPrefix string, expiresAt time.Time, grace time.Duration) (ExtensionDevice, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return ExtensionDevice{}, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ExtensionDevice{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if err := lockExtensionConnections(ctx, tx, pid); err != nil {
		return ExtensionDevice{}, err
	}
	in := extensionDeviceInput{tokenHash: tokenHash, tokenPrefix: tokenPrefix, expiresAt: expiresAt}
	var rotated bool
	var replacement pgtype.UUID
	err = tx.QueryRow(ctx, `
		select name, scopes, client_version, client_build, rotated_at is not null, replaced_by
		from linear_job.jobtrace_extension_tokens
		where id = $1::uuid and profile_id = $2 and revoked_at is null and expires_at > now()
		for update
	`, tokenID, pid).Scan(&in.name, &in.scopes, &in.client.Version, &in.client.Build, &rotated, &replacement)
	if errors.Is(err, pgx.ErrNoRows) {
		return ExtensionDevice{}, errExtensionTokenGone
	}
	if err != nil {
		return ExtensionDevice{}, err
	}
	if rotated {
		tag, err := tx.Exec(ctx, `
			update linear_job.jobtrace_extension_tokens
			set revoked_at = now()
			where id = $1 and profile_id = $2 and revoked_at is null and last_used_at is null
		`, replacement, pid)
		if err != nil {
			return ExtensionDevice{}, err
		}
		if tag.RowsAffected() == 0 {
			return ExtensionDevice{}, errExtensionTokenRotated
		}
	}
	device, err := insertExtensionDeviceRow(ctx, tx, pid, in)
	if err != nil {
		return ExtensionDevice{}, err
	}
	if _, err := tx.Exec(ctx, `
		update linear_job.jobtrace_extension_tokens
		set replaced_by = $3::uuid, rotated_at = coalesce(rotated_at, now()),
			expires_at = case when rotated_at is null then least(expires_at, now() + make_interval(secs => $4)) else expires_at end
		where id = $1::uuid and profile_id = $2
	`, tokenID, pid, device.ID, grace.Seconds()); err != nil {
		return ExtensionDevice{}, err
	}
	return device, tx.Commit(ctx)
}

// RevokeOtherExtensionDevices revokes every live connection but keepID (and
// keepID's own rotation predecessor). found is false when keepID is not one
// of the profile's live connections; nothing is revoked then.
func (r *Repository) RevokeOtherExtensionDevices(ctx context.Context, profileID, keepID string) (int, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, false, err
	}
	kid, err := database.ParseUUID(keepID)
	if err != nil {
		return 0, false, nil
	}
	var found bool
	var revoked int
	err = r.db.Pool().QueryRow(ctx, `
		with keep as (
			select id from linear_job.jobtrace_extension_tokens
			where id = $2 and profile_id = $1 and revoked_at is null and rotated_at is null and expires_at > now()
		), revoked as (
			update linear_job.jobtrace_extension_tokens t
			set revoked_at = now()
			where t.profile_id = $1 and t.revoked_at is null and t.expires_at > now()
			  and exists (select 1 from keep)
			  and t.id <> $2 and t.replaced_by is distinct from $2
			returning t.rotated_at
		)
		select exists (select 1 from keep), (select count(*) from revoked where rotated_at is null)::int
	`, pid, kid).Scan(&found, &revoked)
	return revoked, found, err
}

// CreateExtensionPairingCode stores a pairing code's hash with the name and
// scopes the token it is redeemed for will carry, and clears expired codes.
func (r *Repository) CreateExtensionPairingCode(ctx context.Context, profileID, codeHash, name string, scopes []string, expiresAt time.Time) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
		with cleared as (
			delete from linear_job.jobtrace_extension_pairing_codes
			where expires_at < now() - interval '1 hour' or (profile_id = $2 and expires_at <= now())
		)
		insert into linear_job.jobtrace_extension_pairing_codes (code_hash, profile_id, name, scopes, expires_at)
		values ($1, $2, $3, $4, $5)
	`, codeHash, pid, name, scopes, expiresAt)
	return err
}

// RedeemExtensionPairingCode spends a live, unused code and mints its token in
// one transaction. ok is false for an unknown, expired or used code, or one
// whose account can no longer sign in.
func (r *Repository) RedeemExtensionPairingCode(ctx context.Context, codeHash, name, tokenHash, tokenPrefix string, client extensionClient, expiresAt time.Time) (ExtensionDevice, string, bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ExtensionDevice{}, "", false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if r.profileLookup == nil {
		return ExtensionDevice{}, "", false, errors.New("profile lookup is required")
	}
	var pid pgtype.UUID
	in := extensionDeviceInput{tokenHash: tokenHash, tokenPrefix: tokenPrefix, expiresAt: expiresAt, client: client}
	var codeName string
	err = tx.QueryRow(ctx, `
		select profile_id, name, scopes
		from linear_job.jobtrace_extension_pairing_codes
		where code_hash = $1 and redeemed_at is null and expires_at > now()
		for update
	`, codeHash).Scan(&pid, &codeName, &in.scopes)
	if errors.Is(err, pgx.ErrNoRows) {
		return ExtensionDevice{}, "", false, nil
	}
	if err != nil {
		return ExtensionDevice{}, "", false, err
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, database.PgUUIDString(pid))
	if err != nil {
		return ExtensionDevice{}, "", false, err
	}
	if profile == nil || profile.IsAnonymous || profile.AccountStatus == "suspended" {
		return ExtensionDevice{}, "", false, nil
	}
	tag, err := tx.Exec(ctx, `
		update linear_job.jobtrace_extension_pairing_codes
		set redeemed_at = now()
		where code_hash = $1 and redeemed_at is null and expires_at > now()`,
		codeHash,
	)
	if err != nil {
		return ExtensionDevice{}, "", false, err
	}
	if tag.RowsAffected() != 1 {
		return ExtensionDevice{}, "", false, nil
	}
	in.name = firstNonBlank(name, codeName, defaultExtensionDeviceName)
	device, err := insertExtensionDevice(ctx, tx, pid, in)
	if err != nil {
		return ExtensionDevice{}, "", false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return ExtensionDevice{}, "", false, err
	}
	return device, database.PgUUIDString(pid), true, nil
}
