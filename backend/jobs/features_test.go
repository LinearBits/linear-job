package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type fakeFeatureStore struct {
	Store
	jobDetail      *JobDetail
	apps           []Application
	appByID        *Application
	updatedApp     *Application
	insertedEvents []ApplicationEventDTO
	dueReminders   []DueReminderDTO
	staleApps      []StaleApplicationNudgeDTO
	completedRemID string
	offers         []JobOfferDTO
	prepNotes      []InterviewPrepNoteDTO
	funnel         SearchFunnelDTO
}

func (f *fakeFeatureStore) GetJob(_ context.Context, _ string) (*JobDetail, error) {
	return f.jobDetail, nil
}
func (f *fakeFeatureStore) JobVisibleTo(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}
func (f *fakeFeatureStore) ListJobsForMatch(_ context.Context, ids []string) ([]JobMatchData, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	return []JobMatchData{{ID: ids[0], Title: "Backend Go Engineer", CompanyName: "LinearBits"}}, nil
}
func (f *fakeFeatureStore) ListApplications(_ context.Context, _ string, _, _ int, _, _ string) (ApplicationsPage, error) {
	return ApplicationsPage{Applications: f.apps, Total: len(f.apps)}, nil
}
func (f *fakeFeatureStore) ExportApplications(_ context.Context, _, status string, limit int) ([]Application, error) {
	out := []Application{}
	for _, app := range f.apps {
		if (status == "" || app.Status == status) && len(out) < limit {
			out = append(out, app)
		}
	}
	return out, nil
}
func (f *fakeFeatureStore) GetApplication(_ context.Context, _, _ string) (*Application, error) {
	return f.appByID, nil
}
func (f *fakeFeatureStore) ListApplicationsByIDs(_ context.Context, _ string, ids []string) ([]Application, error) {
	if len(f.apps) > 0 {
		want := make(map[string]bool, len(ids))
		for _, id := range ids {
			want[id] = true
		}
		out := make([]Application, 0, len(ids))
		for _, app := range f.apps {
			if want[app.ID] {
				out = append(out, app)
			}
		}
		return out, nil
	}
	if f.appByID != nil {
		out := make([]Application, 0, len(ids))
		for _, id := range ids {
			cp := *f.appByID
			cp.ID = id
			out = append(out, cp)
		}
		return out, nil
	}
	return nil, nil
}
func (f *fakeFeatureStore) CreateApplication(_ context.Context, _ string, jobID, status, title, company string) (*Application, bool, error) {
	a := &Application{ID: "99999999-9999-9999-9999-999999999999", JobID: jobID, Status: status, JobTitle: title, JobCompany: company}
	return a, true, nil
}
func (f *fakeFeatureStore) UpdateApplication(_ context.Context, _, _ string, upd ApplicationUpdate) (*Application, error) {
	if f.updatedApp != nil {
		return f.updatedApp, nil
	}
	st := "interviewing"
	if upd.Status != nil {
		st = *upd.Status
	}
	return &Application{ID: "99999999-9999-9999-9999-999999999999", Status: st}, nil
}

// featurePipelineStore
func (f *fakeFeatureStore) InsertApplicationEvent(_ context.Context, appID, _, kind, fromStatus, toStatus, note string, dueAt *time.Time) (ApplicationEventDTO, error) {
	ev := ApplicationEventDTO{
		ID:            "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
		ApplicationID: appID,
		Kind:          kind,
		FromStatus:    fromStatus,
		ToStatus:      toStatus,
		Note:          note,
		DueAt:         dueAt,
		CreatedAt:     time.Now().UTC(),
	}
	f.insertedEvents = append(f.insertedEvents, ev)
	return ev, nil
}
func (f *fakeFeatureStore) ListApplicationEvents(_ context.Context, _, _ string) ([]ApplicationEventDTO, error) {
	return f.insertedEvents, nil
}
func (f *fakeFeatureStore) CompleteApplicationReminder(_ context.Context, id, _ string) (bool, error) {
	f.completedRemID = id
	return true, nil
}
func (f *fakeFeatureStore) ListDueApplicationReminders(_ context.Context, _ string) ([]DueReminderDTO, error) {
	return f.dueReminders, nil
}
func (f *fakeFeatureStore) ListStaleApplications(_ context.Context, _ string) ([]StaleApplicationNudgeDTO, error) {
	return f.staleApps, nil
}

// featureOffersPrepStore
func (f *fakeFeatureStore) ListJobOffers(_ context.Context, _ string) ([]JobOfferDTO, error) {
	return f.offers, nil
}
func (f *fakeFeatureStore) CreateJobOffer(_ context.Context, _ string, in JobOfferInput) (JobOfferDTO, error) {
	return JobOfferDTO{
		ID:              "ffffffff-ffff-ffff-ffff-ffffffffffff",
		CompanyName:     *in.CompanyName,
		RoleTitle:       *in.RoleTitle,
		Currency:        *in.Currency,
		BaseSalary:      *in.BaseSalary,
		AnnualBonusPct:  *in.AnnualBonusPct,
		SignOnBonus:     *in.SignOnBonus,
		EquityTotal:     *in.EquityTotal,
		EquityVestYears: *in.EquityVestYears,
		BenefitsAnnual:  *in.BenefitsAnnual,
		PTODays:         *in.PTODays,
		Status:          *in.Status,
	}, nil
}
func (f *fakeFeatureStore) UpdateJobOffer(_ context.Context, id, _ string, in JobOfferInput) (*JobOfferDTO, error) {
	out := JobOfferDTO{ID: id, CompanyName: "Acme", RoleTitle: "Staff", Currency: "USD", BaseSalary: 200000, EquityVestYears: 4}
	if in.Status != nil {
		out.Status = *in.Status
	}
	return &out, nil
}
func (f *fakeFeatureStore) DeleteJobOffer(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}
func (f *fakeFeatureStore) ListInterviewPrepNotes(_ context.Context, _, _ string) ([]InterviewPrepNoteDTO, error) {
	return f.prepNotes, nil
}
func (f *fakeFeatureStore) CreateInterviewPrepNote(_ context.Context, _, appID, roundName, roundType, interviewers, q, notes, outcome string, sched *time.Time, rating *int) (InterviewPrepNoteDTO, error) {
	n := InterviewPrepNoteDTO{
		ID: "12121212-1212-1212-1212-121212121212", ApplicationID: appID, RoundName: roundName,
		RoundType: roundType, Interviewers: interviewers, QuestionsAsked: q, Notes: notes,
		Outcome: outcome, ScheduledAt: sched, Rating: rating,
	}
	f.prepNotes = append(f.prepNotes, n)
	return n, nil
}
func (f *fakeFeatureStore) UpdateInterviewPrepNote(_ context.Context, id, _ string, roundName, _, _, _, _, outcome *string, _ bool, _ *time.Time, rating *int) (*InterviewPrepNoteDTO, error) {
	n := InterviewPrepNoteDTO{ID: id, RoundName: "Updated", Rating: rating}
	if roundName != nil {
		n.RoundName = *roundName
	}
	if outcome != nil {
		n.Outcome = *outcome
	}
	return &n, nil
}
func (f *fakeFeatureStore) DeleteInterviewPrepNote(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}
func (f *fakeFeatureStore) QuerySearchFunnel(_ context.Context, _ string, _ int) (SearchFunnelDTO, error) {
	return f.funnel, nil
}

type richResumeSource struct{ ownedResumeSource }

func (richResumeSource) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	if resumeID != testResumeID {
		return nil, false, nil
	}
	return json.RawMessage(`{"summary":"Senior Go and PostgreSQL engineer","skills":[{"name":"Go","tags":["PostgreSQL","Docker"]}]}`), true, nil
}
func (richResumeSource) LatestResumeIDForOwner(_ context.Context, _ string) (string, bool, error) {
	return testResumeID, true, nil
}

func featureMux(store *fakeFeatureStore, isAdmin bool) *http.ServeMux {
	prof := proProfile()
	if isAdmin {
		prof = &profile.Profile{
			ID:           prof.ID,
			Email:        "admin@linearbits.test",
			AdminRole:    profile.RoleAdmin,
			AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage},
		}
	}
	h := newTestHandler(store, fakeAuth{p: prof}, richResumeSource{ownedResumeSource{id: testResumeID}}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func doJSONReq(t *testing.T, mux http.Handler, method, target, body string) *httptest.ResponseRecorder {
	t.Helper()
	var req *http.Request
	if body != "" {
		req = httptest.NewRequest(method, target, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
	} else {
		req = httptest.NewRequest(method, target, nil)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func TestFeaturesPipelineTimelineRemindersAndExport(t *testing.T) {
	now := time.Now().UTC()
	appID := "99999999-9999-9999-9999-999999999999"

	store := &fakeFeatureStore{
		appByID: &Application{
			ID: appID, Status: "applied", JobTitle: "Eng", JobCompany: "Acme",
		},
		apps: []Application{
			{
				ID: appID, JobCompany: "=CMD|' /C calc'!A0", JobTitle: "+SUM(1,2)",
				Status: "applied", ApplyMethod: "ats", Notes: "@evil", UpdatedAt: now,
			},
		},
		dueReminders: []DueReminderDTO{{ID: "rem-1", ApplicationID: appID, Note: "Ping recruiter"}},
		staleApps:    []StaleApplicationNudgeDTO{{ApplicationID: appID, Status: "applied", DaysInStage: 10}},
	}
	mux := featureMux(store, false)

	// Stage timeline auto-event + manual event
	jobID := "11111111-1111-1111-1111-111111111111"
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications", `{"jobId":"`+jobID+`","status":"applied"}`); rec.Code != 201 {
		t.Fatalf("create app: %d %s", rec.Code, rec.Body.String())
	}
	if len(store.insertedEvents) == 0 || store.insertedEvents[0].Kind != "stage_change" {
		t.Fatalf("expected automatic stage_change event, got %+v", store.insertedEvents)
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/timeline", `{"kind":"call","note":"Recruiter screen"}`); rec.Code != 201 {
		t.Fatalf("create timeline event: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/applications/"+appID+"/timeline", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Recruiter screen") {
		t.Fatalf("list timeline: %d %s", rec.Code, rec.Body.String())
	}

	// Reminders & Nudges
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/reminders", `{"note":"Decades out","dueAt":"2099-01-01"}`); rec.Code != 400 {
		t.Fatalf("far-future reminder: want 400, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/reminders", `{"note":"Follow up Friday","dueAt":"2026-12-30"}`); rec.Code != 201 {
		t.Fatalf("create reminder: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/reminders/"+appID+"/complete", ""); rec.Code != 200 {
		t.Fatalf("complete reminder: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/pipeline/nudges", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Ping recruiter") {
		t.Fatalf("pipeline nudges: %d %s", rec.Code, rec.Body.String())
	}

	// Formula-safe CSV export & JSON export
	csvRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/applications/export?format=csv", "")
	if csvRec.Code != 200 {
		t.Fatalf("export csv: %d %s", csvRec.Code, csvRec.Body.String())
	}
	csvBody := csvRec.Body.String()
	if !strings.HasPrefix(csvBody, csvUTF8Mark+"ID,") {
		t.Fatalf("CSV export has no UTF-8 mark: %.20q", csvBody)
	}
	if !strings.Contains(csvBody, "'=CMD") || !strings.Contains(csvBody, "'+SUM") || !strings.Contains(csvBody, "'@evil") {
		t.Fatalf("CSV formula injection prefixes missing: %s", csvBody)
	}
	if jsonRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/applications/export?format=json", ""); jsonRec.Code != 200 || !strings.Contains(jsonRec.Body.String(), "applications") {
		t.Fatalf("export json: %d %s", jsonRec.Code, jsonRec.Body.String())
	}
}

func TestFeaturesOffersPrepAndFunnel(t *testing.T) {
	appID := "99999999-9999-9999-9999-999999999999"

	store := &fakeFeatureStore{
		appByID: &Application{ID: appID, Status: "interviewing", JobTitle: "Go Cloud Engineer", JobCompany: "LinearBits"},
		offers: []JobOfferDTO{{
			ID: "off-1", CompanyName: "LinearBits", RoleTitle: "Senior Go",
			Currency: "USD", BaseSalary: 200000, AnnualBonusPct: 10, SignOnBonus: 20000,
			EquityTotal: 160000, EquityVestYears: 4, BenefitsAnnual: 5000, PTODays: 20, Status: "pending",
		}},
		funnel: SearchFunnelDTO{
			WindowDays: 60, TotalTracked: 10, AppliedCount: 5, InterviewCount: 3, OfferCount: 1, RejectedCount: 1,
		},
	}
	userMux := featureMux(store, false)

	// Offers CRUD & Total Comp calculation (200k + 20k bonus + 40k equity + 5k benefits + 20k sign-on = 285k Y1)
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/offers", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"year1TotalComp":285000`) || !strings.Contains(rec.Body.String(), `"recurringTotalComp":265000`) {
		t.Fatalf("list offers: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/offers", `{"companyName":"NewCo","roleTitle":"Staff","baseSalary":210000}`); rec.Code != 201 {
		t.Fatalf("create offer: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodPatch, "/api/jobs/offers/"+appID, `{"status":"accepted"}`); rec.Code != 200 {
		t.Fatalf("patch offer: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodDelete, "/api/jobs/offers/"+appID, ""); rec.Code != 200 {
		t.Fatalf("delete offer: %d %s", rec.Code, rec.Body.String())
	}

	// Interview prep notes CRUD
	if rec := doJSONReq(t, userMux, http.MethodPost, "/api/jobs/applications/"+appID+"/prep", `{"roundName":"System Design","roundType":"system_design","rating":5,"outcome":"passed"}`); rec.Code != 201 {
		t.Fatalf("create prep note: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/applications/"+appID+"/prep", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "System Design") {
		t.Fatalf("list prep notes: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodPatch, "/api/jobs/prep/"+appID, `{"outcome":"passed","rating":4}`); rec.Code != 200 {
		t.Fatalf("patch prep note: %d %s", rec.Code, rec.Body.String())
	}
	if rec := doJSONReq(t, userMux, http.MethodDelete, "/api/jobs/prep/"+appID, ""); rec.Code != 200 {
		t.Fatalf("delete prep note: %d %s", rec.Code, rec.Body.String())
	}

	// Funnel analytics
	if rec := doJSONReq(t, userMux, http.MethodGet, "/api/jobs/analytics/funnel", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"interviewRate":40`) {
		t.Fatalf("funnel: %d %s", rec.Code, rec.Body.String())
	}
}
