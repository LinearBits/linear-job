package jobs

import (
	"context"

	"github.com/LinearBits/linear-job/notify"
)

func (r *Repository) EnqueueNotificationEmail(
	ctx context.Context,
	params notify.Params,
) (bool, error) {
	return notify.Enqueue(ctx, r.db.Pool(), r.profileLookup, params)
}
