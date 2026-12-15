package jobs

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestAIApplyJobBoardHostMatchesRegistrableDomains(t *testing.T) {
	boards := []string{
		"linkedin.com", "www.linkedin.com", "uk.linkedin.com",
		"indeed.com", "www.indeed.com", "ca.indeed.com", "smartapply.indeed.com", "indeed.co.uk", "de.indeed.com", "indeed.com.au",
		"glassdoor.com", "www.glassdoor.co.uk", "glassdoor.de", "glassdoor.fr", "glassdoor.com.au", "glassdoor.ca",
		"ziprecruiter.com", "www.ziprecruiter.com", "seek.com.au", "www.seek.co.nz", "xing.com", "www.xing.com", "LinkedIn.COM.",
	}
	for _, host := range boards {
		if !aiApplyJobBoardHost(host) {
			t.Errorf("aiApplyJobBoardHost(%q) = false, want true", host)
		}
	}
	employers := []string{
		"", "linkedin.example.com", "indeed.workable.com", "notlinkedin.com", "linkedin-careers.com",
		"jobs.linkedin.com.evil.io", "boards.greenhouse.io", "jobs.lever.co", "seek.io", "xing.de.example.com",
		"acme.wd5.myworkdayjobs.com", "glassdoorsucks.org",
	}
	for _, host := range employers {
		if aiApplyJobBoardHost(host) {
			t.Errorf("aiApplyJobBoardHost(%q) = true, want false", host)
		}
	}
	if !aiApplyJobBoardURL("https://www.linkedin.com/jobs/view/123?trk=x") || aiApplyJobBoardURL("https://boards.greenhouse.io/acme/jobs/1") {
		t.Fatal("aiApplyJobBoardURL disagrees with the host rule")
	}
}

type jobBoardQueueStore struct {
	*commercialTestStore
	captured string
	possible bool
}

func (s *jobBoardQueueStore) AIApplyApplicationPossiblySubmitted(context.Context, string, string) (bool, error) {
	return s.possible, nil
}

func (s *jobBoardQueueStore) AIApplyCaptureApplyURL(context.Context, string, string) (string, error) {
	return s.captured, nil
}

func newJobBoardQueueStore(app *Application, job *JobDetail) *jobBoardQueueStore {
	return &jobBoardQueueStore{commercialTestStore: &commercialTestStore{
		fakeFeatureStore: &fakeFeatureStore{appByID: app, jobDetail: job},
		applicantProfile: &ApplicantProfile{FullName: "Ada", Email: "ada@example.com"},
	}}
}

func TestQueueResolvesJobBoardLinkToEmployerOrSkips(t *testing.T) {
	const greenhouse = "https://boards.greenhouse.io/acme/jobs/42"
	cases := []struct {
		name     string
		app      Application
		job      *JobDetail
		captured string
		wantURL  string
	}{
		{
			name:     "linkedin capture with employer link",
			app:      Application{SourceURL: "https://www.linkedin.com/jobs/view/1"},
			captured: greenhouse,
			wantURL:  greenhouse,
		},
		{
			name:    "board job apply url, employer page tracked",
			app:     Application{JobID: testJobID, SourceURL: greenhouse},
			job:     &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active", ApplyURL: "https://uk.indeed.com/viewjob?jk=1"}},
			wantURL: greenhouse,
		},
		{
			name:     "board employer link is still a board",
			app:      Application{SourceURL: "https://smartapply.indeed.com/apply/1"},
			captured: "https://www.glassdoor.co.uk/job-listing/1",
		},
		{
			name: "only a board link",
			app:  Application{JobID: testJobID},
			job:  &JobDetail{JobSummary: JobSummary{ID: testJobID, Status: "active", ApplyURL: "https://www.ziprecruiter.com/c/Acme/Job/1"}},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			app := tc.app
			app.ID, app.Status, app.KitReady, app.JobTitle = testAppID, "saved", true, "Engineer"
			store := newJobBoardQueueStore(&app, tc.job)
			store.captured = tc.captured
			p := proProfile()
			h := newTestHandler(store, fakeAuth{p: p}, nil, nil, nil, nil)
			_, created, skip, err := h.queueAIApplyForApplication(context.Background(), store, p, app.ID, "manual", nil)
			if err != nil {
				t.Fatal(err)
			}
			if tc.wantURL == "" {
				if skip == nil || skip.Reason != aiApplySkipJobBoard || created || len(store.reservedRuns) != 0 {
					t.Fatalf("skip=%+v created=%v reserved=%+v, want job-board skip and no credit reserved", skip, created, store.reservedRuns)
				}
				return
			}
			if skip != nil || len(store.reservedRuns) != 1 {
				t.Fatalf("skip=%+v reserved=%+v, want one reservation", skip, store.reservedRuns)
			}
			if got := store.reservedRuns[0]; got.ApplyURL != tc.wantURL || got.ATSProvider != "greenhouse" {
				t.Fatalf("reserved %q (%s), want %q on greenhouse", got.ApplyURL, got.ATSProvider, tc.wantURL)
			}
		})
	}
}

// importQueueStore records the capture's applyUrl the way the repository's
// capture_payload does.
type importQueueStore struct {
	*e2ePipelineStore
	captured string
}

func (s *importQueueStore) UpsertExtensionCapture(ctx context.Context, profileID string, in ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error) {
	var payload struct {
		ApplyURL string `json:"applyUrl"`
	}
	_ = json.Unmarshal(in.CapturePayload, &payload)
	s.captured = payload.ApplyURL
	return s.e2ePipelineStore.UpsertExtensionCapture(ctx, profileID, in)
}

func (s *importQueueStore) AIApplyApplicationPossiblySubmitted(context.Context, string, string) (bool, error) {
	return false, nil
}

func (s *importQueueStore) AIApplyCaptureApplyURL(context.Context, string, string) (string, error) {
	return s.captured, nil
}

func TestImportAndQueueNeverQueuesAJobBoardPage(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	const token = "ljx_job_board_import"
	for _, tc := range []struct {
		name, applyURL, wantRunURL string
	}{
		{name: "employer link", applyURL: "https://jobs.lever.co/acme/abc", wantRunURL: "https://jobs.lever.co/acme/abc"},
		{name: "easy apply only"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := proProfile()
			store := &importQueueStore{e2ePipelineStore: newE2EPipelineStore(p.ID, token)}
			h := newTestHandler(store, fakeAuth{p: p}, nil, personalAIStore{p: p}, nil, nil)
			mux := http.NewServeMux()
			h.Register(mux)
			body, _ := json.Marshal(map[string]any{
				"url": "https://www.linkedin.com/jobs/view/4012345678", "ats": "linkedin",
				"title": "Backend Engineer", "company": "Acme", "applyUrl": tc.applyURL,
			})
			req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/import-and-queue", bytes.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+token)
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("import-and-queue = %d: %s", rec.Code, rec.Body.String())
			}
			var out struct {
				Queued  bool         `json:"queued"`
				Run     *AIApplyRun  `json:"run"`
				Skipped *aiApplySkip `json:"skipped"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
				t.Fatal(err)
			}
			if tc.wantRunURL == "" {
				if out.Queued || out.Skipped == nil || out.Skipped.Reason != aiApplySkipJobBoard || len(store.runs) != 0 {
					t.Fatalf("easy-apply-only import queued: %s", rec.Body.String())
				}
				return
			}
			if !out.Queued || out.Run == nil || out.Run.ApplyURL != tc.wantRunURL {
				t.Fatalf("import queued %s, want run on %s", rec.Body.String(), tc.wantRunURL)
			}
		})
	}
}

type jobBoardClaimStore struct {
	*commercialTestStore
	claims        []*AIApplyRun
	finished      []string
	notifications []string
}

func (s *jobBoardClaimStore) EnableApplyInbox(context.Context, string, string) (ApplicantProfile, error) {
	return ApplicantProfile{FullName: "Ada Lovelace", ApplyInboxEnabled: true, ApplyInboxAddress: "ada@careers.linearbits.com"}, nil
}

func (s *jobBoardClaimStore) ClaimAIApplyRun(context.Context, string, string, time.Duration, int) (*AIApplyRun, error) {
	if len(s.claims) == 0 {
		return nil, nil
	}
	run := s.claims[0]
	s.claims = s.claims[1:]
	return run, nil
}

func (s *jobBoardClaimStore) FinishAIApplyRun(_ context.Context, _, id, status, reason, _ string, _ bool, _ []string, _ string) (*AIApplyRun, error) {
	s.finished = append(s.finished, id+" "+status+" "+reason)
	return &AIApplyRun{ID: id, Status: status, Reason: reason}, nil
}

func (s *jobBoardClaimStore) CreateNotification(_ context.Context, _, _, title, body string, _, _ *string) (Notification, error) {
	s.notifications = append(s.notifications, title+": "+body)
	return Notification{}, nil
}

// captureSlog routes slog (and so telemetry.Event) into a buffer for one
// test.
func captureSlog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(&buf, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	return &buf
}

func TestRunnerClaimHandsBackJobBoardRunsAndContinues(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	const (
		token      = "ljx_claim_job_board"
		boardRunID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab1"
		nextRunID  = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaab2"
	)
	p := proProfile()
	store := &jobBoardClaimStore{
		commercialTestStore: &commercialTestStore{
			fakeFeatureStore: &fakeFeatureStore{appByID: &Application{ID: testAppID, Status: "saved", JobTitle: "Engineer", JobCompany: "Acme"}},
			extTokenHash:     extensionTokenHash(token),
			aiSettings:       AIApplySettings{Enabled: true, Mode: "manual"},
		},
		claims: []*AIApplyRun{
			{ID: boardRunID, ApplicationID: testAppID, Status: aiRunRunning, JobTitle: "Engineer", ApplyURL: "https://www.linkedin.com/jobs/view/1"},
			{ID: nextRunID, ApplicationID: testAppID, Status: aiRunRunning, JobTitle: "Engineer", ApplyURL: "https://boards.greenhouse.io/acme/jobs/1",
				ATSProvider: "greenhouse", SiteKey: "greenhouse:boards.greenhouse.io/acme"},
		},
	}
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	configureHealthyApplyInbox(h)
	mux := http.NewServeMux()
	h.Register(mux)
	logs := captureSlog(t)

	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/claim", strings.NewReader(`{"runnerId":"runner-1"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("claim = %d: %s", rec.Code, rec.Body.String())
	}
	var out struct {
		Run    AIApplyRun   `json:"run"`
		Packet runnerPacket `json:"packet"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if out.Run.ID != nextRunID || out.Packet.Job.ApplyURL != "https://boards.greenhouse.io/acme/jobs/1" {
		t.Fatalf("claim handed out %s (%s), want the employer run", out.Run.ID, out.Packet.Job.ApplyURL)
	}
	if len(store.finished) != 1 || store.finished[0] != boardRunID+" canceled job-board" {
		t.Fatalf("finished = %v, want the board run handed back as canceled/job-board", store.finished)
	}
	if len(store.notifications) != 1 || strings.Contains(store.notifications[0], "may already") {
		t.Fatalf("notifications = %v", store.notifications)
	}
	logged := logs.String()
	if !strings.Contains(logged, `"event":"ai_apply.password.handout"`) || !strings.Contains(logged, `"source":"generated"`) {
		t.Fatalf("claim did not audit the password hand-out: %s", logged)
	}
	if out.Packet.Account.Password == "" || strings.Contains(logged, out.Packet.Account.Password) {
		t.Fatal("hand-out audit must name the site, never the password")
	}
}
