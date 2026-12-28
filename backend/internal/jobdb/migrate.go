package jobdb

import (
	"context"
	"os"

	"github.com/LinearBits/linear-bits/shared/migrate"
	"github.com/LinearBits/linear-bits/shared/migrate/basebootstrap"
	"github.com/LinearBits/linear-job/db/migrations"
	"github.com/LinearBits/linear-job/internal/config"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Migrate applies Jobs' embedded migrations (plus minimal base extension/ledger
// bootstrap) when running standalone or integration tests against a disposable DB.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	if dir := config.MigrationsDir(); dir != "" {
		return migrate.Tree(os.DirFS(dir)).Migrate(ctx, pool, migrate.Approval{})
	}
	merged := migrate.ComposeFS(basebootstrap.FS(), migrate.ModuleFS{Module: "jobs", FS: migrations.FS()})
	return migrate.Tree(merged).Migrate(ctx, pool, migrate.Approval{})
}
