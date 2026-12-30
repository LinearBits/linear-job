package resume

import (
	"context"
	"log/slog"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"

	"github.com/LinearBits/linear-job/internal/config"
)

type durableOriginalStore interface{ CanReleaseDatabaseCopy() bool }

type originalCompactionStore interface {
	ReleaseResumeDatabaseCopy(context.Context, string, string) (bool, error)
	compactOriginalBatch(context.Context, string) (string, error)
}

func canCompactOriginals(store FileStore) bool {
	durable, ok := store.(durableOriginalStore)
	return config.ResumeObjectStoragePrimary() && ok && durable.CanReleaseDatabaseCopy()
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
		slog.WarnContext(ctx, "resume: original verification failed; retained database bytes", "resume", resumeID, "error", err)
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
	after := ""
	compact := func(ctx context.Context, _ time.Time) {
		pass, cancel := context.WithTimeout(ctx, 2*time.Minute)
		defer cancel()
		next, err := repo.compactOriginalBatch(pass, after)
		after = next
		if err != nil {
			slog.WarnContext(ctx, "resume: original compaction pass failed", "error", err)
		}
	}
	safe.Go(ctx, "resume.source_compaction", func(ctx context.Context) {
		sweepSafely(ctx, "resume.source_compaction", time.Now().UTC(), compact)
		repeatSweep(ctx, "resume.source_compaction", time.Minute, compact)
	})
}
