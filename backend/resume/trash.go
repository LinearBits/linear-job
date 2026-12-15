package resume

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/safe"
	"github.com/jackc/pgx/v5/pgtype"
)

// Deleted résumés (migration 442).
//
// Deleting a résumé sets linear_job.resumes.deleted_at. From then on every read
// path treats it as gone, but its file, edits, tailored versions and history
// stay, so the owner can restore it for deletedResumeRetention. The résumé
// worker then purges the row (chunks, variants, snapshots, AI cache and match
// scores cascade; links from applications and searches are cleared by their
// foreign keys) and the original kept in media storage. Only live résumés
// count toward MaxResumesPerOwner, so restoring into a full library is refused
// with ErrResumeLimitReached.

// deletedResumeRetention is how long a deleted résumé stays restorable.
const deletedResumeRetention = 30 * 24 * time.Hour

const (
	deletedResumePurgeInterval = time.Hour
	// Each purged résumé cascades its match scores, which can run to
	// thousands of rows, so a batch stays small.
	deletedResumePurgeBatch = 25
	// An unlinked stored original younger than this may belong to an upload
	// still being indexed; older ones are left over from a failed delete.
	orphanedOriginalMinAge = time.Hour
)

// deletedResumePurgeBudget bounds one purge pass. A var so tests can shorten it.
var deletedResumePurgeBudget = 2 * time.Minute

const resumeRestoreLimitMessage = "You already have four résumés. Delete one, then restore this one."

// DeletedResumeSummary is one row of the owner's recently deleted list.
type DeletedResumeSummary struct {
	ID               string    `json:"id"`
	Title            string    `json:"title"`
	OriginalFilename string    `json:"originalFilename"`
	DeletedAt        time.Time `json:"deletedAt"`
	RestorableUntil  time.Time `json:"restorableUntil"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

// resumeTrashStore lists and restores deleted résumés, asserted on the
// handler's repo like resumeSnapshotStore.
type resumeTrashStore interface {
	ListDeletedResumes(ctx context.Context, ownerID string, restorableAfter time.Time) ([]DeletedResumeSummary, error)
	// RestoreResume returns nil when there is no restorable résumé, and
	// ErrResumeLimitReached when four live résumés already fill the library.
	RestoreResume(ctx context.Context, id, ownerID string, restorableAfter time.Time) (*Resume, error)
}

// deletedResumePurgeStore is the persistence the purge pass needs.
type deletedResumePurgeStore interface {
	PurgeDeletedResumes(ctx context.Context, deletedBefore time.Time, limit int) (int64, error)
	originalCleanupStore
}

var (
	_ resumeTrashStore        = (*Repository)(nil)
	_ deletedResumePurgeStore = (*Repository)(nil)
)

func restorableAfter(now time.Time) time.Time { return now.UTC().Add(-deletedResumeRetention) }

func (r *Repository) ListDeletedResumes(
	ctx context.Context, ownerID string, after time.Time,
) ([]DeletedResumeSummary, error) {
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListDeletedResumeSummaries(ctx, postgres.ListDeletedResumeSummariesParams{
		OwnerProfileID:  uid,
		RestorableAfter: pgtype.Timestamptz{Time: after.UTC(), Valid: true},
	})
	if err != nil {
		return nil, err
	}
	out := make([]DeletedResumeSummary, len(rows))
	for i, row := range rows {
		deletedAt := database.PgTimestamptzTime(row.DeletedAt)
		out[i] = DeletedResumeSummary{
			ID:               row.ID,
			Title:            row.Title,
			OriginalFilename: row.OriginalFilename,
			DeletedAt:        deletedAt,
			RestorableUntil:  deletedAt.Add(deletedResumeRetention),
			UpdatedAt:        database.PgTimestamptzTime(row.UpdatedAt),
		}
	}
	return out, nil
}

func (r *Repository) RestoreResume(
	ctx context.Context, id, ownerID string, after time.Time,
) (*Resume, error) {
	resumeID, ok := database.ResourceUUID(id)
	if !ok {
		return nil, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	// The same quota lock as an upload, so a restore and an upload racing
	// for the last slot cannot both win.
	if _, err := tx.Exec(
		ctx,
		`select pg_advisory_xact_lock(hashtextextended('linear_job.resume_quota:' || $1, 0))`,
		ownerID,
	); err != nil {
		return nil, err
	}
	qtx := r.db.Q.WithTx(tx)
	count, err := qtx.CountResumesForOwner(ctx, uid)
	if err != nil {
		return nil, err
	}
	n, err := qtx.RestoreResume(ctx, postgres.RestoreResumeParams{
		ID:              resumeID,
		OwnerProfileID:  uid,
		RestorableAfter: pgtype.Timestamptz{Time: after.UTC(), Valid: true},
	})
	if err != nil {
		return nil, normalizeResumeCreateError(err)
	}
	if n == 0 {
		return nil, nil
	}
	// The trigger enforces the same limit; this keeps the answer plain even
	// where the trigger is not installed.
	if count >= MaxResumesPerOwner {
		return nil, ErrResumeLimitReached
	}
	row, err := qtx.GetResumeByIDForOwner(ctx, postgres.GetResumeByIDForOwnerParams{
		ID: resumeID, OwnerProfileID: uid,
	})
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, normalizeResumeCreateError(err)
	}
	res := resumeFromOwner(row)
	return &res, nil
}

// PurgeDeletedResumes deletes up to limit résumés deleted before deletedBefore,
// oldest first. Rows another replica is purging, or that a restore holds, are
// skipped rather than waited on.
func (r *Repository) PurgeDeletedResumes(ctx context.Context, deletedBefore time.Time, limit int) (int64, error) {
	tag, err := r.db.Pool().Exec(ctx, `
with due as (
  select id from linear_job.resumes
   where deleted_at is not null and deleted_at <= $1
   order by deleted_at
   limit $2
   for update skip locked
)
delete from linear_job.resumes r
 using due
 where r.id = due.id`, deletedBefore.UTC(), limit)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

func (h *Handler) handleListDeletedResumes(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	list := []DeletedResumeSummary{}
	if store, ok := h.repo.(resumeTrashStore); ok {
		rows, err := store.ListDeletedResumes(ctx, p.ID, restorableAfter(time.Now()))
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		list = append(list, rows...)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"resumes":       list,
		"retentionDays": int(deletedResumeRetention / (24 * time.Hour)),
	})
}

func (h *Handler) handleRestoreResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	store, ok := h.repo.(resumeTrashStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	res, err := store.RestoreResume(ctx, r.PathValue("id"), p.ID, restorableAfter(time.Now()))
	if errors.Is(err, ErrResumeLimitReached) {
		httputil.WriteJSON(w, http.StatusConflict, map[string]any{
			"error": resumeRestoreLimitMessage,
			"code":  "resume_limit_reached",
			"limit": MaxResumesPerOwner,
		})
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "restore failed")
		return
	}
	if res == nil {
		httputil.WriteErr(w, http.StatusNotFound, "This résumé can no longer be restored.")
		return
	}
	// Its scores were left in place while it was deleted; matching reads
	// them again from now on, so nothing needs recomputing.
	httputil.WriteJSON(w, http.StatusOK, res)
}

// purgeDeletedResumes removes résumés whose restore window has closed, then
// the stored originals no résumé links any more. Best effort: a failure is
// logged and the next pass retries.
func (h *Handler) purgeDeletedResumes(ctx context.Context, now time.Time) {
	store, ok := h.repo.(deletedResumePurgeStore)
	if !ok {
		return
	}
	defer h.purgeOrphanedOriginals(ctx, store, now)
	ctx, cancel := context.WithTimeout(ctx, deletedResumePurgeBudget)
	defer cancel()
	var purged int64
	for ctx.Err() == nil {
		n, err := store.PurgeDeletedResumes(ctx, restorableAfter(now), deletedResumePurgeBatch)
		if err != nil {
			slog.Error("resume: purge deleted résumés", "err", err)
			return
		}
		purged += n
		if n < deletedResumePurgeBatch {
			break
		}
	}
	if purged > 0 {
		slog.Info("resume: purged deleted résumés", "count", purged)
	}
}

// startDeletedResumePurge runs the purge now and every
// deletedResumePurgeInterval until ctx ends. Every replica runs it; the purge
// skips rows another replica holds, and deleting a stored object twice is
// harmless.
func (h *Handler) startDeletedResumePurge(ctx context.Context) {
	if _, ok := h.repo.(deletedResumePurgeStore); !ok {
		return
	}
	safe.Go(ctx, "resume.deleted_purge", func(ctx context.Context) {
		h.purgeDeletedResumes(ctx, time.Now().UTC())
		ticker := time.NewTicker(deletedResumePurgeInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				h.purgeDeletedResumes(ctx, now.UTC())
			}
		}
	})
}
