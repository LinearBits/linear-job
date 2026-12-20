package jobs

import (
	"encoding/json"
	"testing"
)

func TestEmployerWebsiteAcceptsOnlyTheEmployersOwnSite(t *testing.T) {
	for raw, want := range map[string]string{
		"https://www.acme.com/careers?x=1":      "https://www.acme.com/",
		"acme.io":                               "https://acme.io/",
		"https://www.linkedin.com/company/acme": "",
		"https://boards.greenhouse.io/acme":     "",
		"https://uk.indeed.com/cmp/acme":        "",
		"https://x.com/acme":                    "",
		"javascript:alert(1)":                   "",
		"http://127.0.0.1/":                     "",
		"localhost":                             "",
		"":                                      "",
	} {
		if got := employerWebsite(raw); got != want {
			t.Errorf("employerWebsite(%q) = %q, want %q", raw, got, want)
		}
	}
}

func TestCaptureCompanyFallbackNeverNamesAJobBoard(t *testing.T) {
	if got := captureCompanyFallback("https://www.indeed.com/viewjob?jk=1"); got != "" {
		t.Fatalf("job board became the company: %q", got)
	}
	if got := captureCompanyFallback("https://careers.acme.com/jobs/1"); got != "careers.acme.com" {
		t.Fatalf("careers site = %q", got)
	}
}

func TestResumeHasEvidence(t *testing.T) {
	for _, empty := range []string{``, `{}`, `{"skills":[],"experience":[]}`} {
		if resumeHasEvidence(json.RawMessage(empty)) {
			t.Errorf("%q should not be scored", empty)
		}
	}
	if !resumeHasEvidence(json.RawMessage(`{"skills":[{"name":"Go"}]}`)) {
		t.Error("a résumé with a skill should be scored")
	}
}

func TestCapturedPostedAt(t *testing.T) {
	if at := capturedPostedAt("2026-01-12"); at == nil || at.Format("2006-01-02") != "2026-01-12" {
		t.Fatalf("plain date = %v", at)
	}
	for _, raw := range []string{"", "last week", "2999-01-01"} {
		if at := capturedPostedAt(raw); at != nil {
			t.Errorf("%q = %v, want nil", raw, at)
		}
	}
}
