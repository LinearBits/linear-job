// Command migrate applies Linear Jobs database migrations for standalone deployments.
package main

import (
	"context"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/logging"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/LinearBits/linear-job/internal/config"
	"github.com/LinearBits/linear-job/internal/jobdb"
)

func main() {
	cfg := config.LoadStandalone()
	logger := newLogger(cfg.LogFormat, cfg.LogLevel)
	slog.SetDefault(logger)

	ctx := logging.WithScope(context.Background(), logging.ScopeJobs)
	if cfg.DatabaseURL == "" {
		slog.ErrorContext(ctx, "DATABASE_URL is required")
		os.Exit(1)
	}
	poolCfg, err := pgxpool.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		slog.ErrorContext(ctx, "parse DATABASE_URL failed", logging.ErrorAttr(err))
		os.Exit(1)
	}
	if poolCfg.ConnConfig.RuntimeParams == nil {
		poolCfg.ConnConfig.RuntimeParams = map[string]string{}
	}
	poolCfg.ConnConfig.RuntimeParams["search_path"] = "jobs,public"

	migrateCtx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()

	pool, err := pgxpool.NewWithConfig(migrateCtx, poolCfg)
	if err != nil {
		slog.ErrorContext(ctx, "connect jobs database failed", logging.ErrorAttr(err))
		os.Exit(1)
	}
	defer pool.Close()

	if err := jobdb.Migrate(migrateCtx, pool); err != nil {
		slog.ErrorContext(ctx, "jobs migration failed", logging.ErrorAttr(err))
		os.Exit(1)
	}
	slog.InfoContext(ctx, "jobs migrations complete")
}

func newLogger(format, level string) *slog.Logger {
	var lvl slog.Level
	switch strings.ToLower(strings.TrimSpace(level)) {
	case "debug":
		lvl = slog.LevelDebug
	case "warn", "warning":
		lvl = slog.LevelWarn
	case "error":
		lvl = slog.LevelError
	default:
		lvl = slog.LevelInfo
	}
	opts := &slog.HandlerOptions{Level: lvl}
	var base slog.Handler = slog.NewJSONHandler(os.Stdout, opts)
	if format == "text" {
		base = slog.NewTextHandler(os.Stdout, opts)
	}
	return slog.New(logging.NewRedactingHandler(logging.NewContextAttrsHandler(base)))
}
