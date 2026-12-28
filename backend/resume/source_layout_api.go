package resume

import (
	"context"
	"io"
	"log/slog"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// handleGetResumeSourceLayout reads the stored original's design for the
// studio's "how we read your file" view: every line with its role, the fonts,
// colours and headings, and the presentation the "original" template uses.
// Owner only, like the source download it reads from.
func (h *Handler) handleGetResumeSourceLayout(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	filename, contentType, data, found, err := h.resumeSourceBytes(ctx, r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if len(data) > maxSourceLayoutBytes {
		httputil.WriteJSON(w, http.StatusUnprocessableEntity, map[string]string{
			"error": "This file is too large to show its layout.", "code": "layout_too_large",
		})
		return
	}
	layout, err := AnalyzeSourceLayout(filename, contentType, data)
	if err != nil {
		slog.DebugContext(r.Context(), "resume: source layout unreadable", "resume", r.PathValue("id"), "err", err)
		httputil.WriteJSON(w, http.StatusUnprocessableEntity, map[string]string{
			"error": "We couldn’t read this file’s layout.", "code": "layout_unreadable",
		})
		return
	}
	if layout == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "no layout for this file type")
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	httputil.WriteJSON(w, http.StatusOK, layout)
}

// resumeSourceBytes loads a résumé's original for its owner: the media-store
// copy first, the database copy otherwise.
func (h *Handler) resumeSourceBytes(ctx context.Context, resumeID, ownerID string) (filename, contentType string, data []byte, found bool, err error) {
	if store, repo, ok := h.originalFiles(); ok {
		if file, lookupErr := repo.ResumeOriginalFileForOwner(ctx, resumeID, ownerID); lookupErr == nil && file != nil && file.StorageKey != "" {
			if body, downloadErr := store.Download(ctx, file.StorageKey); downloadErr == nil {
				stored, readErr := io.ReadAll(io.LimitReader(body, maxSourceLayoutBytes+1))
				body.Close()
				if readErr == nil && len(stored) > 0 {
					return file.FileName, file.ContentType, stored, true, nil
				}
			}
		}
	}
	store, ok := h.repo.(resumeSourceStore)
	if !ok {
		return "", "", nil, false, nil
	}
	return store.ResumeFileForOwner(ctx, resumeID, ownerID)
}
