package mailinbound

import (
	"context"
	"errors"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// dbProfileLookup reads identity.users from the test database, matching the
// host adapter's ProfileSummaryByID projection.
type dbProfileLookup struct {
	pool *pgxpool.Pool
}

func (l dbProfileLookup) ProfileSummaryByID(ctx context.Context, id string) (*jobcontract.ProfileSummary, error) {
	if _, err := uuid.Parse(id); err != nil {
		return nil, nil //nolint:nilerr // malformed UUID fixture returns not found
	}
	var p jobcontract.ProfileSummary
	var email pgtype.Text
	var verifiedAt, createdAt pgtype.Timestamptz
	err := l.pool.QueryRow(ctx, `
		select id::text, coalesce(display_name, ''), coalesce(avatar_seed, ''),
		       email, email_verified_at, is_anonymous, coalesce(account_status, 'active'), created_at
		from identity.users where id = $1::uuid`, id).Scan(
		&p.ID, &p.DisplayName, &p.AvatarSeed, &email, &verifiedAt, &p.IsAnonymous, &p.AccountStatus, &createdAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if email.Valid {
		p.Email = email.String
	}
	if verifiedAt.Valid {
		t := verifiedAt.Time
		p.EmailVerifiedAt = &t
	}
	if createdAt.Valid {
		p.CreatedAt = createdAt.Time
	}
	return &p, nil
}

func (dbProfileLookup) ProfileSummariesByIDs(context.Context, []string) (map[string]jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected ProfileSummariesByIDs call")
}

func (dbProfileLookup) ProfileSummaryByVerifiedEmail(context.Context, string) (*jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected ProfileSummaryByVerifiedEmail call")
}

func (dbProfileLookup) LockProfileSummaryTx(context.Context, pgx.Tx, string) (*jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected LockProfileSummaryTx call")
}

func (dbProfileLookup) ListProfileSummariesWithEmail(context.Context, string, int) ([]jobcontract.ProfileSummary, error) {
	return nil, errors.New("unexpected ListProfileSummariesWithEmail call")
}

func (dbProfileLookup) ListProfileIDsMatchingNameOrEmail(context.Context, string, int) ([]string, error) {
	return nil, errors.New("unexpected ListProfileIDsMatchingNameOrEmail call")
}

func (dbProfileLookup) ListProfileIDsMatchingEmail(context.Context, string, int) ([]string, error) {
	return nil, errors.New("unexpected ListProfileIDsMatchingEmail call")
}
