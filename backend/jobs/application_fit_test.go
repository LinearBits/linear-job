package jobs

import (
	"context"
	"encoding/json"
	"slices"
	"testing"
)

type selectedFitResumeSource struct {
	*fakeExtensionResumeLookup
	variantReads int
}

func (s *selectedFitResumeSource) ResumeVariantMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	s.variantReads++
	return json.RawMessage(`{"skills":[{"name":"Kubernetes"}]}`), true, nil
}

func TestApplicationFitsRespectEachSelectedVersion(t *testing.T) {
	base, variant := "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
	source := &selectedFitResumeSource{fakeExtensionResumeLookup: &fakeExtensionResumeLookup{
		resumeID: base, mapping: json.RawMessage(`{"skills":[{"name":"Go"}]}`),
	}}
	h := &Handler{resumes: source}
	apps := []Application{
		{ResumeID: &base, CapturedDescription: "Required: Go and Kubernetes"},
		{ResumeID: &base, ResumeVariantID: &variant, CapturedDescription: "Required: Go and Kubernetes"},
		{ResumeID: &base, ResumeVariantID: &variant, CapturedDescription: "Kubernetes experience"},
		{ResumeID: &variant, CapturedDescription: "Kubernetes experience"},
	}
	h.attachApplicationFits(context.Background(), proProfile().ID, appPointers(apps))
	if source.variantReads != 1 || apps[0].Fit == nil || apps[1].Fit == nil ||
		!slices.Contains(apps[0].Fit.MatchedSkills, "go") || !slices.Contains(apps[1].Fit.MatchedSkills, "kubernetes") ||
		apps[2].Fit == nil || apps[3].Fit != nil {
		t.Fatalf("unexpected fits: %v %v %v %v, variant reads %d", apps[0].Fit, apps[1].Fit, apps[2].Fit, apps[3].Fit, source.variantReads)
	}
}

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
