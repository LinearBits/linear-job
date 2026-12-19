package resume

import (
	"context"
	"log/slog"
	"os"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"
)

type durableOriginalStore interface{ CanReleaseDatabaseCopy() bool }

type originalCompactionStore interface {
	ReleaseResumeDatabaseCopy(context.Context, string, string) (bool, error)
	compactOriginalBatch(context.Context, string) (string, error)
}

func canCompactOriginals(store FileStore) bool {
	durable, ok := store.(durableOriginalStore)
	return os.Getenv("RESUME_OBJECT_STORAGE_PRIMARY") == "true" && ok && durable.CanReleaseDatabaseCopy()
}

func (h *Handler) compactOriginal(ctx context.Context, resumeID, ownerID string) {
	if !canCompactOriginals(h.files) {
		return
	}
	repo, ok := h.repo.(interface {
		ReleaseResumeDatabaseCopy(context.Context, string, string) (bool, error)
	})
	if !ok {
		return
	}
	if _, err := repo.ReleaseResumeDatabaseCopy(ctx, resumeID, ownerID); err != nil {
		slog.Warn("resume: original verification failed; retained database bytes", "resume", resumeID, "error", err)
	}
}

func nullableCursor(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func (h *Handler) startOriginalCompaction(ctx context.Context) {
	repo, ok := h.repo.(originalCompactionStore)
	if !ok || !canCompactOriginals(h.files) {
		return
	}
	safe.Go(ctx, "resume.source_compaction", func(ctx context.Context) {
		after := ""
		ticker := time.NewTicker(time.Minute)
		defer ticker.Stop()
		for {
			pass, cancel := context.WithTimeout(ctx, 2*time.Minute)
			next, err := repo.compactOriginalBatch(pass, after)
			cancel()
			after = next
			if err != nil {
				slog.Warn("resume: original compaction pass failed", "error", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	})
}
