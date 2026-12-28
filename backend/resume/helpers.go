package resume

import (
	"errors"
	"net/http"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"
)

// writeJSONBodyErr answers a body that would not decode: 413 when it ran past
// its http.MaxBytesReader, 400 with msg otherwise.
func writeJSONBodyErr(w http.ResponseWriter, r *http.Request, err error, msg string) {
	if errors.As(err, new(*http.MaxBytesError)) {
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "request_too_large", "request too large")
		return
	}
	httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_json", msg)
}

func optionalBool(v *bool) pgtype.Bool {
	if v == nil {
		return pgtype.Bool{Valid: false}
	}
	return pgtype.Bool{Bool: *v, Valid: true}
}
