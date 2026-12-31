package resume

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"time"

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

type uploadBudgetReleaser interface {
	ReleaseUploadProcessing(context.Context, string, int64) error
}

var _ uploadBudgetStore = (*Repository)(nil)
var _ uploadBudgetReleaser = (*Repository)(nil)

func (h *Handler) releaseUploadProcessing(ctx context.Context, owner string, size int) {
	releaser, ok := h.repo.(uploadBudgetReleaser)
	if !ok || owner == "" || size <= 0 {
		return
	}
	releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := releaser.ReleaseUploadProcessing(releaseCtx, owner, int64(size)); err != nil {
		slog.WarnContext(ctx, "resume: failed to release upload processing budget", "owner", owner, "size", size, "error", err)
	}
}

func (h *Handler) admitUploadProcessing(w http.ResponseWriter, r *http.Request, owner string, size int) bool {
	store, ok := h.repo.(uploadBudgetStore)
	if !ok {
		return true
	}
	if owner == "" {
		httputil.WriteErrForRequest(w, r, http.StatusUnauthorized, "", "Sign in to process a document.")
		return false
	}
	accepted, err := store.ReserveUploadProcessing(r.Context(), owner, int64(size))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "Document processing is temporarily unavailable.")
		return false
	}
	if !accepted {
		now := time.Now().UTC()
		reset := time.Date(now.Year(), now.Month(), now.Day()+1, 0, 0, 0, 0, time.UTC)
		w.Header().Set("Retry-After", strconv.Itoa(int(reset.Sub(now).Seconds())+1))
		p := httputil.NewProblem(r, http.StatusTooManyRequests, "resume_upload_daily_limit", "Daily document processing limit reached. Try again tomorrow (UTC).")
		p.Details = map[string]any{"resetAt": reset, "byteLimit": MaxResumeUploadDailyBytes, "attemptLimit": MaxResumeUploadDailyAttempts}
		httputil.WriteProblem(w, r, p)
		return false
	}
	return true
}
