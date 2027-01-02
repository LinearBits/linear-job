package privateworkspace

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// FollowUpStore sees only the account, a monotonically increasing revision, and
// a ciphertext. A missing row is revision zero. No consumer of the ordinary
// applications, contacts, or notifications stores can include these records.
type FollowUpStore interface {
	Load(ctx context.Context, profile string) (int64, []byte, error)
	Replace(ctx context.Context, profile string, previous int64, sealed []byte) (bool, error)
}

// FollowUpRepository persists sealed private follow-up snapshots in Postgres.
type FollowUpRepository struct {
	db *database.DB
}

// NewFollowUpRepository returns a FollowUpRepository backed by db.
func NewFollowUpRepository(db *database.DB) FollowUpRepository {
	return FollowUpRepository{db: db}
}

// Load fetches the current revision and ciphertext for profile.
func (repo FollowUpRepository) Load(ctx context.Context, profile string) (int64, []byte, error) {
	if repo.db == nil {
		return 0, nil, errors.New("private tracker unavailable")
	}
	var revision int64
	var sealed []byte
	err := repo.db.QueryRow(ctx, `
select revision, ciphertext from jobs.private_follow_ups where profile_id = $1::uuid`, profile).Scan(&revision, &sealed)
	if database.IsNoRows(err) {
		return 0, nil, nil
	}
	return revision, sealed, err
}

// Replace atomically swaps the ciphertext when revision matches previous.
// Compare and swap in SQL even though the caller authenticated the previous
// ciphertext: neither a concurrent edit nor deletion may be overwritten.
func (repo FollowUpRepository) Replace(ctx context.Context, profile string, previous int64, sealed []byte) (bool, error) {
	if repo.db == nil {
		return false, errors.New("private tracker unavailable")
	}
	if previous == 0 {
		tag, err := repo.db.Exec(ctx, `
insert into jobs.private_follow_ups (profile_id, revision, ciphertext)
values ($1::uuid, 1, $2) on conflict (profile_id) do nothing`, profile, sealed)
		return tag.RowsAffected() == 1, err
	}
	tag, err := repo.db.Exec(ctx, `
update jobs.private_follow_ups set ciphertext = $2, revision = revision + 1, updated_at = now()
where profile_id = $1::uuid and revision = $3`, profile, sealed, previous)
	return tag.RowsAffected() == 1, err
}
