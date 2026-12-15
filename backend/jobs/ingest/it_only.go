package ingest

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/postingtext"
	"github.com/LinearBits/linear-job/internal/roles"
	"github.com/jackc/pgx/v5/pgtype"
)

// NotITModerationReason marks a job the IT-only focus hid. Only rows carrying
// it are restored when the focus is switched off, so an operator's own
// moderation is never undone.
const NotITModerationReason = "not_it_role"

// OperatorKeptModerationReason marks a job an operator restored from the IT
// moderation queue: the sweep leaves it (and its role category) alone and
// ingest keeps it although the classifier reads the title as non-tech.
const OperatorKeptModerationReason = "operator_kept"

// OperatorHiddenModerationReason marks a job an operator hid by hand; nothing
// automatic restores it.
const OperatorHiddenModerationReason = "operator_hidden"

const itOnlySweepBatch = 1000

// SetITOnly turns the IT-only focus on or off (JOBS_IT_ONLY).
func SetITOnly(on bool) { postingtext.SetITOnly(on) }

// filterITRoles drops non-IT postings, and IT postings in a role category the
// operator turned off, while the IT-only focus is on. A board's
// complete listing is filtered before the diff, so a non-IT job stored before
// the focus was on is marked gone on that board's next poll. kept names the
// external ids an operator restored, which stay whatever the classifier says.
func filterITRoles(jobs []RawJob, kept map[string]bool) []RawJob {
	if !postingtext.ITOnly() || len(jobs) == 0 {
		return jobs
	}
	settings := CurrentSettings()
	out := make([]RawJob, 0, len(jobs))
	for _, job := range jobs {
		if kept[job.ExternalID] || settings.KeepsCategory(roles.Classify(job.Title, job.Department)) {
			out = append(out, job)
		}
	}
	return out
}

// operatorKeptExternalIDs lists a board's operator-restored jobs.
func operatorKeptExternalIDs(ctx context.Context, db *database.DB, companyID string) (map[string]bool, error) {
	if !postingtext.ITOnly() {
		return nil, nil
	}
	rows, err := db.Pool().Query(ctx, `
select external_id from linear_job.jobtrace_jobs
where company_id = $1::uuid and moderation_reason = $2`, companyID, OperatorKeptModerationReason)
	if err != nil {
		return nil, fmt.Errorf("list operator-kept jobs: %w", err)
	}
	defer rows.Close()
	kept := map[string]bool{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		kept[id] = true
	}
	return kept, rows.Err()
}

// ITOnly reports whether the IT-only focus is on.
func ITOnly() bool { return postingtext.ITOnly() }

// SweepITOnly reconciles stored jobs with the role classifier and the IT-only
// focus. It writes every row's role_category (the backfill for rows stored
// before the column, and the reclassification after a classifier change).
// With the focus on it hides visible non-IT jobs, employer postings included,
// and restores the ones it hid that now classify as IT; with the focus off it
// restores every job it hid. A row an operator moderated is never touched.
// Returns how many rows changed visibility.
func SweepITOnly(ctx context.Context, db *database.DB) (int, error) {
	return sweepITOnly(ctx, db, pgtype.UUID{})
}

// sweepITOnly is SweepITOnly limited to one company when company is set.
func sweepITOnly(ctx context.Context, db *database.DB, company pgtype.UUID) (int, error) {
	focus := postingtext.ITOnly()
	changed := 0
	var cursor pgtype.UUID
	for {
		rows, err := db.Pool().Query(ctx, `
select id, title, coalesce(department, ''), role_category, hidden, coalesce(moderation_reason, '')
from linear_job.jobtrace_jobs
where ($1::uuid is null or id > $1::uuid)
  and ($3::uuid is null or company_id = $3::uuid)
  and owner_profile_id is null
  and moderation_reason is distinct from $4
order by id
limit $2`, cursor, itOnlySweepBatch, company, OperatorKeptModerationReason)
		if err != nil {
			return changed, fmt.Errorf("list jobs for IT-only sweep: %w", err)
		}
		var (
			classifyIDs   []pgtype.UUID
			classifyRoles []string
			hide, restore []pgtype.UUID
		)
		seen := 0
		for rows.Next() {
			var (
				id                        pgtype.UUID
				title, department, stored string
				hidden                    bool
				moderationReason          string
			)
			if err := rows.Scan(&id, &title, &department, &stored, &hidden, &moderationReason); err != nil {
				rows.Close()
				return changed, err
			}
			seen++
			cursor = id
			category := roles.Classify(strings.TrimSpace(title), department)
			if string(category) != stored {
				classifyIDs = append(classifyIDs, id)
				classifyRoles = append(classifyRoles, string(category))
			}
			notIT := category == roles.Other
			switch {
			case focus && notIT && !hidden:
				hide = append(hide, id)
			case hidden && moderationReason == NotITModerationReason && (!focus || !notIT):
				restore = append(restore, id)
			}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return changed, err
		}
		if len(classifyIDs) > 0 {
			if _, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_jobs j
set role_category = v.category
from unnest($1::uuid[], $2::text[]) as v(id, category)
where j.id = v.id and j.role_category is distinct from v.category
  and j.moderation_reason is distinct from $3`, classifyIDs, classifyRoles, OperatorKeptModerationReason); err != nil {
				return changed, fmt.Errorf("classify job roles: %w", err)
			}
		}
		if len(hide) > 0 {
			tag, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_jobs
set hidden = true, moderation_reason = $2
where id = any($1::uuid[]) and not hidden and moderation_reason is distinct from $3`, hide, NotITModerationReason, OperatorKeptModerationReason)
			if err != nil {
				return changed, fmt.Errorf("hide non-IT jobs: %w", err)
			}
			changed += int(tag.RowsAffected())
		}
		if len(restore) > 0 {
			tag, err := db.Pool().Exec(ctx, `
update linear_job.jobtrace_jobs
set hidden = false, moderation_reason = null
where id = any($1::uuid[]) and hidden and moderation_reason = $2`, restore, NotITModerationReason)
			if err != nil {
				return changed, fmt.Errorf("restore IT jobs: %w", err)
			}
			changed += int(tag.RowsAffected())
		}
		if seen < itOnlySweepBatch || ctx.Err() != nil {
			return changed, ctx.Err()
		}
	}
}

// RunITSweepWorker runs the IT-only sweep shortly after boot and then every
// six hours. It is independent of ingest, so the board stays tech-only (and
// every row gets its role_category) on a deploy that polls nothing.
func RunITSweepWorker(ctx context.Context, db *database.DB, enabled access.Switch) {
	runPollLoop(ctx, db, enabled, "it-only", 20*time.Second, 6*time.Hour, func(ctx context.Context, db *database.DB) {
		n, err := SweepITOnly(ctx, db)
		if err != nil {
			slog.Warn("jobs: IT-only sweep failed", "error", err)
			return
		}
		if n > 0 {
			slog.Info("jobs: IT-only sweep", "changed", n)
		}
	})
}
