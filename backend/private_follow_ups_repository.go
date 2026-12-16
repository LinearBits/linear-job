package jobhub

import (
	"context"
	"errors"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// The store sees only the account, a monotonically increasing revision and a
// ciphertext. A missing row is revision zero. No consumer of the ordinary
// applications, contacts or notifications stores can include these records.
type privateFollowUpStore interface {
	load(context.Context, string) (int64, []byte, error)
	replace(context.Context, string, int64, []byte) (bool, error)
}

type privateFollowUpRepository struct {
	db *database.DB
}

func (repo privateFollowUpRepository) load(ctx context.Context, profile string) (int64, []byte, error) {
	if repo.db == nil {
		return 0, nil, errors.New("private tracker unavailable")
	}
	var revision int64
	var sealed []byte
	err := repo.db.QueryRow(ctx, `
select revision, ciphertext from linear_job.private_follow_ups where profile_id = $1::uuid`, profile).Scan(&revision, &sealed)
	if database.IsNoRows(err) {
		return 0, nil, nil
	}
	return revision, sealed, err
}

// Compare and swap in SQL even though the caller authenticated the previous
// ciphertext. Neither a concurrent edit nor deletion may be overwritten.
func (repo privateFollowUpRepository) replace(ctx context.Context, profile string, previous int64, sealed []byte) (bool, error) {
	if previous == 0 {
		tag, err := repo.db.Exec(ctx, `
insert into linear_job.private_follow_ups (profile_id, revision, ciphertext)
values ($1::uuid, 1, $2) on conflict (profile_id) do nothing`, profile, sealed)
		return tag.RowsAffected() == 1, err
	}
	tag, err := repo.db.Exec(ctx, `
update linear_job.private_follow_ups set ciphertext = $2, revision = revision + 1, updated_at = now()
where profile_id = $1::uuid and revision = $3`, profile, sealed, previous)
	return tag.RowsAffected() == 1, err
}
