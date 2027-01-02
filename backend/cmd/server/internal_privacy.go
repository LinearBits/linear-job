package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"slices"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	jobhub "github.com/LinearBits/linear-job"
)

func handleInternalPrivacyExport(hub *jobhub.Hub, pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ProfileID string `json:"profile_id"`
		}
		if !decodeInternalJSONBody(w, r, 16<<10, &req) {
			return
		}
		profileID := strings.TrimSpace(req.ProfileID)
		if profileID == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_profile", "profile_id is required")
			return
		}
		data, err := exportProfileData(r.Context(), hub, pool, profileID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "privacy export failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, data)
	}
}

func handleInternalPrivacyErase(hub *jobhub.Hub, pool *pgxpool.Pool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			ProfileID     string `json:"profile_id"`
			VerifiedEmail string `json:"verified_email"`
			Email         string `json:"email"`
		}
		if !decodeInternalJSONBody(w, r, 16<<10, &req) {
			return
		}
		profileID := strings.TrimSpace(req.ProfileID)
		if profileID == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_profile", "profile_id is required")
			return
		}
		email := strings.TrimSpace(req.VerifiedEmail)
		if email == "" {
			email = strings.TrimSpace(req.Email)
		}
		if err := eraseProfileData(r.Context(), hub, pool, profileID, email); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "privacy erase failed")
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func exportProfileData(ctx context.Context, hub *jobhub.Hub, pool *pgxpool.Pool, profileID string) (map[string]any, error) {
	plan, ok := jobcontract.RegisteredPrivacyPlan()
	if !ok || pool == nil {
		return nil, errors.New("jobs privacy export unavailable")
	}
	out := map[string]any{}
	var optional []string
	for _, q := range plan.ExportQueries {
		if q.Optional && !slices.Contains(optional, q.Table) {
			optional = append(optional, q.Table)
		}
	}
	present, err := presentTables(ctx, pool, optional)
	if err != nil {
		return nil, err
	}
	for _, q := range plan.ExportQueries {
		if q.Optional {
			if _, exists := present[q.Table]; !exists {
				continue
			}
		}
		rows, err := runExportQuery(ctx, pool, profileID, q.SQL)
		if err != nil {
			return nil, fmt.Errorf("export %s: %w", q.Table, err)
		}
		if len(rows) > 0 {
			out[q.Key] = rows
		}
	}
	if hub != nil {
		extra, err := hub.ExportProfileData(ctx, profileID)
		if err != nil {
			return nil, err
		}
		for k, v := range extra {
			out[k] = v
		}
	}
	return out, nil
}

func eraseProfileData(ctx context.Context, hub *jobhub.Hub, pool *pgxpool.Pool, profileID string, verifiedEmails ...string) error {
	plan, ok := jobcontract.RegisteredPrivacyPlan()
	if !ok || pool == nil {
		return errors.New("jobs privacy erase unavailable")
	}
	if hub != nil {
		hub.PurgeStoredFiles(ctx, profileID)
	}
	if plan.RevokeConnectedApps != nil {
		tx, err := pool.Begin(ctx)
		if err != nil {
			return err
		}
		if _, err := plan.RevokeConnectedApps(ctx, tx, profileID); err != nil {
			_ = tx.Rollback(ctx)
			return err
		}
		if err := tx.Commit(ctx); err != nil {
			return err
		}
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var optional []string
	for _, r := range plan.ErasureRules {
		if r.Optional && !slices.Contains(optional, r.Table) {
			optional = append(optional, r.Table)
		}
	}
	present, err := presentTables(ctx, tx, optional)
	if err != nil {
		return err
	}
	for _, r := range plan.ErasureRules {
		if r.Optional {
			if _, exists := present[r.Table]; !exists {
				continue
			}
		}
		stmt := erasureSQL(r)
		if stmt == "" {
			continue
		}
		if _, err := tx.Exec(ctx, stmt, profileID); err != nil {
			return fmt.Errorf("erase %s.%s: %w", r.Table, r.Column, err)
		}
	}
	if plan.EraseUnclaimedInvitationsByEmail != nil {
		for _, candidate := range verifiedEmails {
			if strings.TrimSpace(candidate) == "" {
				continue
			}
			if err := plan.EraseUnclaimedInvitationsByEmail(ctx, tx, candidate); err != nil {
				return fmt.Errorf("erase unclaimed employer invitations: %w", err)
			}
		}
	}
	return tx.Commit(ctx)
}

func erasureSQL(r jobcontract.ErasureRule) string {
	if r.SQL != "" {
		return r.SQL
	}
	switch r.Action {
	case jobcontract.ErasureDelete:
		return "delete from " + r.Table + " where " + r.Column + " = $1::uuid"
	case jobcontract.ErasureScrub:
		return "update " + r.Table + " set " + r.Column + " = null where " + r.Column + " = $1::uuid"
	default:
		return ""
	}
}

func presentTables(ctx context.Context, pool interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}, wanted []string) (map[string]struct{}, error) {
	out := map[string]struct{}{}
	if len(wanted) == 0 {
		return out, nil
	}
	var present []string
	if err := pool.QueryRow(ctx, `
select coalesce(array_agg(name), '{}')
from unnest($1::text[]) as name
where to_regclass(name) is not null`, wanted).Scan(&present); err != nil {
		return nil, err
	}
	for _, name := range present {
		out[name] = struct{}{}
	}
	return out, nil
}

func runExportQuery(ctx context.Context, pool *pgxpool.Pool, profileID, sql string) ([]map[string]any, error) {
	rows, err := pool.Query(ctx, sql, profileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	fields := rows.FieldDescriptions()
	out := make([]map[string]any, 0, 8)
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			return nil, err
		}
		row := make(map[string]any, len(fields))
		for i, field := range fields {
			if i < len(vals) {
				row[field.Name] = normalizeExportValue(vals[i])
			}
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func normalizeExportValue(val any) any {
	switch v := val.(type) {
	case [16]byte:
		return pgtype.UUID{Bytes: v, Valid: true}.String()
	case pgtype.Time:
		if !v.Valid {
			return nil
		}
		secs := v.Microseconds / 1_000_000
		return fmt.Sprintf("%02d:%02d:%02d", secs/3600, secs/60%60, secs%60)
	}
	return val
}
