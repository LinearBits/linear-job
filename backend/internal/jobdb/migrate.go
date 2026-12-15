package jobdb

import (
	"context"
	"os"
	"path/filepath"
	"runtime"

	"github.com/LinearBits/linear-bits/shared/migrate"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Migrate applies the canonical migrations from the sibling linear-bits
// checkout when running integration tests against a disposable database.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	dir := os.Getenv("MIGRATIONS_DIR")
	if dir == "" {
		_, file, _, ok := runtime.Caller(0)
		if ok {
			dir = filepath.Clean(filepath.Join(filepath.Dir(file), "..", "..", "..", "..", "linear-bits-oss", "backend", "db", "migrations"))
		}
	}
	return migrate.Tree(os.DirFS(dir)).Migrate(ctx, pool, migrate.Approval{})
}
