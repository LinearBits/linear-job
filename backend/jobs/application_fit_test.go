package jobs

import (
	"context"
	"encoding/json"
	"slices"
	"strings"
	"testing"
)

type selectedFitResumeSource struct {
	*fakeExtensionResumeLookup
	baseReads    int
	variantReads int
}

func (s *selectedFitResumeSource) ResumeMappingForOwner(ctx context.Context, id, owner string) (json.RawMessage, bool, error) {
	s.baseReads++
	return s.fakeExtensionResumeLookup.ResumeMappingForOwner(ctx, id, owner)
}

func TestApplicationFitsReuseActiveMapping(t *testing.T) {
	const id = "11111111-1111-1111-1111-111111111111"
	source := &selectedFitResumeSource{fakeExtensionResumeLookup: &fakeExtensionResumeLookup{
		resumeID: id, mapping: matcherTestMapping,
	}}
	store := &extensionTestStore{applicantProfile: ApplicantProfile{
		Extra: json.RawMessage(`{"activeResumeId":"` + id + `"}`),
	}}
	h := &Handler{repo: store, resumes: source}
	apps := []Application{{CapturedDescription: "Go engineer"}, {jobDescription: "PostgreSQL"}}
	h.attachApplicationFits(t.Context(), proProfile().ID, appPointers(apps))
	if source.baseReads != 1 || apps[0].Fit == nil || apps[1].Fit == nil {
		t.Fatalf("expected one read for two scores, got %d reads and %+v", source.baseReads, apps)
	}
}

func TestApplicationFitMatchesFullEvaluation(t *testing.T) {
	matcher := newResumeMatcher(matcherTestMapping)
	for _, job := range matcherTestJobs {
		t.Run(job.ID, func(t *testing.T) {
			job.Department = ""
			for _, text := range []string{job.Description, strings.Repeat(job.Description+" ", 26)} {
				job.Description = strings.TrimSpace(text)
				app := Application{JobTitle: job.Title, CapturedDescription: job.Description}
				scoreApplications(matcher, []*Application{&app})
				want := scoreFit(matcher, job, 0).Result()
				got := app.Fit
				if got == nil || got.Score != want.Score || got.Verdict != want.Verdict ||
					!slices.Equal(got.MatchedSkills, cappedSkills(want.MatchedSkills)) ||
					!slices.Equal(got.MissingSkills, cappedSkills(want.MissingSkills)) {
					t.Fatalf("pipeline fit %+v, full match %+v", got, want)
				}
			}
		})
	}
}

func BenchmarkApplicationFitPage(b *testing.B) {
	matcher := newResumeMatcher(matcherTestMapping)
	apps := make([]Application, 100)
	for i := range apps {
		job := matcherTestJobs[i%len(matcherTestJobs)]
		apps[i] = Application{JobTitle: job.Title, CapturedDescription: job.Description}
	}
	page := appPointers(apps)
	for b.Loop() {
		scoreApplications(matcher, page)
	}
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
