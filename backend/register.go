package jobhub

import (
	"context"

	// The privacy plan registers itself, so account erasure and export cover
	// the Jobs tables whether or not the runtime is mounted.
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/migrate"
	"github.com/jackc/pgx/v5"

	"github.com/LinearBits/linear-job/db/migrations"
	_ "github.com/LinearBits/linear-job/privacy"
)

// Compile-time check that *Hub satisfies the open-source host contract.
var _ jobcontract.Runtime = (*Hub)(nil)

func init() {
	migrate.RegisterModuleFS("jobs", migrations.FS())
	jobcontract.RegisterProvider(func(deps jobcontract.Deps, cfg jobcontract.Config) jobcontract.Runtime {
		return New(deps, cfg)
	})
	jobcontract.RegisterCompanyCountProbe(func(ctx context.Context, tx pgx.Tx) (int64, error) {
		var n int64
		err := tx.QueryRow(ctx, `select count(*)::bigint from jobs.jobtrace_companies`).Scan(&n)
		return n, err
	})
}
