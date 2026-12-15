package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type auditCall struct{ actor, action, recordID, summary string }

func auditedTestHandler(calls *[]auditCall) *Handler {
	admin := &profile.Profile{ID: "77777777-7777-7777-7777-777777777777", AdminRole: profile.RoleAdmin}
	h := newTestHandler(nil, fakeAuth{p: admin}, nil, nil, nil, nil)
	h.SetAdminAuditor(func(_ context.Context, actor *profile.Profile, _ *http.Request, action, recordID, summary string) {
		*calls = append(*calls, auditCall{actor.ID, action, recordID, summary})
	})
	return h
}

func TestAuditedRecordsASuccessfulOperatorWrite(t *testing.T) {
	var calls []auditCall
	h := auditedTestHandler(&calls)
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/jobs/admin/moderation/{jobId}/hide", h.audited("jobs.moderation.hide", "jobId", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	mux.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/jobs/admin/moderation/job-1/hide", nil))
	if len(calls) != 1 {
		t.Fatalf("audit calls = %d, want 1", len(calls))
	}
	got := calls[0]
	if got.actor != "77777777-7777-7777-7777-777777777777" || got.action != "jobs.moderation.hide" || got.recordID != "job-1" ||
		got.summary != "POST /api/jobs/admin/moderation/job-1/hide" {
		t.Fatalf("audit = %+v", got)
	}
}

func TestAuditedSkipsRefusedAndFailedWrites(t *testing.T) {
	for _, status := range []int{http.StatusForbidden, http.StatusNotFound, http.StatusInternalServerError} {
		var calls []auditCall
		h := auditedTestHandler(&calls)
		handler := h.audited("jobs.company.delete", "", func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(status)
		})
		handler(httptest.NewRecorder(), httptest.NewRequest(http.MethodDelete, "/api/jobs/companies/x", nil))
		if len(calls) != 0 {
			t.Fatalf("status %d wrote an audit row: %+v", status, calls)
		}
	}
}

func TestCompanyUpdateFromBodyValidatesAnOperatorEdit(t *testing.T) {
	str := func(s string) *string { return &s }
	on := true
	if _, msg := companyUpdateFromBody(nil, nil, nil, nil); msg != "nothing to update" {
		t.Fatalf("empty edit: %q", msg)
	}
	if _, msg := companyUpdateFromBody(str("  "), nil, nil, nil); msg == "" {
		t.Fatal("a blank name must be refused")
	}
	if _, msg := companyUpdateFromBody(nil, str("workday-ish"), nil, nil); msg != "unsupported atsProvider" {
		t.Fatalf("bad provider: %q", msg)
	}
	upd, msg := companyUpdateFromBody(str(" Stripe "), str("greenhouse"), str(" stripe "), &on)
	if msg != "" || *upd.Name != "Stripe" || *upd.BoardToken != "stripe" || *upd.ATSProvider != "greenhouse" || !*upd.PollEnabled {
		t.Fatalf("edit = %+v, msg %q", upd, msg)
	}
	if upd, _ := companyUpdateFromBody(nil, nil, str("acme"), nil); upd.PollEnabled != nil || upd.Name != nil {
		t.Fatalf("token-only edit touched other fields: %+v", upd)
	}
}

// Every operator write under /api/jobs/admin is recorded in the platform audit
// log, including the ones that only reach out (a source probe, a company
// discovery), so a new route cannot skip it.
func TestEveryAdminWriteIsAudited(t *testing.T) {
	route := regexp.MustCompile(`HandleFunc\("(POST|PUT|PATCH|DELETE) (/api/jobs/admin/[^"]*)",\s*([^\n]*)`)
	files, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	seen := 0
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		source, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, match := range route.FindAllStringSubmatch(string(source), -1) {
			seen++
			if !strings.HasPrefix(match[3], "h.audited(") {
				t.Errorf("%s: %s %s is not wrapped in h.audited", file, match[1], match[2])
			}
		}
	}
	if seen == 0 {
		t.Fatal("found no admin write routes; the pattern is stale")
	}
}
