package resume

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

const MaxResumeUploadDailyBytes int64 = 256 << 20
const MaxResumeUploadDailyAttempts = 50
const MaxRetainedResumes = 64
const MaxRetainedResumeBytes int64 = 512 << 20

var ErrResumeRetainedLimitReached = errors.New("resume retained document limit reached")

var ErrResumeStorageLimitReached = errors.New("resume retained storage limit reached")

type uploadBudgetStore interface {
	ReserveUploadProcessing(context.Context, string, int64) (bool, error)
}

var _ uploadBudgetStore = (*Repository)(nil)

func (r *Repository) ReserveUploadProcessing(ctx context.Context, owner string, size int64) (bool, error) {
	if size <= 0 || size > maxResumeFileBytes {
		return false, errors.New("invalid upload size")
	}
	uid, err := database.ParseUUID(owner)
	if err != nil {
		return false, err
	}
	var accepted bool
	err = r.db.Pool().QueryRow(ctx, `
 insert into linear_job.resume_upload_usage(owner_profile_id,usage_day,bytes_processed,attempts)
 values($1,(now() at time zone 'UTC')::date,$2,1)
 on conflict(owner_profile_id) do update
 set usage_day=excluded.usage_day,
 bytes_processed=case when resume_upload_usage.usage_day=excluded.usage_day then resume_upload_usage.bytes_processed+excluded.bytes_processed else excluded.bytes_processed end,
 attempts=case when resume_upload_usage.usage_day=excluded.usage_day then resume_upload_usage.attempts+1 else 1 end
 where resume_upload_usage.usage_day<excluded.usage_day or
 (resume_upload_usage.usage_day=excluded.usage_day and resume_upload_usage.bytes_processed+excluded.bytes_processed <= $3 and resume_upload_usage.attempts < $4)
 returning true`, uid, size, MaxResumeUploadDailyBytes, MaxResumeUploadDailyAttempts).Scan(&accepted)
	if database.IsNoRows(err) {
		return false, nil
	}
	return accepted, err
}

func (h *Handler) admitUploadProcessing(w http.ResponseWriter, r *http.Request, owner string, size int) bool {
	store, ok := h.repo.(uploadBudgetStore)
	if !ok {
		return true
	}
	if owner == "" {
		httputil.WriteErr(w, http.StatusUnauthorized, "Sign in to process a document.")
		return false
	}
	accepted, err := store.ReserveUploadProcessing(r.Context(), owner, int64(size))
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusServiceUnavailable, "Document processing is temporarily unavailable.")
		return false
	}
	if !accepted {
		now := time.Now().UTC()
		reset := time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, time.UTC)
		w.Header().Set("Retry-After", strconv.Itoa(int(reset.Sub(now).Seconds())+1))
		httputil.WriteJSON(w, http.StatusTooManyRequests, map[string]any{"error": "Daily document processing limit reached. Try again tomorrow (UTC).", "code": "resume_upload_daily_limit", "resetAt": reset, "byteLimit": MaxResumeUploadDailyBytes, "attemptLimit": MaxResumeUploadDailyAttempts})
		return false
	}
	return true
}
