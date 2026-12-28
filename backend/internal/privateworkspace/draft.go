package privateworkspace

import (
	"encoding/json"
	"io"
	"mime"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// MaxTrackerChanges bounds the unencrypted JSON cell-edit payload size.
const MaxTrackerChanges = 256 << 10

// The browser keeps a sealed set of cell edits. The server never persists
// drafts, returns encryption keys or accepts a storage path from the browser.
// Recheck the live manifest and the administrator on both operations.
func (ws *Workspace) draft(open bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		admin := ws.administrator(r)
		id := r.PathValue("id")
		if admin == "" || !workspaceID.MatchString(id) {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
		if contentType != "application/json" {
			httputil.WriteErrForRequest(w, r, http.StatusUnsupportedMediaType, "", "expected JSON")
			return
		}
		var request struct {
			Changes json.RawMessage `json:"changes"`
			Sealed  []byte          `json:"sealed"`
		}
		// Leave space for the base64 envelope and authentication tag.
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2*MaxTrackerChanges))
		if err != nil || json.Unmarshal(body, &request) != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid tracker draft")
			return
		}
		size := len(request.Sealed) - ws.drafts.Overhead()
		validEnvelope := len(request.Changes) == 0 && size >= 2 && size <= MaxTrackerChanges
		validChanges := len(request.Sealed) == 0 && len(request.Changes) > 0 &&
			len(request.Changes) <= MaxTrackerChanges && request.Changes[0] == '['
		if (open && !validEnvelope) || (!open && !validChanges) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid tracker draft")
			return
		}
		_, index, ok := ws.readIndex(r.Context())
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "private workspace unavailable")
			return
		}
		file, found := index[id]
		if !found || file.Role != "tracker" {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		// Both archive identifiers have fixed lengths. Even a different
		// administrator with a reassigned email cannot open an old draft.
		aad := []byte(file.ID + file.SHA256 + admin)
		if open {
			changes, err := ws.drafts.Open(nil, nil, request.Sealed, aad)
			if err != nil {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid tracker draft")
				return
			}
			httputil.WriteJSON(w, http.StatusOK, map[string]json.RawMessage{"changes": changes})
			return
		}
		sealed := ws.drafts.Seal(nil, nil, request.Changes, aad) //nolint:gosec // G407: NewGCMWithRandomNonce generates a random nonce when nil.
		httputil.WriteJSON(w, http.StatusOK, map[string][]byte{"sealed": sealed})
	}
}
