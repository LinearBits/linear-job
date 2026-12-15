package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

// kitResumes is a résumé source without variant storage, so the kit skips the
// tailored copy and keeps the résumé as it is.
type kitResumes struct{}

func (kitResumes) ResumeMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return json.RawMessage(`{"contact":{"name":"Ada King"},"summary":"Backend engineer.","skills":[{"name":"Go"}],"experience":[{"company":"Acme","role":"Engineer","bullets":[{"text":"Built Go services."}]}]}`), true, nil
}
func (kitResumes) ResumeMappingForVariant(context.Context, string, string) (json.RawMessage, bool, error) {
	return nil, false, nil
}
func (kitResumes) ResumeVariantOwnedBy(context.Context, string, string) (bool, error) {
	return false, nil
}
func (kitResumes) LatestResumeIDForOwner(context.Context, string) (string, bool, error) {
	return "", false, nil
}
func (kitResumes) ResumeFileForOwner(context.Context, string, string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}
func (kitResumes) ResumeFileForVariant(context.Context, string, string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}
func (kitResumes) ResumeDocumentForVariant(context.Context, string, string, string) (string, string, []byte, bool, error) {
	return "", "", nil, false, nil
}

func TestPastedJobKitAndFollowUp(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into public.profiles (id, display_name) values ($1::uuid, 'Ada King')`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = pool.Exec(context.Background(), `delete from public.profiles where id = $1::uuid`, profileID)
	}()
	p := &profile.Profile{ID: profileID, DisplayName: "Ada King"}
	repo := NewRepository(db)
	h := NewHandler(repo, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	call := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, bytes.NewBufferString(body)))
		return rec
	}
	resumeID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into linear_job.resumes (id, owner_profile_id, title) values ($1::uuid, $2::uuid, 'Kit résumé')`, resumeID, profileID); err != nil {
		t.Fatal(err)
	}
	posting := "Senior Backend Engineer at Globex\nLocation: Remote, US\n\nYou will build Go services and Postgres data pipelines for our payments platform. " +
		strings.Repeat("We value ownership and clear writing. ", 4)
	payload, _ := json.Marshal(map[string]string{"resumeId": resumeID, "jobDescription": posting, "instructions": "Stress payments work."})

	rec := call(http.MethodPost, "/api/jobs/kits", string(payload))
	if rec.Code != http.StatusCreated {
		t.Fatalf("create kit = %d %s", rec.Code, rec.Body)
	}
	var created struct {
		Kit      Kit      `json:"kit"`
		Warnings []string `json:"warnings"`
		UsedAI   bool     `json:"usedAi"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	k := created.Kit
	if k.JobTitle != "Senior Backend Engineer" || k.Company != "Globex" || k.Location != "Remote, US" || k.Status != "saved" {
		t.Fatalf("kit header = %+v", k)
	}
	if created.UsedAI || len(created.Warnings) == 0 {
		t.Fatalf("no-AI kit should warn: %+v", created)
	}
	if k.CoverLetter == nil || k.CoverLetter.Source != "manual" || !strings.Contains(k.CoverLetter.Body, "Globex") {
		t.Fatalf("cover letter = %+v", k.CoverLetter)
	}
	if k.FollowUp == nil || !strings.Contains(k.FollowUp.Subject, "Senior Backend Engineer") || k.FollowUp.UsedAI {
		t.Fatalf("follow-up = %+v", k.FollowUp)
	}
	if k.ResumeID != resumeID || k.JobDescription == "" || k.Instructions != "Stress payments work." {
		t.Fatalf("kit detail = %+v", k)
	}

	// The kit is a tracked application, listed among kits.
	app, err := repo.GetApplication(ctx, k.ApplicationID, profileID)
	if err != nil || app == nil || !app.KitReady || app.CoverLetterID == nil {
		t.Fatalf("application = %+v, %v", app, err)
	}
	var listed struct {
		Kits []Kit `json:"kits"`
	}
	rec = call(http.MethodGet, "/api/jobs/kits", "")
	if err := json.Unmarshal(rec.Body.Bytes(), &listed); err != nil || len(listed.Kits) != 1 || listed.Kits[0].JobDescription != "" {
		t.Fatalf("list = %s", rec.Body)
	}
	if rec = call(http.MethodGet, "/api/jobs/kits/"+uuid.NewString(), ""); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown kit = %d", rec.Code)
	}

	// A posting with no readable company asks for one.
	vague, _ := json.Marshal(map[string]string{"resumeId": resumeID, "jobDescription": strings.Repeat("We want a curious engineer who ships. ", 4)})
	if rec = call(http.MethodPost, "/api/jobs/kits", string(vague)); rec.Code != http.StatusBadRequest {
		t.Fatalf("vague posting = %d %s", rec.Code, rec.Body)
	}
	if rec = call(http.MethodPost, "/api/jobs/kits", `{"resumeId":"`+resumeID+`","jobDescription":"too short"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("short posting = %d", rec.Code)
	}

	// Follow-up for an application already applied to, from its history.
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_applications set status = 'applied', applied_at = now() - interval '9 days' where id = $1::uuid`, k.ApplicationID); err != nil {
		t.Fatal(err)
	}
	rec = call(http.MethodPost, "/api/jobs/applications/"+k.ApplicationID+"/follow-up-draft", `{"notes":"Keep it short."}`)
	var drafted struct {
		FollowUp FollowUpDraft `json:"followUp"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &drafted) != nil || !strings.Contains(drafted.FollowUp.Body, "Ada King") {
		t.Fatalf("follow-up draft = %d %s", rec.Code, rec.Body)
	}
	if rec = call(http.MethodPost, "/api/jobs/applications/"+uuid.NewString()+"/follow-up-draft", ""); rec.Code != http.StatusNotFound {
		t.Fatalf("other application = %d", rec.Code)
	}
}
