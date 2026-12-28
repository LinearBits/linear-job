package resume

import (
	"context"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"
)

const originalCleanupBatch = 100
const originalCleanupConcurrency = 4
const originalCleanupObjectBudget = 5 * time.Second

type originalCleanupStore interface {
	OrphanedOriginalFilesAfter(context.Context, time.Time, string, int) ([]UserFile, error)
	PurgeOrphanedOriginal(context.Context, string, time.Time, func(context.Context, string) error) (bool, error)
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
			slog.InfoContext(ctx, "resume: removed orphaned stored originals", "count", n)
		}
	}()
	for ctx.Err() == nil {
		files, err := store.OrphanedOriginalFilesAfter(ctx, before, after, originalCleanupBatch)
		if err != nil {
			slog.ErrorContext(ctx, "resume: list orphaned stored originals", "err", err)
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
					slog.WarnContext(ctx, "resume: orphan cleanup deferred", "file", file.ID, "err", err)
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
