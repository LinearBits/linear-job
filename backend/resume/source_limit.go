package resume

import (
	"context"
	"strconv"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// OwnerMaxResumesPerOwner is the source-resume quota for active platform owners.
const OwnerMaxResumesPerOwner = 20
const ProMaxResumesPerOwner = access.ProResumeSlots

type sourceLimitCtxKey struct{}

// WithSourceLimit attaches the caller's resolved source-resume quota to ctx
// so repository transactions enforce owner vs standard limits without querying
// identity.users/user_roles from PostgreSQL triggers.
func WithSourceLimit(ctx context.Context, limit int) context.Context {
	if limit <= 0 {
		return ctx
	}
	return context.WithValue(ctx, sourceLimitCtxKey{}, limit)
}

func sourceLimitFromContext(ctx context.Context) int {
	if ctx != nil {
		if v, ok := ctx.Value(sourceLimitCtxKey{}).(int); ok && v > 0 {
			return v
		}
	}
	return MaxResumesPerOwner
}

func resumeSourceLimit(ctx context.Context, q postgres.DBTX, _ pgtype.UUID) (int, error) {
	limit := sourceLimitFromContext(ctx)
	if _, err := q.Exec(ctx, `select set_config('linearbits.resume_source_limit', $1::text, true)`, strconv.Itoa(limit)); err != nil {
		return 0, err
	}
	return limit, nil
}
