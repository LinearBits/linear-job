package jobs

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) CreateOAuthClient(ctx context.Context, c OAuthClient) error {
	_, err := r.db.Pool().Exec(ctx, `
insert into jobs.jobtrace_oauth_clients (client_id, client_name, redirect_uris) values ($1, $2, $3)`,
		c.ClientID, c.ClientName, c.RedirectURIs)
	return err
}

func (r *Repository) GetOAuthClient(ctx context.Context, clientID string) (*OAuthClient, error) {
	var c OAuthClient
	err := r.db.Pool().QueryRow(ctx, `
select client_id, client_name, redirect_uris from jobs.jobtrace_oauth_clients where client_id = $1`, clientID).
		Scan(&c.ClientID, &c.ClientName, &c.RedirectURIs)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (r *Repository) CreateOAuthCode(ctx context.Context, codeHash, clientID, profileID, redirectURI, challenge, scope string, expires time.Time) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into jobs.jobtrace_oauth_codes (code_hash, client_id, profile_id, redirect_uri, code_challenge, scope, expires_at)
values ($1, $2, $3, $4, $5, $6, $7)`, codeHash, clientID, pid, redirectURI, challenge, scope, expires)
	return err
}

// TakeOAuthCode consumes a code: it works once, only before it expires, and
// only while the member's profile remains active and non-anonymous.
func (r *Repository) TakeOAuthCode(ctx context.Context, codeHash string) (string, string, string, string, string, bool, error) {
	if r.profileLookup == nil {
		return "", "", "", "", "", false, errors.New("profile lookup is required")
	}
	var clientID, profileID, redirectURI, challenge, scope string
	var expires time.Time
	err := r.db.Pool().QueryRow(ctx, `
delete from jobs.jobtrace_oauth_codes
 where code_hash = $1
returning client_id, profile_id::text, redirect_uri, code_challenge, scope, expires_at`, codeHash).
		Scan(&clientID, &profileID, &redirectURI, &challenge, &scope, &expires)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", "", "", "", "", false, nil
	}
	if err != nil {
		return "", "", "", "", "", false, err
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, profileID)
	if err != nil {
		return "", "", "", "", "", false, err
	}
	active := profile != nil && profile.AccountStatus != "suspended" && !profile.IsAnonymous
	if !active || time.Now().After(expires) {
		return "", "", "", "", "", false, nil
	}
	return clientID, profileID, redirectURI, challenge, scope, true, nil
}

func (r *Repository) IssueOAuthTokens(ctx context.Context, clientID, profileID, scope, accessHash, refreshHash string, accessExp, refreshExp time.Time) error {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
insert into jobs.jobtrace_oauth_tokens
  (client_id, profile_id, access_hash, refresh_hash, scope, access_expires_at, refresh_expires_at)
values ($1, $2, $3, $4, $5, $6, $7)`, clientID, pid, accessHash, refreshHash, scope, accessExp, refreshExp)
	return err
}

const refreshReuseGrace = 20 * time.Second

func shouldGraceConcurrentRefresh(revoked, refreshExpires *time.Time, hasUnusedActiveSibling bool, now time.Time) bool {
	if revoked == nil || !hasUnusedActiveSibling {
		return false
	}
	if refreshExpires != nil && now.After(*refreshExpires) {
		return false
	}
	elapsed := now.Sub(*revoked)
	return elapsed >= 0 && elapsed <= refreshReuseGrace
}

// RotateRefreshToken swaps a refresh token for a new pair. A refresh token
// presented after it was already rotated means it leaked: every token of that
// app for that candidate is revoked (reused reports it), except during a brief
// 20-second concurrent-refresh grace window while an unused active sibling exists.
func (r *Repository) RotateRefreshToken(ctx context.Context, refreshHash, clientID, accessHash, newRefreshHash string, accessExp, refreshExp time.Time) (string, bool, bool, error) {
	if r.profileLookup == nil {
		return "", false, false, errors.New("profile lookup is required")
	}
	// Resolve the profile outside the row-locked transaction so separate-DB or
	// remote profile lookups never hold a Postgres FOR UPDATE lock.
	var lookupProfileID string
	err := r.db.Pool().QueryRow(ctx, `
select profile_id::text
  from jobs.jobtrace_oauth_tokens
 where refresh_hash = $1 and client_id = $2`, refreshHash, clientID).Scan(&lookupProfileID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, false, nil
	}
	if err != nil {
		return "", false, false, err
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, lookupProfileID)
	if err != nil {
		return "", false, false, err
	}
	active := profile != nil && profile.AccountStatus != "suspended" && !profile.IsAnonymous

	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return "", false, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var id, profileID, scope string
	var revoked *time.Time
	var refreshExpires *time.Time
	err = tx.QueryRow(ctx, `
select t.id::text, t.profile_id::text, t.scope, t.revoked_at, t.refresh_expires_at
  from jobs.jobtrace_oauth_tokens t
 where t.refresh_hash = $1 and t.client_id = $2
   for update of t`, refreshHash, clientID).
		Scan(&id, &profileID, &scope, &revoked, &refreshExpires)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, false, nil
	}
	if err != nil {
		return "", false, false, err
	}
	if profileID != lookupProfileID {
		return "", false, false, nil
	}
	if revoked != nil {
		// revoked_at is the database's clock; reading "now" from there too keeps a
		// few milliseconds of skew from ending the grace window early.
		var hasUnusedActiveSibling bool
		var dbNow time.Time
		if activeErr := tx.QueryRow(ctx, `
select exists(
  select 1 from jobs.jobtrace_oauth_tokens
   where profile_id = $1::uuid and client_id = $2
     and revoked_at is null and refresh_expires_at > now()
     and last_used_at is null
), clock_timestamp()`, profileID, clientID).Scan(&hasUnusedActiveSibling, &dbNow); activeErr != nil {
			return "", false, false, activeErr
		}
		if shouldGraceConcurrentRefresh(revoked, refreshExpires, hasUnusedActiveSibling, dbNow) {
			return "", false, false, tx.Commit(ctx)
		}
		if _, err := tx.Exec(ctx, `
update jobs.jobtrace_oauth_tokens set revoked_at = now()
 where profile_id = $1::uuid and client_id = $2 and revoked_at is null`, profileID, clientID); err != nil {
			return "", false, false, err
		}
		return "", false, true, tx.Commit(ctx)
	}
	if !active || refreshExpires == nil || time.Now().After(*refreshExpires) {
		return "", false, false, nil
	}
	if _, err := tx.Exec(ctx, `update jobs.jobtrace_oauth_tokens set revoked_at = now() where id = $1::uuid`, id); err != nil {
		return "", false, false, err
	}
	if _, err := tx.Exec(ctx, `
insert into jobs.jobtrace_oauth_tokens
  (client_id, profile_id, access_hash, refresh_hash, scope, access_expires_at, refresh_expires_at)
values ($1, $2::uuid, $3, $4, $5, $6, $7)`, clientID, profileID, accessHash, newRefreshHash, scope, accessExp, refreshExp); err != nil {
		return "", false, false, err
	}
	return scope, true, false, tx.Commit(ctx)
}

func (r *Repository) RevokeByRefresh(ctx context.Context, refreshHash, clientID string) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer database.RollbackTx(ctx, tx)
	if _, err := tx.Exec(ctx, `
with matched as (
  select distinct s.profile_id, s.client_id
    from jobs.jobtrace_oauth_tokens s
   where s.refresh_hash = $1 and ($2::text = '' or s.client_id = $2)
),
codes as (
  delete from jobs.jobtrace_oauth_codes c
   using matched m
   where c.profile_id = m.profile_id and c.client_id = m.client_id
)
update jobs.jobtrace_oauth_tokens t set revoked_at = now()
  from matched m
 where t.profile_id = m.profile_id and t.client_id = m.client_id and t.revoked_at is null`, refreshHash, clientID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r *Repository) LookupAccessToken(ctx context.Context, accessHash string) (*tokenGrant, error) {
	if r.profileLookup == nil {
		return nil, errors.New("profile lookup is required")
	}
	var g tokenGrant
	var scope string
	var lastUsed *time.Time
	err := r.db.Pool().QueryRow(ctx, `
select t.id::text, t.profile_id::text, t.client_id, t.scope, t.last_used_at
  from jobs.jobtrace_oauth_tokens t
 where t.access_hash = $1 and t.revoked_at is null and t.access_expires_at > now()`, accessHash).
		Scan(&g.TokenID, &g.ProfileID, &g.ClientID, &scope, &lastUsed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	profile, err := r.profileLookup.ProfileSummaryByID(ctx, g.ProfileID)
	if err != nil {
		return nil, err
	}
	if profile == nil || profile.AccountStatus == "suspended" || profile.IsAnonymous {
		return nil, nil
	}
	g.Scopes = strings.Fields(scope)
	if lastUsed == nil || time.Since(*lastUsed) > 5*time.Minute {
		if _, uerr := r.db.Pool().Exec(ctx, `update jobs.jobtrace_oauth_tokens set last_used_at = now() where id = $1::uuid`, g.TokenID); uerr != nil {
			slog.WarnContext(ctx, "oauth: failed to update token last_used_at", "token_id", g.TokenID, "error", uerr)
		}
	}
	return &g, nil
}

func (r *Repository) ListConnectedApps(ctx context.Context, profileID string) ([]ConnectedApp, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select t.client_id, c.client_name, string_agg(distinct t.scope, ' '), min(t.created_at), max(t.last_used_at)
  from jobs.jobtrace_oauth_tokens t
  join jobs.jobtrace_oauth_clients c on c.client_id = t.client_id
 where t.profile_id = $1 and t.revoked_at is null
   and (t.access_expires_at > now() or t.refresh_expires_at > now())
 group by t.client_id, c.client_name
 order by min(t.created_at) desc`, pid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ConnectedApp{}
	for rows.Next() {
		var app ConnectedApp
		var scopes string
		if err := rows.Scan(&app.ClientID, &app.ClientName, &scopes, &app.ConnectedAt, &app.LastUsedAt); err != nil {
			return nil, err
		}
		for _, s := range strings.Fields(scopes) {
			if !containsFold(app.Scopes, s) {
				app.Scopes = append(app.Scopes, s)
			}
		}
		out = append(out, app)
	}
	return out, rows.Err()
}

func (r *Repository) RevokeConnectedApp(ctx context.Context, profileID, clientID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	// Codes approved but not yet exchanged go too: Disconnect must leave the
	// app nothing to redeem.
	tag, err := r.db.Pool().Exec(ctx, `
with codes as (
  delete from jobs.jobtrace_oauth_codes where profile_id = $1 and client_id = $2
)
update jobs.jobtrace_oauth_tokens set revoked_at = now()
 where profile_id = $1 and client_id = $2 and revoked_at is null`, pid, clientID)
	return tag.RowsAffected() > 0, err
}
