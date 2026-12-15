package jobs

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/jobs/ingest"
)

// A refused merge gives the operator its reason with the right status; an
// unexpected failure never shows them the raw database error.
func TestDedupeErrorsAreMappedNotEchoed(t *testing.T) {
	for _, tc := range []struct {
		err  error
		code int
		body string
	}{
		{ingest.ErrJobNotFound, http.StatusNotFound, "job not found"},
		{ingest.ErrCompanyNotFound, http.StatusNotFound, "company not found"},
		{ingest.ErrEmployerCatalogCompany, http.StatusConflict, "employer"},
		{&ingest.RefusedChange{Reason: "invalid winnerId"}, http.StatusBadRequest, "invalid winnerId"},
		{errors.New(`pq: relation "jobtrace_jobs" at host db.internal`), http.StatusInternalServerError, "the change failed"},
	} {
		rec := httptest.NewRecorder()
		writeDedupeErr(rec, tc.err)
		if rec.Code != tc.code || !strings.Contains(rec.Body.String(), tc.body) || strings.Contains(rec.Body.String(), "db.internal") {
			t.Errorf("%v → %d %s", tc.err, rec.Code, rec.Body.String())
		}
	}
}
