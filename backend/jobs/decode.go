package jobs

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// maxJSONBodyBytes bounds every JSON request body decoded through
// decodeJSONBody. Endpoints with their own tighter bounds (extension API,
// ATS scorer, interview questions) keep them.
const maxJSONBodyBytes = 1 << 20 // 1 MiB

// decodeOptionalJSONBody is decodeJSONBody for a body the client may leave
// out: no body at all leaves dst as it is.
func decodeOptionalJSONBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	if r.Body == nil || r.ContentLength == 0 {
		return true
	}
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)).Decode(dst)
	switch {
	case err == nil, errors.Is(err, io.EOF):
		return true
	case errors.As(err, new(*http.MaxBytesError)):
		httputil.WriteErr(w, http.StatusRequestEntityTooLarge, "request too large")
	default:
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
	}
	return false
}

// decodeJSONBody decodes r.Body into dst with a hard size bound. On failure it
// writes the error response itself (413 when the body exceeds the bound, 400
// otherwise) and returns false, so callers can simply return.
func decodeJSONBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)).Decode(dst); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			httputil.WriteErr(w, http.StatusRequestEntityTooLarge, "request too large")
			return false
		}
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return false
	}
	return true
}
