package resume

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) OrphanedOriginalFilesAfter(ctx context.Context, before time.Time, after string, limit int) ([]UserFile, error) {
	if r.userFiles == nil {
		return nil, errors.New("user file store is required")
	}
	if limit < 1 || limit > originalCleanupBatch {
		limit = originalCleanupBatch
	}
	var out []UserFile
	cursor := after
	for len(out) < limit {
		page, err := r.userFiles.ListUserFilesByPurposeBefore(ctx, userFilePurposeResumeOriginal, before.UTC(), cursor, originalCleanupBatch)
		if err != nil {
			return nil, err
		}
		if len(page) == 0 {
			break
		}
		ids := make([]string, len(page))
		for i, f := range page {
			ids[i] = f.ID
		}
		linked := make(map[string]struct{}, len(page))
		rows, err := r.db.Pool().Query(ctx, `
			select original_file_id::text
			from jobs.resumes
			where original_file_id = any($1::uuid[])`, ids)
		if err != nil {
			return nil, err
		}
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				rows.Close()
				return nil, err
			}
			linked[id] = struct{}{}
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return nil, err
		}
		for _, f := range page {
			cursor = f.ID
			if _, isLinked := linked[f.ID]; isLinked {
				continue
			}
			out = append(out, UserFile{
				ID:             f.ID,
				OwnerProfileID: f.OwnerProfileID,
				Purpose:        f.Purpose,
				StorageKey:     f.StorageKey,
			})
			if len(out) >= limit {
				return out, nil
			}
		}
		if len(page) < originalCleanupBatch {
			break
		}
	}
	return out, nil
}

// The row lock prevents a new foreign-key link while its object is deleted.
// Check references in a second Read Committed statement after acquiring the lock.
func (r *Repository) PurgeOrphanedOriginal(ctx context.Context, id string, before time.Time, remove func(context.Context, string) error) (bool, error) {
	if r.userFiles == nil {
		return false, errors.New("user file store is required")
	}
	fid, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	if txStore, ok := r.userFiles.(userFileTxStore); ok {
		return txStore.LockAndPurgeUserFile(ctx, id, userFilePurposeResumeOriginal, before.UTC(),
			func(ctx context.Context, tx pgx.Tx, file jobcontract.UserFile) (bool, error) {
				if !strings.HasPrefix(file.StorageKey, "private/resumes/"+file.OwnerProfileID+"/") {
					return false, fmt.Errorf("invalid private original key")
				}
				var linked bool
				if err := tx.QueryRow(ctx, `select exists(select 1 from jobs.resumes where original_file_id=$1)`, fid).Scan(&linked); err != nil {
					return false, err
				}
				if linked {
					return false, nil
				}
				if err := remove(ctx, file.StorageKey); err != nil && !errors.Is(err, jobcontract.ErrFileNotFound) {
					return false, err
				}
				return true, nil
			})
	}
	port, ok := r.userFiles.(jobcontract.UserFileStorePort)
	if !ok {
		return false, errors.New("user file store does not support orphaned original purge")
	}
	var linked bool
	if err := r.db.Pool().QueryRow(ctx, `select exists(select 1 from jobs.resumes where original_file_id=$1)`, fid).Scan(&linked); err != nil {
		return false, err
	}
	if linked {
		return false, nil
	}
	cursor := ""
	for {
		candidates, err := port.ListUserFilesByPurposeBefore(ctx, userFilePurposeResumeOriginal, before.UTC(), cursor, originalCleanupBatch)
		if err != nil {
			return false, err
		}
		if len(candidates) == 0 {
			return false, nil
		}
		for _, file := range candidates {
			if file.ID != id {
				continue
			}
			if !strings.HasPrefix(file.StorageKey, "private/resumes/"+file.OwnerProfileID+"/") {
				return false, fmt.Errorf("invalid private original key")
			}
			if err := remove(ctx, file.StorageKey); err != nil && !errors.Is(err, jobcontract.ErrFileNotFound) {
				return false, err
			}
			return port.PurgeExpiredUserFile(ctx, id, userFilePurposeResumeOriginal, before.UTC())
		}
		if len(candidates) < originalCleanupBatch {
			return false, nil
		}
		next := candidates[len(candidates)-1].ID
		if next == "" || next == cursor {
			return false, nil
		}
		cursor = next
	}
}
