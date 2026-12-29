package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const maxApplyResumeSnapshotBytes = 25 << 20

var errResumeChanged = errors.New("the selected résumé changed")

// AIApplyResumeSnapshot pins the exact document selected at queue time. The
// document itself is kept under the run's private storage prefix.
type AIApplyResumeSnapshot struct {
	ResumeID    string     `json:"resumeId,omitempty"`
	VariantID   string     `json:"variantId,omitempty"`
	Filename    string     `json:"filename"`
	ContentType string     `json:"contentType"`
	SHA256      string     `json:"sha256"`
	Size        int        `json:"size"`
	UploadedAt  *time.Time `json:"uploadedAt,omitempty"`
}

func resumeDigest(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func (h *Handler) queuedResumeSnapshot(ctx context.Context, profileID string, app *Application) (*AIApplyResumeSnapshot, error) {
	if h.resumes == nil {
		if resumeSelectionKey(app) != "latest" {
			return nil, errors.New("selected résumé unavailable")
		}
		return nil, nil
	}
	selection := *app
	if resumeSelectionKey(&selection) == "latest" {
		id, found, err := h.resumes.LatestResumeIDForOwner(ctx, profileID)
		if err != nil || !found {
			return nil, err
		}
		selection.ResumeID = &id
	}
	file := h.resolveResumeAttachment(ctx, profileID, &selection)
	if file == nil || len(file.Content) > maxApplyResumeSnapshotBytes {
		return nil, errors.New("selected résumé unavailable")
	}
	return &AIApplyResumeSnapshot{
		ResumeID: derefOr(selection.ResumeID, ""), VariantID: derefOr(selection.ResumeVariantID, ""),
		Filename: file.Filename, ContentType: file.ContentType,
		SHA256: resumeDigest(file.Content), Size: len(file.Content),
	}, nil
}

func resumeSnapshotKey(profileID, runID string) string {
	return "private/ai-apply/" + profileID + "/" + runID + "/submitted-resume"
}

func (h *Handler) readResumeSnapshot(ctx context.Context, profileID string, run *AIApplyRun) (*mail.Attachment, error) {
	snapshot := run.ResumeSnapshot
	if h.files == nil || snapshot == nil || snapshot.Size < 1 || snapshot.Size > maxApplyResumeSnapshotBytes {
		return nil, errors.New("résumé storage unavailable")
	}
	body, err := h.files.Download(ctx, resumeSnapshotKey(profileID, run.ID))
	if err != nil {
		return nil, fmt.Errorf("download résumé snapshot: %w", err)
	}
	defer body.Close()
	data, err := io.ReadAll(io.LimitReader(body, int64(snapshot.Size)+1))
	if err != nil {
		return nil, fmt.Errorf("read résumé snapshot: %w", err)
	}
	if len(data) != snapshot.Size || resumeDigest(data) != snapshot.SHA256 {
		return nil, errors.New("résumé snapshot checksum mismatch")
	}
	return &mail.Attachment{Filename: snapshot.Filename, ContentType: snapshot.ContentType, Content: data}, nil
}

type resumeSnapshotStore interface {
	MarkResumeSnapshotUploaded(ctx context.Context, profileID, runID, runnerID, digest string) (bool, error)
}

func (r *Repository) MarkResumeSnapshotUploaded(ctx context.Context, profileID, runID, runnerID, digest string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	rid, err := database.ParseUUID(runID)
	if err != nil {
		return false, err
	}
	tag, err := r.db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
   set resume_snapshot = resume_snapshot || jsonb_build_object('uploadedAt', now()), updated_at = now()
 where profile_id = $1 and id = $2 and runner_id = $3
   and status = 'running' and lease_expires_at > now()
   and resume_snapshot->>'sha256' = $4`, pid, rid, runnerID, digest)
	if err != nil {
		return false, fmt.Errorf("record résumé snapshot: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

func (h *Handler) runnerResumeAttachment(ctx context.Context, profileID string, run *AIApplyRun) (*mail.Attachment, error) {
	snapshot := run.ResumeSnapshot
	if snapshot != nil && snapshot.UploadedAt != nil {
		return h.readResumeSnapshot(ctx, profileID, run)
	}
	app, err := h.repo.GetApplication(ctx, run.ApplicationID, profileID)
	if err != nil || app == nil {
		return nil, err
	}
	if snapshot == nil {
		return h.resolveResumeAttachment(ctx, profileID, app), nil
	}
	if snapshot.VariantID != derefOr(app.ResumeVariantID, "") ||
		(derefOr(app.ResumeID, "") != "" && snapshot.ResumeID != *app.ResumeID) {
		return nil, errResumeChanged
	}
	selection := *app
	if snapshot.ResumeID != "" {
		selection.ResumeID = &snapshot.ResumeID
	}
	file := h.resolveResumeAttachment(ctx, profileID, &selection)
	if file == nil || len(file.Content) != snapshot.Size || resumeDigest(file.Content) != snapshot.SHA256 {
		return nil, errResumeChanged
	}
	ledger := h.storesView().aiApplyScreenshotStore
	store, ok := h.repo.(resumeSnapshotStore)
	if h.files == nil || ledger == nil || !ok {
		return nil, errors.New("résumé storage unavailable")
	}
	key := resumeSnapshotKey(profileID, run.ID)
	// Run artifacts share the deletion ledger so erasure can find files
	// even if the application was removed during the upload.
	if err := ledger.RecordAIApplyScreenshotObject(ctx, profileID, run.ID, key); err != nil {
		return nil, fmt.Errorf("record résumé object: %w", err)
	}
	if _, err := h.files.Upload(ctx, key, bytes.NewReader(file.Content), file.ContentType); err != nil {
		return nil, fmt.Errorf("store résumé snapshot: %w", err)
	}
	verified, err := h.readResumeSnapshot(ctx, profileID, run)
	if err != nil {
		return nil, err
	}
	stored, err := store.MarkResumeSnapshotUploaded(ctx, profileID, run.ID, run.runnerID, snapshot.SHA256)
	if err != nil {
		return nil, err
	}
	if !stored {
		return nil, errors.New("runner lease ended")
	}
	return verified, nil
}

func (h *Handler) handleSubmittedResume(w http.ResponseWriter, r *http.Request) {
	p, _, run, ok := h.aiApplyRunFromPath(w, r)
	if !ok || h.refuseWhileImpersonating(w, r) {
		return
	}
	if run.Status != aiRunSubmitted || run.ResumeSnapshot == nil || run.ResumeSnapshot.UploadedAt == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no submitted résumé on record")
		return
	}
	file, err := h.readResumeSnapshot(r.Context(), p.ID, run)
	if errors.Is(err, jobcontract.ErrFileNotFound) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no submitted résumé on record")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusServiceUnavailable, "résumé file unavailable")
		return
	}
	writeResumeAttachment(w, file)
}

func writeResumeAttachment(w http.ResponseWriter, file *mail.Attachment) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", file.ContentType)
	w.Header().Set("Content-Disposition", "attachment; filename="+strconv.Quote(file.Filename))
	w.Header().Set("Content-Length", strconv.Itoa(len(file.Content)))
	_, _ = w.Write(file.Content)
}
