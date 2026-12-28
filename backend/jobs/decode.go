package jobs

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/pgtext"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// maxJSONBodyBytes bounds every JSON request body decoded through
// decodeJSONBody. Endpoints with their own tighter bounds (extension API,
// ATS scorer, interview questions) keep them.
const maxJSONBodyBytes = 1 << 20 // 1 MiB

// decodeStorableJSON decodes one JSON value into dst without the NUL and lone
// surrogate escapes PostgreSQL refuses: a pasted "\u0000" would otherwise fail
// the insert and answer 500.
func decodeStorableJSON(body io.Reader, dst any) error {
	var raw json.RawMessage
	if err := json.NewDecoder(body).Decode(&raw); err != nil {
		return err
	}
	storable, err := pgtext.JSONB(raw)
	if err != nil {
		return err
	}
	return json.Unmarshal(storable, dst)
}

// decodeOptionalJSONBody is decodeJSONBody for a body the client may leave
// out: no body at all leaves dst as it is.
func decodeOptionalJSONBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	if r.Body == nil || r.ContentLength == 0 {
		return true
	}
	err := decodeStorableJSON(http.MaxBytesReader(w, r.Body, maxJSONBodyBytes), dst)
	if err == nil || errors.Is(err, io.EOF) {
		return true
	}
	writeJSONBodyErr(w, r, err)
	return false
}

// writeJSONBodyErr answers a body that would not decode: 413 when it ran past
// its http.MaxBytesReader, 400 otherwise.
func writeJSONBodyErr(w http.ResponseWriter, r *http.Request, err error) {
	if errors.As(err, new(*http.MaxBytesError)) {
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "request_too_large", "request too large")
		return
	}
	httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_json", "invalid json")
}

// decodeJSONBody decodes r.Body into dst with a hard size bound. On failure it
// writes the error response itself (413 when the body exceeds the bound, 400
// otherwise) and returns false, so callers can simply return.
func decodeJSONBody(w http.ResponseWriter, r *http.Request, dst any) bool {
	if err := decodeStorableJSON(http.MaxBytesReader(w, r.Body, maxJSONBodyBytes), dst); err != nil {
		writeJSONBodyErr(w, r, err)
		return false
	}
	return true
}
