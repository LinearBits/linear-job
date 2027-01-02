package jobs

import (
	"bytes"
	"errors"
	"io"
	"net/http"
	"strconv"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const maxApplicantPhotoBytes = 2 << 20

var photoExtensions = map[string]string{"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}

// sniffPhotoType reads the image type from the bytes, not the request header.
func sniffPhotoType(data []byte) (string, bool) {
	if len(data) >= 12 && bytes.Equal(data[:4], []byte("RIFF")) && bytes.Equal(data[8:12], []byte("WEBP")) {
		return "image/webp", true
	}
	contentType := http.DetectContentType(data)
	_, ok := photoExtensions[contentType]
	return contentType, ok
}

func (h *Handler) photoStore(w http.ResponseWriter, r *http.Request) (applicantPhotoStore, bool) {
	store := h.storesView().applicantPhotoStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "photo storage not available")
	}
	return store, ok
}

func (h *Handler) handleGetApplicantPhoto(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if state, ok := h.auth.(impersonationState); ok && state.IsImpersonating(r.Context()) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "hidden while impersonating")
		return
	}
	store, ok := h.photoStore(w, r)
	if !ok {
		return
	}
	contentType, data, found, err := store.GetApplicantPhoto(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no photo")
		return
	}
	writePhoto(w, contentType, data)
}

func (h *Handler) handlePutApplicantPhoto(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.photoStore(w, r)
	if !ok {
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxApplicantPhotoBytes))
	var tooLarge *http.MaxBytesError
	if errors.As(err, &tooLarge) {
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "Use an image of 2 MB or less.")
		return
	}
	if err != nil || len(data) == 0 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Pick a photo to upload.")
		return
	}
	contentType, ok := sniffPhotoType(data)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusUnsupportedMediaType, "", "Use a JPEG, PNG or WebP image.")
		return
	}
	if err := store.PutApplicantPhoto(r.Context(), p.ID, contentType, data); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"hasPhoto": true, "contentType": contentType})
}

func (h *Handler) handleDeleteApplicantPhoto(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.photoStore(w, r)
	if !ok {
		return
	}
	if err := store.DeleteApplicantPhoto(r.Context(), p.ID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// handleRunnerPhoto hands the leased runner the candidate's photo for a form
// that asks for one.
func (h *Handler) handleRunnerPhoto(w http.ResponseWriter, r *http.Request) {
	profileID, runStore, ok := h.runnerContext(w, r)
	if !ok {
		return
	}
	run, ok := h.runnerRun(w, r, runStore, profileID)
	if !ok {
		return
	}
	if !runnerHoldsActiveLease(w, r, run, r.Header.Get("X-AI-Apply-Runner-Id")) {
		return
	}
	store, ok := h.photoStore(w, r)
	if !ok {
		return
	}
	contentType, data, found, err := store.GetApplicantPhoto(r.Context(), profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no photo on record")
		return
	}
	w.Header().Set("Content-Disposition", "attachment; filename="+strconv.Quote("Photo."+photoExtensions[contentType]))
	writePhoto(w, contentType, data)
}

func writePhoto(w http.ResponseWriter, contentType string, data []byte) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Length", strconv.Itoa(len(data)))
	_, _ = w.Write(data)
}
