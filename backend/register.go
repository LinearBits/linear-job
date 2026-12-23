package jobhub

import (
	"context"

	// The privacy plan registers itself, so account erasure and export cover
	// the Jobs tables whether or not the runtime is mounted.
	_ "github.com/LinearBits/linear-job/privacy"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
)

// Compile-time check that *Hub satisfies the open-source host contract.
var _ jobcontract.Runtime = (*Hub)(nil)

func init() {
	jobcontract.RegisterProvider(func(deps jobcontract.Deps, cfg jobcontract.Config) jobcontract.Runtime {
		return New(deps, cfg)
	})
	jobcontract.RegisterCompanyCountProbe(func(ctx context.Context, tx pgx.Tx) (int64, error) {
		var n int64
		err := tx.QueryRow(ctx, `select count(*)::bigint from linear_job.jobtrace_companies`).Scan(&n)
		return n, err
	})
}
