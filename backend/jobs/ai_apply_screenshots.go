package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	// aiApplyScreenshotMaxBytes is the largest page capture a runner may
	// upload (1.5 MiB).
	aiApplyScreenshotMaxBytes = 3 << 19
	aiApplyMaxScreenshots     = 12
	// aiApplyScreenshotWindow is how long after a run stops its runner may
	// still attach the capture of the page it stopped on.
	aiApplyScreenshotWindow      = 15 * time.Minute
	aiApplyScreenshotPurgeBudget = 30 * time.Second
)

// AIApplyScreenshot is a page capture the runner uploaded for a run: the
// review page before Submit, or the employer's confirmation after it. URL is
// the session route that serves it.
type AIApplyScreenshot struct {
	ID          string    `json:"id"`
	Kind        string    `json:"kind"`
	ContentType string    `json:"contentType"`
	Size        int       `json:"size"`
	SHA256      string    `json:"sha256"`
	CapturedAt  time.Time `json:"capturedAt"`
	URL         string    `json:"url"`
}

// aiApplyStoredScreenshot is a capture as the run row keeps it.
type aiApplyStoredScreenshot struct {
	ID          string    `json:"id"`
	Kind        string    `json:"kind"`
	ContentType string    `json:"contentType"`
	Size        int       `json:"size"`
	SHA256      string    `json:"sha256"`
	CapturedAt  time.Time `json:"capturedAt"`
}

// aiApplyScreenshotStore is optional so handler fakes need not implement it.
// Every object key is recorded in a ledger before its upload; the ledger
// outlives the run, so a deleted application's captures can still be found.
type aiApplyScreenshotStore interface {
	AppendAIApplyScreenshot(ctx context.Context, profileID, runID, runnerID string, shot AIApplyScreenshot) (bool, error)
	AIApplyScreenshot(ctx context.Context, profileID, runID, shotID string) (*AIApplyScreenshot, error)
	RecordAIApplyScreenshotObject(ctx context.Context, profileID, runID, key string) error
	ForgetAIApplyScreenshotObjects(ctx context.Context, profileID string, keys []string) error
	AIApplyScreenshotKeys(ctx context.Context, profileID string) ([]string, error)
	OrphanedAIApplyScreenshotObjects(ctx context.Context, profileID string) ([]string, error)
}

func aiApplyScreenshotsJSON(runID string, raw []byte) []AIApplyScreenshot {
	var stored []aiApplyStoredScreenshot
	if len(raw) == 0 || json.Unmarshal(raw, &stored) != nil {
		return []AIApplyScreenshot{}
	}
	out := make([]AIApplyScreenshot, 0, len(stored))
	for _, s := range stored {
		out = append(out, AIApplyScreenshot{
			ID: s.ID, Kind: s.Kind, ContentType: s.ContentType, Size: s.Size, SHA256: s.SHA256, CapturedAt: s.CapturedAt,
			URL: "/api/jobs/ai-apply/runs/" + runID + "/screenshots/" + s.ID,
		})
	}
	return out
}

// aiApplyScreenshotKey is private/ai-apply/{profile}/{run}/{id}{ext}; never
// under public/, which the media store serves without a session.
func aiApplyScreenshotKey(profileID, runID string, shot AIApplyScreenshot) string {
	ext := ".png"
	if shot.ContentType == "image/jpeg" {
		ext = ".jpg"
	}
	return "private/ai-apply/" + profileID + "/" + runID + "/" + shot.ID + ext
}

// SetFileStore wires the media store AI Apply keeps page captures in and
// applicant profile photos use. Nil turns object storage off.
func (h *Handler) SetFileStore(store jobcontract.FileStore) {
	if h != nil {
		h.files = store
		if repo := h.storesView().fileStoreSetter; repo != nil {
			repo.SetFileStore(store)
		}
	}
}

// PurgeApplicantPhoto removes any bucket-backed applicant photo owned by
// profileID ahead of account erasure.
func (h *Handler) PurgeApplicantPhoto(ctx context.Context, profileID string) {
	if h == nil {
		return
	}
	if repo := h.storesView().applicantPhotoPurger; repo != nil {
		repo.PurgeApplicantPhotoObject(ctx, profileID)
	}
}

// runnerMayAttachScreenshot: the run's own runner, while it holds the lease
// or shortly after the run stopped on the page it captured.
func runnerMayAttachScreenshot(run *AIApplyRun, runnerID string, now time.Time) bool {
	if runnerID == "" || run.runnerID != clampLen(runnerID, 100) {
		return false
	}
	switch run.Status {
	case aiRunRunning:
		return run.LeaseExpiresAt != nil && run.LeaseExpiresAt.After(now)
	case aiRunNeedsUser, aiRunSubmitted:
		return now.Sub(run.UpdatedAt) < aiApplyScreenshotWindow
	}
	return false
}

// handleRunnerProofScreenshot stores a page capture for a run: multipart
// field image (PNG or JPEG, at most 1.5 MiB), kind review or confirmation,
// and runnerId (or the X-AI-Apply-Runner-Id header). Re-sending the same
// image is idempotent. Like finish, it does not check the plan.
func (h *Handler) handleRunnerProofScreenshot(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, store, ok := h.runnerStatusContext(w, r)
	if !ok {
		return
	}
	shots := h.storesView().aiApplyScreenshotStore
	ok = shots != nil
	if !ok || h.files == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "screenshot storage is unavailable")
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid run id")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, aiApplyScreenshotMaxBytes+64<<10)
	if err := r.ParseMultipartForm(aiApplyScreenshotMaxBytes + 64<<10); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "screenshot is larger than 1.5 MB")
			return
		}
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "send the screenshot as multipart form field image")
		return
	}
	defer func() { _ = r.MultipartForm.RemoveAll() }()
	kind := strings.TrimSpace(r.FormValue("kind"))
	if kind != "review" && kind != "confirmation" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "kind must be review or confirmation")
		return
	}
	file, _, err := r.FormFile("image")
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "image required")
		return
	}
	data, err := io.ReadAll(io.LimitReader(file, aiApplyScreenshotMaxBytes+1))
	_ = file.Close()
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "image could not be read")
		return
	}
	if len(data) > aiApplyScreenshotMaxBytes {
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "screenshot is larger than 1.5 MB")
		return
	}
	contentType := http.DetectContentType(data)
	if contentType != "image/png" && contentType != "image/jpeg" {
		httputil.WriteErrForRequest(w, r, http.StatusUnsupportedMediaType, "", "screenshot must be a PNG or JPEG image")
		return
	}
	run, err := store.GetAIApplyRun(ctx, profileID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "run query failed")
		return
	}
	if run == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	runnerID := firstNonBlank(strings.TrimSpace(r.FormValue("runnerId")), strings.TrimSpace(r.Header.Get("X-AI-Apply-Runner-Id")))
	if !runnerMayAttachScreenshot(run, runnerID, time.Now()) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run no longer takes screenshots from this runner")
		return
	}
	sum := sha256.Sum256(data)
	digest := hex.EncodeToString(sum[:])
	shot := AIApplyScreenshot{ID: kind + "-" + digest[:24], Kind: kind, ContentType: contentType, Size: len(data), SHA256: digest, CapturedAt: time.Now().UTC()}
	if existing, err := shots.AIApplyScreenshot(ctx, profileID, run.ID, shot.ID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "screenshot query failed")
		return
	} else if existing != nil {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"screenshot": existing})
		return
	}
	key := aiApplyScreenshotKey(profileID, run.ID, shot)
	if err := shots.RecordAIApplyScreenshotObject(ctx, profileID, run.ID, key); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "screenshot save failed")
		return
	}
	if _, err := h.files.Upload(ctx, key, bytes.NewReader(data), contentType); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "screenshot upload failed")
		return
	}
	listed, err := shots.AppendAIApplyScreenshot(ctx, profileID, run.ID, runnerID, shot)
	if err != nil || !listed {
		h.deleteAIApplyScreenshotObjects(context.WithoutCancel(ctx), shots, profileID, []string{key})
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "screenshot save failed")
		} else {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this run takes no more screenshots")
		}
		return
	}
	shot.URL = "/api/jobs/ai-apply/runs/" + run.ID + "/screenshots/" + shot.ID
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"screenshot": shot})
}

// handleAIApplyScreenshot serves one of the signed-in candidate's captures.
func (h *Handler) handleAIApplyScreenshot(w http.ResponseWriter, r *http.Request) {
	p, _, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok {
		return
	}
	shots := h.storesView().aiApplyScreenshotStore
	ok = shots != nil
	if !ok || h.files == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "screenshot storage is unavailable")
		return
	}
	shot, err := shots.AIApplyScreenshot(r.Context(), p.ID, run.ID, r.PathValue("shotId"))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "screenshot query failed")
		return
	}
	if shot == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	body, err := h.files.Download(r.Context(), aiApplyScreenshotKey(p.ID, run.ID, *shot))
	if errors.Is(err, jobcontract.ErrFileNotFound) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "screenshot download failed")
		return
	}
	defer body.Close()
	w.Header().Set("Content-Type", shot.ContentType)
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Disposition", "inline")
	_, _ = io.Copy(w, io.LimitReader(body, aiApplyScreenshotMaxBytes))
}

// PurgeAIApplyScreenshots deletes a member's run captures from media storage
// ahead of erasure, deleted runs' included.
func (h *Handler) PurgeAIApplyScreenshots(ctx context.Context, profileID string) {
	h.purgeAIApplyScreenshots(ctx, profileID, false)
}

// deleteApplication deletes an application, then the captures of the AI
// Apply runs that went with it.
func (h *Handler) deleteApplication(ctx context.Context, id, profileID string) (bool, error) {
	deleted, err := h.repo.DeleteApplication(ctx, id, profileID)
	if err == nil && deleted {
		h.applicationDeleted(ctx, id, profileID)
	}
	return deleted, err
}

func (h *Handler) applicationDeleted(ctx context.Context, id, profileID string) {
	// The row is gone. Other tabs verify the deletion through an owner-scoped read.
	h.publishApplication(profileID, &Application{ID: id, UpdatedAt: time.Now().UTC()}, ApplicationChangeSourceWeb)
	h.purgeAIApplyScreenshots(context.WithoutCancel(ctx), profileID, true)
}

// purgeAIApplyScreenshots deletes the profile's captures: every one, or only
// those whose run is gone. A capture left behind stays in the ledger, so the
// next pass or erasure retries it.
func (h *Handler) purgeAIApplyScreenshots(ctx context.Context, profileID string, orphanedOnly bool) {
	if h == nil || h.files == nil || profileID == "" {
		return
	}
	shots := h.storesView().aiApplyScreenshotStore
	ok := shots != nil
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(ctx, aiApplyScreenshotPurgeBudget)
	defer cancel()
	list := shots.AIApplyScreenshotKeys
	if orphanedOnly {
		list = shots.OrphanedAIApplyScreenshotObjects
	}
	keys, err := list(ctx, profileID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply screenshots not listed for deletion", "profile", profileID, "error", err)
		return
	}
	h.deleteAIApplyScreenshotObjects(ctx, shots, profileID, keys)
}

func (h *Handler) deleteAIApplyScreenshotObjects(ctx context.Context, shots aiApplyScreenshotStore, profileID string, keys []string) {
	gone := make([]string, 0, len(keys))
	for _, key := range keys {
		if err := h.files.Delete(ctx, key); err != nil && !errors.Is(err, jobcontract.ErrFileNotFound) {
			slog.ErrorContext(ctx, "jobs: AI Apply screenshot not deleted; it stays listed for the next pass", "key", key, "error", err)
			continue
		}
		gone = append(gone, key)
	}
	if len(gone) == 0 {
		return
	}
	if err := shots.ForgetAIApplyScreenshotObjects(ctx, profileID, gone); err != nil {
		slog.WarnContext(ctx, "jobs: deleted AI Apply screenshots still listed", "profile", profileID, "error", err)
	}
}
