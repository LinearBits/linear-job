package resume

import (
	"context"
	"log/slog"
	"os"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"
)

type durableOriginalStore interface{ CanReleaseDatabaseCopy() bool }

func canCompactOriginals(store FileStore) bool {
	durable, ok := store.(durableOriginalStore)
	return os.Getenv("RESUME_OBJECT_STORAGE_PRIMARY") == "true" && ok && durable.CanReleaseDatabaseCopy()
}

// ReleaseResumeDatabaseCopy rechecks the object and conditionally releases only the
// exact source that was verified; concurrent replacement, deletion, or relinking wins.
func (r *Repository) ReleaseResumeDatabaseCopy(ctx context.Context, resumeID, ownerID string) (bool, error) {
	if !canCompactOriginals(r.files) {
		return false, nil
	}
	file, _, err := r.storedResumeSource(ctx, resumeID, ownerID)
	if err != nil || file == nil {
		return false, err
	}
	result, err := r.db.Pool().Exec(ctx, `
 update linear_job.resumes r
 set file_bytes = null, file_sha256 = f.sha256, original_file_verified_at = now()
 from public.user_files f
 where r.id=$1::uuid and r.owner_profile_id=$2::uuid and r.deleted_at is null
   and r.original_file_id=f.id and f.id=$3::uuid and f.owner_profile_id=r.owner_profile_id
   and f.storage_key=$4 and f.sha256=$5 and f.size_bytes=$6
   and f.purpose='resume_original' and r.file_size_bytes=f.size_bytes
   and encode(sha256(r.file_bytes), 'hex')=f.sha256`,
		resumeID, ownerID, file.ID, file.StorageKey, file.SHA256, file.SizeBytes)
	return result.RowsAffected() == 1, err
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

func (r *Repository) compactOriginalBatch(ctx context.Context, after string) (string, error) {
	rows, err := r.db.Pool().Query(ctx, `
 select id::text, owner_profile_id::text from linear_job.resumes
 where original_file_id is not null and file_bytes is not null and deleted_at is null
   and ($1::uuid is null or id > $1::uuid)
 order by id limit 25`, nullableCursor(after))
	if err != nil {
		return after, err
	}
	type candidate struct{ id, owner string }
	var candidates []candidate
	for rows.Next() {
		var item candidate
		if err := rows.Scan(&item.id, &item.owner); err != nil {
			rows.Close()
			return after, err
		}
		candidates = append(candidates, item)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return after, err
	}
	if len(candidates) == 0 {
		return "", nil
	}
	for _, item := range candidates {
		if ctx.Err() != nil {
			return after, ctx.Err()
		}
		if _, err := r.ReleaseResumeDatabaseCopy(ctx, item.id, item.owner); err != nil {
			slog.Warn("resume: original compaction deferred", "resume", item.id, "error", err)
		}
		after = item.id
	}
	return after, nil
}

func nullableCursor(value string) any {
	if value == "" {
		return nil
	}
	return value
}

func (h *Handler) startOriginalCompaction(ctx context.Context) {
	repo, ok := h.repo.(*Repository)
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
