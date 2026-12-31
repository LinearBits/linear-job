package jobdb

import (
	"context"
	"fmt"
	"io/fs"
	"strings"

	"github.com/LinearBits/linear-bits/shared/migrate"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/LinearBits/linear-job/internal/config"
)

// ResolveMigrationModules resolves MIGRATION_MODULES for isolated Linear Jobs
// deployments, defaulting to migrate.JobsModules() ("base", "jobs") when unset.
func ResolveMigrationModules(raw string) ([]string, error) {
	if strings.TrimSpace(raw) == "" {
		return migrate.JobsModules(), nil
	}
	return migrate.ParseModules(raw)
}

func migrateWithConfiguredModules(ctx context.Context, pool *pgxpool.Pool, fsys fs.FS) error {
	modules, err := ResolveMigrationModules(config.MigrationModules())
	if err != nil {
		return fmt.Errorf("resolve migration modules: %w", err)
	}
	return migrate.TreeWithModules(fsys, modules).Migrate(ctx, pool, migrate.ApprovalFromEnv())
}
