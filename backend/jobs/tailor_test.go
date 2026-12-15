package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestBuildTailorFocusMissingFirst(t *testing.T) {
	focus := buildTailorFocus("Staff Go Engineer", []string{"go", "postgres"}, []string{"kubernetes"})
	// Title present, missing skills before matched so reorder surfaces the gap.
	if !strings.HasPrefix(focus, "Staff Go Engineer") {
		t.Errorf("title should lead the focus: %q", focus)
	}
	if strings.Index(focus, "kubernetes") > strings.Index(focus, "go") {
		t.Errorf("missing skills should precede matched: %q", focus)
	}
}

// --- handler wiring test ---

type fakeResumeSource struct {
	mapping     json.RawMessage
	createErr   error
	created     int
	createdMode string
}

func (f *fakeResumeSource) ResumeMappingForOwner(ctx context.Context, resumeID, ownerID string) (json.RawMessage, bool, error) {
	return f.mapping, true, nil
}
func (f *fakeResumeSource) ResumeMappingForVariant(ctx context.Context, variantID, ownerID string) (json.RawMessage, bool, error) {
	return f.mapping, true, nil
}
func (f *fakeResumeSource) ResumeVariantOwnedBy(ctx context.Context, variantID, ownerID string) (bool, error) {
	return true, nil
}
func (f *fakeResumeSource) LatestResumeIDForOwner(ctx context.Context, ownerID string) (string, bool, error) {
	return "r1", true, nil
}
func (f *fakeResumeSource) ResumeFileForOwner(ctx context.Context, resumeID, ownerID string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}
func (f *fakeResumeSource) ResumeFileForVariant(ctx context.Context, variantID, ownerID string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}
func (f *fakeResumeSource) ResumeDocumentForVariant(ctx context.Context, variantID, ownerID, format string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}
func (f *fakeResumeSource) CreateResumeVariantForJob(ctx context.Context, resumeID, ownerID, label, focus, targetRole, mode string, mapping json.RawMessage, jobID, jobTitle, jobCompany string) (string, error) {
	f.created++
	f.createdMode = mode
	if f.createErr != nil {
		return "", f.createErr
	}
	return "variant-123", nil
}

// fakeAuthAllowing returns a profile.Authenticator that resolves any request to a
// signed-in profile with the given id.
func fakeAuthAllowing(id string) profile.Authenticator {
	return allowAuth{id: id}
}

type allowAuth struct{ id string }

func (a allowAuth) ProfileFromRequest(ctx context.Context, r *http.Request) (*profile.Profile, int, string) {
	return &profile.Profile{ID: a.id}, 0, ""
}

func (a allowAuth) SessionsEnabled() bool { return true }
