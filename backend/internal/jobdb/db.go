package jobdb

import (
	"context"
	"encoding/json"
	"time"

	"github.com/LinearBits/linear-bits/shared/pgkit"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
)

// DB wraps the shared Postgres pool and Jobs sqlc queries.
type DB struct {
	pool *pgxpool.Pool
	Q    *postgres.Queries
	pins pgkit.PinLimiter
}

// NewDB constructs a Jobs DB handle from an existing pool.
func NewDB(pool *pgxpool.Pool) *DB {
	return &DB{pool: pool, Q: postgres.New(pool)}
}

func (d *DB) Pool() *pgxpool.Pool {
	if d == nil {
		return nil
	}
	return d.pool
}

func (d *DB) AcquirePinSlot(ctx context.Context) (func(), error) {
	if d == nil || d.pool == nil {
		return func() {}, nil
	}
	return d.pins.Acquire(ctx, d.pool)
}

func (d *DB) Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	return d.pool.Exec(ctx, sql, args...)
}

func (d *DB) Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error) {
	return d.pool.Query(ctx, sql, args...)
}

func (d *DB) QueryRow(ctx context.Context, sql string, args ...any) pgx.Row {
	return d.pool.QueryRow(ctx, sql, args...)
}

func (d *DB) Begin(ctx context.Context) (pgx.Tx, error) {
	return d.pool.Begin(ctx)
}

func (d *DB) BeginTx(ctx context.Context, txOptions pgx.TxOptions) (pgx.Tx, error) {
	return d.pool.BeginTx(ctx, txOptions)
}

func (d *DB) Close() {
	if d != nil && d.pool != nil {
		d.pool.Close()
	}
}

// Re-exported pure pgkit helpers matching linear-pad/internal/platform/database.
func NewSessionToken() (string, error)                       { return pgkit.NewSessionToken() }
func IsUniqueViolation(err error) bool                       { return pgkit.IsUniqueViolation(err) }
func IsForeignKeyViolation(err error) bool                   { return pgkit.IsForeignKeyViolation(err) }
func ParseUUID(id string) (pgtype.UUID, error)               { return pgkit.ParseUUID(id) }
func ResourceUUID(id string) (pgtype.UUID, bool)             { return pgkit.ResourceUUID(id) }
func ParseUUIDs(ids []string) ([]pgtype.UUID, error)         { return pgkit.ParseUUIDs(ids) }
func OptionalText(s *string) pgtype.Text                     { return pgkit.OptionalText(s) }
func IsNoRows(err error) bool                                { return pgkit.IsNoRows(err) }
func JSONBSafe(raw json.RawMessage) (json.RawMessage, error) { return pgkit.JSONBSafe(raw) }
func PgUUIDString(u pgtype.UUID) string                      { return pgkit.PgUUIDString(u) }
func PgTextString(t pgtype.Text) string                      { return pgkit.PgTextString(t) }
func PgInt4Int(i pgtype.Int4) int                            { return pgkit.PgInt4Int(i) }
func PgTimestamptzTime(t pgtype.Timestamptz) time.Time       { return pgkit.PgTimestamptzTime(t) }
func PgDateString(d pgtype.Date) string                      { return pgkit.PgDateString(d) }
