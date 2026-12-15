package resume

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	storage "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/safe"
	"github.com/jackc/pgx/v5"
)

const originalCleanupBatch = 100
const originalCleanupConcurrency = 4
const originalCleanupObjectBudget = 5 * time.Second

type originalCleanupStore interface {
	OrphanedOriginalFilesAfter(context.Context, time.Time, string, int) ([]UserFile, error)
	PurgeOrphanedOriginal(context.Context, string, time.Time, func(context.Context, string) error) (bool, error)
}

func (r *Repository) OrphanedOriginalFilesAfter(ctx context.Context, before time.Time, after string, limit int) ([]UserFile, error) {
	if limit < 1 || limit > originalCleanupBatch {
		limit = originalCleanupBatch
	}
	rows, err := r.db.Pool().Query(ctx, `
 select f.id::text, f.owner_profile_id::text, f.purpose, f.storage_key
 from public.user_files f
 where f.purpose=$1 and f.created_at < $2 and ($3::uuid is null or f.id > $3::uuid)
 and not exists(select 1 from linear_job.resumes r where r.original_file_id=f.id)
 order by f.id limit $4`, userFilePurposeResumeOriginal, before.UTC(), nullableCursor(after), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UserFile
	for rows.Next() {
		var file UserFile
		if err := rows.Scan(&file.ID, &file.OwnerProfileID, &file.Purpose, &file.StorageKey); err != nil {
			return nil, err
		}
		out = append(out, file)
	}
	return out, rows.Err()
}

// The row lock prevents a new foreign-key link while its object is deleted.
// Check references in a second Read Committed statement after acquiring the lock.
func (r *Repository) PurgeOrphanedOriginal(ctx context.Context, id string, before time.Time, remove func(context.Context, string) error) (bool, error) {
	fid, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	tx, err := r.db.Pool().BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return false, err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var key, owner string
	err = tx.QueryRow(ctx, `select storage_key,owner_profile_id::text from public.user_files
 where id=$1 and purpose=$2 and created_at < $3 for update skip locked`, fid, userFilePurposeResumeOriginal, before.UTC()).Scan(&key, &owner)
	if database.IsNoRows(err) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if !strings.HasPrefix(key, "private/resumes/"+owner+"/") {
		return false, fmt.Errorf("invalid private original key")
	}
	var linked bool
	if err := tx.QueryRow(ctx, `select exists(select 1 from linear_job.resumes where original_file_id=$1)`, fid).Scan(&linked); err != nil {
		return false, err
	}
	if linked {
		return false, nil
	}
	if err := remove(ctx, key); err != nil && !errors.Is(err, storage.ErrFileNotFound) {
		return false, err
	}
	if _, err := tx.Exec(ctx, `delete from public.user_files where id=$1`, fid); err != nil {
		return false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return false, err
	}
	return true, nil
}

func (h *Handler) purgeOrphanedOriginals(ctx context.Context, store originalCleanupStore, now time.Time) {
	if h.files == nil {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, deletedResumePurgeBudget)
	defer cancel()
	before := now.Add(-orphanedOriginalMinAge)
	after := ""
	var removed atomic.Int64
	defer func() {
		if n := removed.Load(); n > 0 {
			slog.Info("resume: removed orphaned stored originals", "count", n)
		}
	}()
	for ctx.Err() == nil {
		files, err := store.OrphanedOriginalFilesAfter(ctx, before, after, originalCleanupBatch)
		if err != nil {
			slog.Error("resume: list orphaned stored originals", "err", err)
			return
		}
		if len(files) == 0 {
			return
		}
		slots := make(chan struct{}, originalCleanupConcurrency)
		var workers sync.WaitGroup
	dispatch:
		for _, file := range files {
			select {
			case slots <- struct{}{}:
			case <-ctx.Done():
				break dispatch
			}
			file := file
			safe.GoWG(ctx, &workers, "resume.original_cleanup.purge", func(ctx context.Context) {
				defer func() { <-slots }()
				attempt, stop := context.WithTimeout(ctx, originalCleanupObjectBudget)
				defer stop()
				ok, err := store.PurgeOrphanedOriginal(attempt, file.ID, before, h.files.Delete)
				if err != nil {
					slog.Warn("resume: orphan cleanup deferred", "file", file.ID, "err", err)
				} else if ok {
					removed.Add(1)
				}
			})
		}
		workers.Wait()
		after = files[len(files)-1].ID
		if len(files) < originalCleanupBatch {
			return
		}
	}
}
