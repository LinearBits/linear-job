package jobs

import (
	"context"
	"net/http"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// AdminAuditor writes one operator action to Pad's admin audit log.
type AdminAuditor func(ctx context.Context, actor *profile.Profile, r *http.Request, action, recordID, summary string)

// SetAdminAuditor wires the audit log; without one, operator writes go unrecorded.
func (h *Handler) SetAdminAuditor(a AdminAuditor) { h.auditor = a }

// audited wraps an operator write so every successful answer leaves an audit
// row naming the operator, the action, and the record it touched (the path
// value named by idParam). Refused and failed requests change nothing and are
// not recorded.
func (h *Handler) audited(action, idParam string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		rec := &auditStatusWriter{ResponseWriter: w, status: http.StatusOK}
		next(rec, r)
		if h.auditor == nil || rec.status < 200 || rec.status >= 300 {
			return
		}
		actor, code, _ := h.auth.ProfileFromRequest(r.Context(), r)
		if code != 0 || actor == nil {
			return
		}
		recordID := ""
		if idParam != "" {
			recordID = r.PathValue(idParam)
		}
		h.auditor(r.Context(), actor, r, action, recordID, r.Method+" "+r.URL.Path)
	}
}

type auditStatusWriter struct {
	http.ResponseWriter
	status      int
	wroteHeader bool
}

func (w *auditStatusWriter) WriteHeader(status int) {
	if !w.wroteHeader {
		w.status = status
		w.wroteHeader = true
	}
	w.ResponseWriter.WriteHeader(status)
}

func (w *auditStatusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
