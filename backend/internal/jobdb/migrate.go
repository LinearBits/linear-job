package jobdb

import (
	"context"
	"fmt"
	"io/fs"
	"os"

	"github.com/LinearBits/linear-bits/shared/migrate"
	"github.com/LinearBits/linear-bits/shared/migrate/basebootstrap"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/LinearBits/linear-job/db/migrations"
	"github.com/LinearBits/linear-job/internal/config"
)

// Migrate applies Jobs' embedded migrations (plus minimal base extension/ledger
// bootstrap) when running standalone or integration tests against a disposable DB.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	fsys, err := resolveMigrateFS(config.MigrationsDir())
	if err != nil {
		return err
	}
	return migrate.Tree(fsys).Migrate(ctx, pool, migrate.ApprovalFromEnv())
}

func resolveMigrateFS(dir string) (fs.FS, error) {
	if dir != "" {
		info, err := os.Stat(dir)
		if err != nil {
			return nil, fmt.Errorf("MIGRATIONS_DIR %q: %w", dir, err)
		}
		if !info.IsDir() {
			return nil, fmt.Errorf("MIGRATIONS_DIR %q is not a directory", dir)
		}
		diskFS := os.DirFS(dir)
		if _, err := fs.Stat(diskFS, "base/001_extensions_and_ledger.sql"); err != nil {
			diskFS = migrate.ComposeFS(basebootstrap.FS(), migrate.ModuleFS{FS: diskFS})
		}
		return diskFS, nil
	}
	return migrate.ComposeFS(basebootstrap.FS(), migrate.ModuleFS{Module: "jobs", FS: migrations.FS()}), nil
}
