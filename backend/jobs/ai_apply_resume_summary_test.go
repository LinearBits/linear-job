package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

type draftResumeSource struct {
	*stubResumeSource
	ownerIDs   []string
	variantIDs []string
	lookupErr  error
}

func (s *draftResumeSource) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	s.ownerIDs = append(s.ownerIDs, resumeID)
	if s.lookupErr != nil {
		return nil, false, s.lookupErr
	}
	return json.RawMessage(`{"resume":"` + resumeID + `"}`), true, nil
}

func (s *draftResumeSource) ResumeMappingForVariant(_ context.Context, variantID, _ string) (json.RawMessage, bool, error) {
	s.variantIDs = append(s.variantIDs, variantID)
	if s.lookupErr != nil {
		return nil, false, s.lookupErr
	}
	return json.RawMessage(`{"variant":"` + variantID + `"}`), true, nil
}

func TestRunnerResumeSummaryUsesApplicationSelection(t *testing.T) {
	ctx := context.Background()
	for _, tc := range []struct {
		name        string
		app         *Application
		want        string
		wantOwner   string
		wantVariant string
		wantLatest  bool
		lookupErr   error
	}{
		{"variant takes priority", &Application{ResumeID: strPtr("base"), ResumeVariantID: strPtr("tailored")}, `{"variant":"tailored"}`, "", "tailored", false, nil},
		{"linked résumé", &Application{ResumeID: strPtr("linked")}, `{"resume":"linked"}`, "linked", "", false, nil},
		{"latest only without selection", &Application{}, `{"resume":"newest"}`, "newest", "", true, nil},
		{"missing application", nil, `{"resume":"newest"}`, "newest", "", true, nil},
		{"variant lookup fails closed", &Application{ResumeID: strPtr("base"), ResumeVariantID: strPtr("tailored")}, "", "", "tailored", false, errors.New("unavailable")},
		{"linked lookup fails closed", &Application{ResumeID: strPtr("linked")}, "", "linked", "", false, errors.New("unavailable")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			src := &draftResumeSource{stubResumeSource: &stubResumeSource{latestID: "newest", latestFound: true}, lookupErr: tc.lookupErr}
			h := &Handler{resumes: src}
			if got := h.runnerResumeSummary(ctx, "candidate", tc.app); got != tc.want {
				t.Fatalf("summary = %q, want %q", got, tc.want)
			}
			if src.latestCalled != tc.wantLatest {
				t.Fatalf("latest lookup = %v, want %v", src.latestCalled, tc.wantLatest)
			}
			if got := firstOrEmpty(src.ownerIDs); got != tc.wantOwner || len(src.ownerIDs) > 1 {
				t.Fatalf("owner lookups = %v, want %q", src.ownerIDs, tc.wantOwner)
			}
			if got := firstOrEmpty(src.variantIDs); got != tc.wantVariant || len(src.variantIDs) > 1 {
				t.Fatalf("variant lookups = %v, want %q", src.variantIDs, tc.wantVariant)
			}
		})
	}
}

func firstOrEmpty(values []string) string {
	if len(values) == 0 {
		return ""
	}
	return values[0]
}
