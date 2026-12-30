package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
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
	if _, err := pool.Exec(ctx, `insert into identity.users (id, display_name) values ($1::uuid, 'Ada King')`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, profileID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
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
	if _, err := pool.Exec(ctx, `insert into jobs.resumes (id, owner_profile_id, title) values ($1::uuid, $2::uuid, 'Kit résumé')`, resumeID, profileID); err != nil {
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
	if _, err := pool.Exec(ctx, `update jobs.jobtrace_applications set status = 'applied', applied_at = now() - interval '9 days' where id = $1::uuid`, k.ApplicationID); err != nil {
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

// kitModel is a fake model that answers each prompt with a finished draft once
// draft lets it through.
func kitModel(t *testing.T, draft func(r *http.Request, followUp bool)) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		followUp := strings.Contains(string(raw), "follow-up email from")
		draft(r, followUp)
		content := "Dear Globex team,\n\nI build Go services for payments.\n\nAda King"
		if followUp {
			content = `{"subject":"Following up","body":"Hello, is there an update on next steps? Ada King"}`
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": content}}},
		})
	}))
	t.Cleanup(server.Close)
	t.Setenv("OPENAI_BASE_URL", server.URL)
}

// kitMember is a signed-in member with platform AI, one résumé and a mux.
func kitMember(t *testing.T) (*http.ServeMux, *Repository, string, string) {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	profileID, resumeID := uuid.NewString(), uuid.NewString()
	if _, err := db.Pool().Exec(t.Context(), `insert into identity.users (id, display_name) values ($1::uuid, 'Ada King')`, profileID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	})
	if _, err := db.Pool().Exec(t.Context(), `insert into jobs.resumes (id, owner_profile_id, title) values ($1::uuid, $2::uuid, 'Kit résumé')`, resumeID, profileID); err != nil {
		t.Fatal(err)
	}
	p := proProfile()
	p.ID, p.DisplayName, p.IsAdmin = profileID, "Ada King", true
	repo := NewRepository(db)
	h := NewHandler(repo, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, resumeopenai.NewClientWithKey("platform-test"), nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux, repo, profileID, resumeID
}

func kitRequestBody(resumeID string) string {
	payload, _ := json.Marshal(map[string]string{
		"resumeId": resumeID, "jobTitle": "Backend Engineer", "company": "Globex",
		"jobDescription": strings.Repeat("Build Go services and Postgres pipelines for payments. ", 4),
	})
	return string(payload)
}

func TestKitDraftsLetterAndFollowUpTogether(t *testing.T) {
	const modelTime = 400 * time.Millisecond
	kitModel(t, func(*http.Request, bool) { time.Sleep(modelTime) })
	mux, _, _, resumeID := kitMember(t)
	started := time.Now()
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/kits", strings.NewReader(kitRequestBody(resumeID))))
	took := time.Since(started)
	var created struct {
		Kit Kit `json:"kit"`
	}
	if rec.Code != http.StatusCreated || json.Unmarshal(rec.Body.Bytes(), &created) != nil {
		t.Fatalf("create kit = %d %s", rec.Code, rec.Body)
	}
	if created.Kit.CoverLetter == nil || created.Kit.CoverLetter.Source != "ai" || created.Kit.FollowUp == nil || !created.Kit.FollowUp.UsedAI {
		t.Fatalf("kit drafts = %+v / %+v", created.Kit.CoverLetter, created.Kit.FollowUp)
	}
	t.Logf("kit took %s with two %s drafts", took.Round(time.Millisecond), modelTime)
	if took >= 2*modelTime {
		t.Fatalf("drafts ran one after another: %s", took)
	}
}

func TestCancelledKitRequestStillFinishesTheKit(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	kitModel(t, func(r *http.Request, followUp bool) {
		if !followUp {
			cancel()
		}
		<-r.Context().Done()
	})
	mux, repo, profileID, resumeID := kitMember(t)
	mux.ServeHTTP(httptest.NewRecorder(),
		httptest.NewRequest(http.MethodPost, "/api/jobs/kits", strings.NewReader(kitRequestBody(resumeID))).WithContext(ctx))

	kits, err := repo.ListKits(t.Context(), profileID, 10)
	if err != nil || len(kits) != 1 {
		t.Fatalf("kits = %+v, %v", kits, err)
	}
	if kits[0].CoverLetterID == "" || kits[0].FollowUp == nil || !strings.Contains(kits[0].FollowUp.Body, "Globex") {
		t.Fatalf("cancelled request left half a kit: %+v", kits[0])
	}
}

func TestDeadlineReserveLeavesTimeToAnswer(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	outer, _ := ctx.Deadline()
	reserved, stop := withDeadlineReserve(ctx, 5*time.Second)
	defer stop()
	if got, _ := reserved.Deadline(); !got.Equal(outer.Add(-5 * time.Second)) {
		t.Fatalf("deadline = %s, want 5s before %s", got, outer)
	}
	short, stopShort := withDeadlineReserve(ctx, 40*time.Second)
	defer stopShort()
	if got, _ := short.Deadline(); !got.Equal(outer) {
		t.Fatalf("a budget too short to split moved its deadline to %s", got)
	}
	open, stopOpen := withDeadlineReserve(t.Context(), time.Second)
	defer stopOpen()
	if _, ok := open.Deadline(); ok {
		t.Fatal("a context with no deadline gained one")
	}
}

func TestInParallelRaisesPanicsOnTheCaller(t *testing.T) {
	ran := false
	defer func() {
		if rec := recover(); rec != "boom" || !ran {
			t.Fatalf("recovered %v, other work finished = %v", rec, ran)
		}
	}()
	inParallel(func() { panic("boom") }, func() { ran = true })
}
