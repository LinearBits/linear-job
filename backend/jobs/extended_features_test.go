package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

type extendedFeaturesTestStore struct {
	fakeStore
	profile  *ApplicantProfile
	answers  []Answer
	apps     map[string]Application
	threads  []EmailThread
	contacts []Contact
	mocks    []MockInterview
	workLogs []WorkSearchActivity
}

func (s *extendedFeaturesTestStore) GetApplicantProfile(_ context.Context, _ string) (*ApplicantProfile, error) {
	return s.profile, nil
}
func (s *extendedFeaturesTestStore) ListAnswers(_ context.Context, _ string) ([]Answer, error) {
	return s.answers, nil
}
func (s *extendedFeaturesTestStore) GetApplication(_ context.Context, id, _ string) (*Application, error) {
	a, ok := s.apps[id]
	if !ok {
		return nil, nil
	}
	return &a, nil
}
func (s *extendedFeaturesTestStore) ExportApplications(_ context.Context, _, _ string, _ int) ([]Application, error) {
	out := make([]Application, 0, len(s.apps))
	for _, a := range s.apps {
		out = append(out, a)
	}
	return out, nil
}
func (s *extendedFeaturesTestStore) SearchEmailThreads(_ context.Context, _, _ string, _, _ int32) ([]EmailThread, int, error) {
	return s.threads, len(s.threads), nil
}
func (s *extendedFeaturesTestStore) ListContacts(_ context.Context, _, _, _ string) ([]Contact, error) {
	return s.contacts, nil
}
func (s *extendedFeaturesTestStore) ListMockInterviews(_ context.Context, _ string, _ int) ([]MockInterview, error) {
	return s.mocks, nil
}
func (s *extendedFeaturesTestStore) ListWorkSearchActivities(_ context.Context, _ string, _ int) ([]WorkSearchActivity, error) {
	return s.workLogs, nil
}
func (s *extendedFeaturesTestStore) ListInterviewEvents(_ context.Context, _ string, _ bool) ([]InterviewEvent, error) {
	return nil, nil
}

func TestExtendedFeaturesSuite(t *testing.T) {
	t.Parallel()
	now := time.Now().UTC()
	appID := "33333333-3333-3333-3333-333333333333"
	yes, no := true, false
	score1, score2 := 72, 88

	store := &extendedFeaturesTestStore{
		profile: &ApplicantProfile{
			FullName:         "Ada Lovelace",
			Phone:            "+1-555-0100",
			Location:         "Chicago, IL",
			LinkedInURL:      "https://linkedin.com/in/ada",
			WorkAuthorized:   &yes,
			NeedsSponsorship: &no,
		},
		answers: []Answer{
			{ID: "a1", Category: "motivation", Question: "Why this company?", Answer: "Strong distributed systems focus."},
			{ID: "a2", Category: "referral", Question: "How did you hear about us?", Answer: "Company blog."},
		},
		apps: map[string]Application{
			appID: {
				ID:             appID,
				JobTitle:       "Staff Backend Engineer",
				JobCompany:     "Stripe",
				Status:         "interviewing",
				EmploymentType: "full_time",
				AppliedAt:      &now,
				CreatedAt:      now,
				UpdatedAt:      now,
			},
		},
		threads: []EmailThread{
			{ID: "t1", Subject: "Interview Invite — Stripe", Counterpart: "recruiter@stripe.com", Label: "interview", UnreadCount: 1, LastDirection: "inbound", LastMessageAt: now.Add(-6 * time.Hour)},
			{ID: "t2", Subject: "Application follow-up", Counterpart: "hr@other.com", Label: "recruiter", LastDirection: "outbound", LastMessageAt: now.Add(-120 * time.Hour)},
		},
		contacts: []Contact{
			{ID: "c1", CompanyName: "Stripe", FullName: "Grace Hopper", Role: "Engineering Manager", Relationship: "hiring_manager", Email: "grace@stripe.com", UpdatedAt: now},
		},
		mocks: []MockInterview{
			{ID: "m1", ApplicationID: appID, Company: "Stripe", Title: "Staff Backend", Score: &score1, Answered: 6, Total: 6, UpdatedAt: now.Add(-48 * time.Hour), Summary: MockInterviewSummary{Strengths: []string{"Clear STAR metrics"}, Improve: []string{"Tighten system trade-offs"}}},
			{ID: "m2", ApplicationID: appID, Company: "Stripe", Title: "Staff Backend", Score: &score2, Answered: 6, Total: 6, UpdatedAt: now.Add(-2 * time.Hour), Summary: MockInterviewSummary{Strengths: []string{"Clear STAR metrics"}, Improve: []string{"Add rollback strategy"}}},
		},
		workLogs: []WorkSearchActivity{
			{ID: "wsa_1", Date: now.Format(time.DateOnly), Category: "networking", Organization: "Stripe", RoleOrTopic: "Coffee chat", Method: "Video", Result: "Connected"},
		},
	}

	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.registerElasticModules(mux)

	// 1. Cover letter variants.
	clBody := bytes.NewBufferString(`{"title":"Staff Go Engineer","company":"Stripe","jobDescription":"Build Go and PostgreSQL ledger infrastructure at scale."}`)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters/variants", clBody))
	if rec.Code != http.StatusOK {
		t.Fatalf("variants status = %d body=%s", rec.Code, rec.Body.String())
	}
	var clResp CoverLetterVariantsResponse
	_ = json.Unmarshal(rec.Body.Bytes(), &clResp)
	if len(clResp.Variants) != 3 || clResp.SenderName != "Ada Lovelace" {
		t.Fatalf("unexpected variants: %+v", clResp)
	}

	// 2. Answer readiness matrix.
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, httptest.NewRequest(http.MethodGet, "/api/jobs/answers/readiness-matrix", nil))
	var mat AnswerReadinessMatrix
	_ = json.Unmarshal(rec2.Body.Bytes(), &mat)
	if rec2.Code != http.StatusOK || mat.TotalDomains != 8 || mat.ReadyDomains < 3 {
		t.Fatalf("unexpected readiness matrix: %+v", mat)
	}

	// 3. Follow-up sequence.
	rec3 := httptest.NewRecorder()
	mux.ServeHTTP(rec3, httptest.NewRequest(http.MethodGet, "/api/jobs/applications/"+appID+"/sequence", nil))
	var seq FollowUpSequencePlan
	_ = json.Unmarshal(rec3.Body.Bytes(), &seq)
	if rec3.Code != http.StatusOK || seq.CadenceKind != "interview_loop" || len(seq.Steps) != 3 {
		t.Fatalf("unexpected sequence: %+v", seq)
	}

	// 4. Mail insights.
	rec4 := httptest.NewRecorder()
	mux.ServeHTTP(rec4, httptest.NewRequest(http.MethodGet, "/api/jobs/mail/insights", nil))
	var mailIns MailInboxInsights
	_ = json.Unmarshal(rec4.Body.Bytes(), &mailIns)
	if rec4.Code != http.StatusOK || mailIns.UrgentActionCount != 1 || len(mailIns.ActionQueue) != 2 {
		t.Fatalf("unexpected mail insights: %+v", mailIns)
	}

	// 5. Interview dossier.
	rec5 := httptest.NewRecorder()
	mux.ServeHTTP(rec5, httptest.NewRequest(http.MethodGet, "/api/jobs/applications/"+appID+"/dossier", nil))
	var dos InterviewDossier
	_ = json.Unmarshal(rec5.Body.Bytes(), &dos)
	if rec5.Code != http.StatusOK || len(dos.CompanyContacts) != 1 || len(dos.QuestionsToAsk) < 4 {
		t.Fatalf("unexpected dossier: %+v", dos)
	}

	// 6. Mock interview analytics (using summarizeMockInterviews directly + HTTP).
	summary := summarizeMockInterviews(store.mocks)
	if summary.CompletedSessions != 2 || summary.AverageScore != 80 || summary.ScoreDeltaRecent != 16 {
		t.Fatalf("unexpected mock analytics: %+v", summary)
	}

	// 7. Network warm paths.
	paths := matchWarmPaths([]Application{store.apps[appID]}, store.contacts, now)
	if paths.CoveredApps != 1 || len(paths.Opportunities) != 1 || paths.Opportunities[0].WarmthTier != "hot" {
		t.Fatalf("unexpected warm paths: %+v", paths)
	}

	// 8. 4-year offer modeler.
	modelBody := bytes.NewBufferString(`{"companyName":"Stripe","roleTitle":"Staff SWE","baseSalary":220000,"annualBonusPct":15,"signOnBonus":30000,"equityTotal":400000,"vestingPreset":"frontloaded","cityHub":"chicago","ptoDays":20}`)
	rec8 := httptest.NewRecorder()
	mux.ServeHTTP(rec8, httptest.NewRequest(http.MethodPost, "/api/jobs/offers/model", modelBody))
	var mod OfferModelResponse
	_ = json.Unmarshal(rec8.Body.Bytes(), &mod)
	if rec8.Code != http.StatusOK || len(mod.Years) != 4 || len(mod.EquityScenarios) != 4 || mod.Years[0].Equity <= mod.Years[3].Equity {
		t.Fatalf("unexpected offer model: %+v", mod)
	}

	// 9. Work-search compliance auditor.
	comp := auditWorkSearchWeeks([]Application{store.apps[appID]}, store.workLogs, "IL", 3, 4, now)
	if comp.WeeksAudited != 4 || comp.Weeks[0].TotalActivities != 2 || comp.CurrentWeekShortBy != 1 {
		t.Fatalf("unexpected compliance audit: %+v", comp)
	}
}

func TestSummarizeMailInsightsCanonicalLabelsAndActiveThreadCount(t *testing.T) {
	t.Parallel()
	now := time.Now().UTC()
	threads := []EmailThread{
		{ID: "t-assess", Subject: "Take-home challenge", Label: "assessment_invite", UnreadCount: 0, LastDirection: "inbound", LastMessageAt: now.Add(-2 * time.Hour)},
		{ID: "t-incomplete", Subject: "Finish application", Label: "incomplete_application", UnreadCount: 0, LastDirection: "inbound", LastMessageAt: now.Add(-1 * time.Hour)},
		{ID: "t-legacy-assess", Subject: "Coding test", Label: "assessment", UnreadCount: 0, LastDirection: "inbound", LastMessageAt: now.Add(-3 * time.Hour)},
		{ID: "t-archived", Subject: "Archived", Label: "offer", Archived: true, UnreadCount: 1, LastDirection: "inbound", LastMessageAt: now.Add(-4 * time.Hour)},
		{ID: "t-deleted", Subject: "Deleted", Label: "interview", Deleted: true, UnreadCount: 1, LastDirection: "inbound", LastMessageAt: now.Add(-5 * time.Hour)},
	}
	insights := summarizeMailInsights(threads, now)
	if insights.TotalThreads != 3 {
		t.Fatalf("TotalThreads = %d, want 3 active threads (archived/deleted excluded)", insights.TotalThreads)
	}
	if insights.WaitingOnCandidate != 3 || insights.UrgentActionCount != 3 || len(insights.ActionQueue) != 3 {
		t.Fatalf("unexpected SLA alert counts for read assessment/incomplete threads: %+v", insights)
	}
	for _, alert := range insights.ActionQueue {
		if alert.Urgency != "urgent" {
			t.Fatalf("expected urgent alert for %q, got %+v", alert.Label, alert)
		}
	}
}
