package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type commercialTestStore struct {
	priorReads atomic.Int32

	*fakeFeatureStore
	velocityApps     []velocityAppRow
	velocityTrans    []velocityTransitionRow
	priorApps        []priorSubmittedRow
	aiSettings       AIApplySettings
	emailThread      *EmailThread
	emailMessages    []EmailMessage
	followUpCands    []followUpCandidateRow
	contacts         []Contact
	touchSummary     map[string]contactTouchAgg
	openNetApps      []NetworkApplicationMatch
	contactTouches   []ContactTouchInput
	attachedPairs    [][2]string
	atsProviders     []ATSProviderHealth
	atsCooldowns     []SiteCooldownHealth
	atsCooldownErr   error
	atsAllSites      []bool
	answers          []Answer
	savedSearches    []SavedSearch
	webhookURL       string
	prefs            ApplyPreferences
	weeklyReport     WeeklyCareerReport
	interviewEvents  []InterviewEvent
	prepExtras       map[string]interviewPrepExtrasRow
	warmContacts     []extensionWarmContact
	catalogMatch     CatalogMatch
	extTokenHash     string
	openRun          *AIApplyRun
	reservedRuns     []AIApplyRunInput
	jobMatchData     []JobMatchData
	applicantProfile *ApplicantProfile
}

func (s *commercialTestStore) QueryPipelineVelocityData(_ context.Context, _ string, _ time.Time) ([]velocityAppRow, []velocityTransitionRow, error) {
	return s.velocityApps, s.velocityTrans, nil
}
func (s *commercialTestStore) ListRecentSubmittedApplications(_ context.Context, _ string, _ time.Time) ([]priorSubmittedRow, error) {
	s.priorReads.Add(1)
	return s.priorApps, nil
}
func (s *commercialTestStore) GetAIApplySettings(context.Context, string) (AIApplySettings, error) {
	return s.aiSettings, nil
}
func (s *commercialTestStore) UpsertAIApplySettings(_ context.Context, _ string, in AIApplySettings) (AIApplySettings, error) {
	s.aiSettings = in
	return in, nil
}
func (s *commercialTestStore) ListAIApplyRuns(context.Context, string, int) ([]AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) CountAIApplyRuns(context.Context, string) (map[string]int, error) {
	return map[string]int{}, nil
}
func (s *commercialTestStore) ListSiteAccounts(context.Context, string) ([]SiteAccount, error) {
	return nil, nil
}
func (s *commercialTestStore) GetSiteAccount(context.Context, string, string) (*SiteAccount, error) {
	return nil, nil
}
func (s *commercialTestStore) GetSiteAccountByKey(context.Context, string, string) (*SiteAccount, error) {
	return nil, nil
}
func (s *commercialTestStore) UpsertSiteAccount(_ context.Context, _ string, in SiteAccountInput) (SiteAccount, error) {
	return SiteAccount{SiteKey: in.SiteKey, Username: in.Username}, nil
}
func (s *commercialTestStore) DeleteSiteAccount(context.Context, string, string) (bool, error) {
	return true, nil
}
func (s *commercialTestStore) CreateAIApplyRun(_ context.Context, in AIApplyRunInput) (AIApplyRun, bool, error) {
	return AIApplyRun{ID: "run-created", ApplicationID: in.ApplicationID, Status: in.Status}, true, nil
}
func (s *commercialTestStore) ListAIApplyActiveRuns(context.Context, string, int) ([]AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) AIApplyActiveCursor(context.Context, string) (time.Time, int, error) {
	return time.Now().UTC(), 0, nil
}
func (s *commercialTestStore) ListAIApplyActiveChanges(context.Context, string, time.Time, int) ([]AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) ListOpenAIApplyApplications(context.Context, string) ([]AIApplyOpenApplication, error) {
	return nil, nil
}
func (s *commercialTestStore) ListAIApplyHistory(context.Context, string, *time.Time, string, int) ([]AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) SearchAIApplyRuns(context.Context, string, AIApplyRunSearch) ([]AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) GetAIApplyRun(context.Context, string, string) (*AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) EnsureAIApplySiteUsername(_ context.Context, _, candidate string) (string, error) {
	return candidate, nil
}
func (s *commercialTestStore) ReleaseExpiredAIApplyRuns(context.Context, string) error { return nil }
func (s *commercialTestStore) FinishAIApplyRun(_ context.Context, _, _ string, _, _, _ string, _ bool, _ []string, _ string) (*AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) ClaimAIApplyRun(context.Context, string, string, time.Duration, int) (*AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) AppendAIApplyStep(context.Context, string, string, string, AIApplyStep, time.Duration) (*AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) SubmitRunnerAIApplyRun(context.Context, string, string, string, string) (*AIApplyRun, bool, error) {
	return nil, false, nil
}
func (s *commercialTestStore) CompleteAIApplyRun(context.Context, string, string) (*AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) RequeueAIApplyRun(context.Context, string, string, bool) (*AIApplyRun, error) {
	return nil, nil
}
func (s *commercialTestStore) RecentInboundApplyMail(context.Context, string, time.Time, int) ([]inboundApplyMail, error) {
	return nil, nil
}
func (s *commercialTestStore) CreateExtensionDevice(context.Context, string, string, string, string, []string, time.Time) (ExtensionDevice, error) {
	return ExtensionDevice{}, nil
}
func (s *commercialTestStore) ListExtensionDevices(context.Context, string) ([]ExtensionDevice, error) {
	return nil, nil
}
func (s *commercialTestStore) RevokeExtensionDevice(context.Context, string, string) (bool, error) {
	return true, nil
}
func (s *commercialTestStore) FindExtensionCapture(context.Context, string, ExtensionCaptureLookup) (*ExtensionCaptureRecord, error) {
	return nil, nil
}
func (s *commercialTestStore) UpsertExtensionCapture(context.Context, string, ExtensionCaptureInput) (ExtensionCaptureRecord, bool, error) {
	return ExtensionCaptureRecord{}, true, nil
}
func (s *commercialTestStore) GetOpenAIApplyRunForApplication(context.Context, string, string) (*AIApplyRun, error) {
	return s.openRun, nil
}
func (s *commercialTestStore) ReserveAIApplyRun(_ context.Context, in AIApplyRunInput, _, _ int) (AIApplyRun, bool, error) {
	s.reservedRuns = append(s.reservedRuns, in)
	return AIApplyRun{ID: "run-1", ApplicationID: in.ApplicationID, Status: aiRunQueued, Channel: in.Channel}, true, nil
}
func (s *commercialTestStore) GrantMonthlyCredits(context.Context, string, int, string) (bool, error) {
	return false, nil
}
func (s *commercialTestStore) GetCreditBalance(context.Context, string, int) (int, error) {
	return 50, nil
}
func (s *commercialTestStore) GetApplicantProfile(context.Context, string) (*ApplicantProfile, error) {
	if s.applicantProfile != nil {
		return s.applicantProfile, nil
	}
	return &ApplicantProfile{}, nil
}
func (s *commercialTestStore) EnableApplyInbox(_ context.Context, _ string, _ string) (ApplicantProfile, error) {
	return ApplicantProfile{}, nil
}
func (s *commercialTestStore) GetJobApplyEmail(context.Context, string) (string, string, error) {
	return "", "", nil
}
func (s *commercialTestStore) GetEmailThread(_ context.Context, _, _ string) (*EmailThread, error) {
	return s.emailThread, nil
}
func (s *commercialTestStore) ListEmailMessages(_ context.Context, _, _ string) ([]EmailMessage, error) {
	return s.emailMessages, nil
}
func (s *commercialTestStore) ListFollowUpCandidates(context.Context, string) ([]followUpCandidateRow, error) {
	return s.followUpCands, nil
}
func (s *commercialTestStore) CreateContact(_ context.Context, in ContactInput) (Contact, error) {
	return Contact{ID: in.ID, FullName: in.FullName}, nil
}
func (s *commercialTestStore) GetContact(_ context.Context, id, _ string) (*Contact, error) {
	for i := range s.contacts {
		if s.contacts[i].ID == id {
			c := s.contacts[i]
			return &c, nil
		}
	}
	return nil, nil
}
func (s *commercialTestStore) FindContactDuplicate(context.Context, string, string, string) (*Contact, error) {
	return nil, nil
}
func (s *commercialTestStore) ListContacts(context.Context, string, string, string) ([]Contact, error) {
	return s.contacts, nil
}
func (s *commercialTestStore) UpdateContact(context.Context, ContactInput) (*Contact, error) {
	return nil, nil
}
func (s *commercialTestStore) DeleteContact(context.Context, string, string) (bool, error) {
	return true, nil
}
func (s *commercialTestStore) AttachContact(_ context.Context, _, appID, contactID string) (bool, error) {
	s.attachedPairs = append(s.attachedPairs, [2]string{appID, contactID})
	return true, nil
}
func (s *commercialTestStore) DetachContact(context.Context, string, string, string) (bool, error) {
	return true, nil
}
func (s *commercialTestStore) CreateContactTouch(_ context.Context, in ContactTouchInput) (*ContactTouch, error) {
	s.contactTouches = append(s.contactTouches, in)
	return &ContactTouch{ID: 1, ContactID: in.ContactID, Channel: in.Channel, Summary: in.Summary}, nil
}
func (s *commercialTestStore) ListContactTouches(context.Context, string, string) ([]ContactTouch, error) {
	return nil, nil
}
func (s *commercialTestStore) ListDueFollowUps(context.Context, string, time.Time) ([]FollowUp, error) {
	return nil, nil
}
func (s *commercialTestStore) ListApplicationFollowUps(context.Context, string, string) ([]FollowUp, error) {
	return nil, nil
}
func (s *commercialTestStore) ListContactTouchSummary(context.Context, string) (map[string]contactTouchAgg, error) {
	return s.touchSummary, nil
}
func (s *commercialTestStore) ListOpenApplicationsForNetwork(context.Context, string) ([]NetworkApplicationMatch, error) {
	return s.openNetApps, nil
}
func (s *commercialTestStore) QueryATSProviderHealth(context.Context) ([]ATSProviderHealth, error) {
	return s.atsProviders, nil
}
func (s *commercialTestStore) QuerySiteCooldowns(_ context.Context, _ string, allSites bool) ([]SiteCooldownHealth, error) {
	s.atsAllSites = append(s.atsAllSites, allSites)
	return s.atsCooldowns, s.atsCooldownErr
}
func (s *commercialTestStore) ListAnswers(context.Context, string) ([]Answer, error) {
	return s.answers, nil
}
func (s *commercialTestStore) ListSavedSearches(context.Context, string) ([]SavedSearch, error) {
	return s.savedSearches, nil
}
func (s *commercialTestStore) CreateSavedSearch(context.Context, SavedSearchInput) (SavedSearch, error) {
	return SavedSearch{}, nil
}
func (s *commercialTestStore) GetSavedSearch(_ context.Context, id, _ string) (*SavedSearch, error) {
	for i := range s.savedSearches {
		if s.savedSearches[i].ID == id {
			return &s.savedSearches[i], nil
		}
	}
	return nil, nil
}
func (s *commercialTestStore) UpdateSavedSearch(context.Context, SavedSearchInput) (*SavedSearch, error) {
	return nil, nil
}
func (s *commercialTestStore) DeleteSavedSearch(context.Context, string, string) (bool, error) {
	return true, nil
}
func (s *commercialTestStore) CountSavedSearches(context.Context, string) (int, error) {
	return len(s.savedSearches), nil
}
func (s *commercialTestStore) ListDueSavedSearches(context.Context, string, int) ([]SavedSearch, error) {
	return nil, nil
}
func (s *commercialTestStore) InsertSavedSearchHit(context.Context, string, string, *int) (bool, error) {
	return false, nil
}
func (s *commercialTestStore) CountSavedSearchHitsSince(context.Context, string, time.Time) (int, error) {
	return 0, nil
}
func (s *commercialTestStore) MarkSavedSearchAlerted(context.Context, string, time.Time, string) error {
	return nil
}
func (s *commercialTestStore) ListActiveSavedSearchCompanies(context.Context) ([]string, error) {
	return nil, nil
}
func (s *commercialTestStore) ListActiveSavedSearchResumes(context.Context) ([]string, error) {
	return nil, nil
}
func (s *commercialTestStore) GetSavedSearchWebhook(context.Context, string) (string, error) {
	return s.webhookURL, nil
}
func (s *commercialTestStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return s.prefs, nil
}
func (s *commercialTestStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	s.prefs = in
	return in, nil
}
func (s *commercialTestStore) ListJobsForMatch(context.Context, []string) ([]JobMatchData, error) {
	return s.jobMatchData, nil
}
func (s *commercialTestStore) QueryWeeklyCareerReport(_ context.Context, _ string, since, now time.Time, days int) (WeeklyCareerReport, error) {
	r := s.weeklyReport
	r.PeriodDays = days
	r.WindowStart = since
	r.WindowEnd = now
	return finalizeWeeklyReport(r), nil
}
func (s *commercialTestStore) ListInterviewEvents(context.Context, string, bool) ([]InterviewEvent, error) {
	return s.interviewEvents, nil
}
func (s *commercialTestStore) FetchInterviewPrepExtras(_ context.Context, _ string, noteIDs []string) (map[string]interviewPrepExtrasRow, error) {
	out := map[string]interviewPrepExtrasRow{}
	for _, id := range noteIDs {
		if ex, ok := s.prepExtras[id]; ok {
			out[id] = ex
		}
	}
	return out, nil
}
func (s *commercialTestStore) UpdateInterviewPrepExtras(_ context.Context, noteID, _ string, setChecklist bool, checklist []PrepChecklistItem, thankAt *time.Time, clearThank bool, setRec bool, rec []string) (interviewPrepExtrasRow, error) {
	if s.prepExtras == nil {
		s.prepExtras = map[string]interviewPrepExtrasRow{}
	}
	cur := s.prepExtras[noteID]
	if setChecklist {
		cur.Checklist = checklist
	}
	if clearThank {
		cur.ThankYouSentAt = nil
	} else if thankAt != nil {
		cur.ThankYouSentAt = thankAt
	}
	if setRec {
		cur.RecommendedProblemIDs = rec
	}
	s.prepExtras[noteID] = cur
	return cur, nil
}
func (s *commercialTestStore) AuthenticateExtensionToken(_ context.Context, hash string) (string, []string, bool, error) {
	if s.extTokenHash != "" && hash == s.extTokenHash {
		return proProfile().ID, legacyExtensionScopes, true, nil
	}
	return "", nil, false, nil
}
func (s *commercialTestStore) MatchCatalogJob(context.Context, string, CatalogMatchInput) (CatalogMatch, error) {
	return s.catalogMatch, nil
}
func (s *commercialTestStore) ListWarmContactsAtCompany(context.Context, string, string, int) ([]extensionWarmContact, int, error) {
	return s.warmContacts, len(s.warmContacts), nil
}

func commercialMux(store *commercialTestStore) *http.ServeMux {
	h := newTestHandler(store, fakeAuth{p: proProfile()}, richResumeSource{ownedResumeSource{id: testResumeID}}, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestCommercialPipelineVelocityFollowUpAndNetwork(t *testing.T) {
	t.Parallel()
	now := time.Now().UTC()
	appliedAt := now.Add(-10 * 24 * time.Hour)
	roundAt := now.Add(-2 * 24 * time.Hour)
	contactID := "cccccccc-cccc-4ccc-8ccc-ccccccccccc1"
	appID := "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1"

	store := &commercialTestStore{
		fakeFeatureStore: &fakeFeatureStore{
			appByID: &Application{ID: appID, JobTitle: "Senior Backend Engineer", JobCompany: "Acme Corp", Status: "interviewing"},
		},
		velocityApps: []velocityAppRow{
			{ID: appID, Company: "Acme Corp", Status: "interviewing", AppliedAt: &appliedAt, StageEnteredAt: roundAt, AIChannel: "browser"},
		},
		velocityTrans: []velocityTransitionRow{
			{ApplicationID: appID, FromStatus: "applied", ToStatus: "interviewing", CreatedAt: roundAt},
		},
		followUpCands: []followUpCandidateRow{
			{AppID: appID, Title: "Senior Backend Engineer", Company: "Acme Corp", Status: "interviewing", ActivityAt: roundAt, PastRoundID: "round-1", PastRoundName: "System Design", PastRoundAt: &roundAt, ContactName: "Dana", ContactEmail: "dana@acme.test"},
		},
		contacts: []Contact{
			{ID: contactID, CompanyName: "Acme, Inc.", FullName: "Dana Lin", Relationship: "referral", Role: "Staff Engineer"},
			{ID: "cccccccc-cccc-4ccc-8ccc-ccccccccccc2", CompanyName: "Acme, Inc.", FullName: "   ", Relationship: "colleague", Role: "Engineer"},
		},
		openNetApps: []NetworkApplicationMatch{
			{ApplicationID: appID, Title: "Senior Backend Engineer", Company: "Acme Corp", Status: "interviewing"},
		},
	}
	mux := commercialMux(store)

	// #1 Velocity
	velRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/analytics/velocity?days=30", "")
	if velRec.Code != http.StatusOK || !strings.Contains(velRec.Body.String(), `"interviewedCount":1`) {
		t.Fatalf("velocity = %d: %s", velRec.Code, velRec.Body.String())
	}

	// #4 Follow-up queue prioritizes post-interview thank-you
	fuRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/pipeline/follow-up-queue", "")
	if fuRec.Code != http.StatusOK || !strings.Contains(fuRec.Body.String(), `"post_interview_thank_you"`) {
		t.Fatalf("follow-up = %d: %s", fuRec.Code, fuRec.Body.String())
	}

	// #5 Network CRM matches Acme Inc <-> Acme Corp (including blank-name fallback) & logs quick outreach
	netRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/network/overview", "")
	if netRec.Code != http.StatusOK || !strings.Contains(netRec.Body.String(), `"warmReferralCount":2`) || !strings.Contains(netRec.Body.String(), `"Hi there,`) {
		t.Fatalf("network overview = %d: %s", netRec.Code, netRec.Body.String())
	}
	outRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/contacts/"+contactID+"/quick-outreach", `{
		"applicationId":"`+appID+`",
		"channel":"linkedin",
		"summary":"Following up on referral request",
		"followUpDays":5
	}`)
	if outRec.Code != http.StatusCreated || len(store.contactTouches) != 1 || len(store.attachedPairs) != 1 {
		t.Fatalf("quick outreach = %d: %s", outRec.Code, outRec.Body.String())
	}
}

func TestCommercialReapplyCooldownMailActionsAndAnswers(t *testing.T) {
	t.Parallel()
	now := time.Now().UTC()
	appID := "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2"
	priorID := "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9"
	threadID := "dddddddd-dddd-4ddd-8ddd-ddddddddddd1"

	store := &commercialTestStore{
		fakeFeatureStore: &fakeFeatureStore{
			jobDetail: &JobDetail{JobSummary: JobSummary{ID: "job-same", Status: "active", FirstSeenAt: now}},
			appByID:   &Application{ID: appID, JobID: "job-same", JobTitle: "Backend Engineer", JobCompany: "LinearLabs Inc", Status: "saved", KitReady: true, SourceURL: "https://jobs.linearlabs.test/123"},
		},
		aiSettings: AIApplySettings{Enabled: true, Mode: "manual", ReapplyCooldownDays: 90},
		priorApps: []priorSubmittedRow{
			{ID: priorID, JobID: "job-other", Company: "LinearLabs", Title: "Senior Backend Engineer", Status: "applied", AppliedAt: now.Add(-15 * 24 * time.Hour)},
		},
		emailThread: &EmailThread{ID: threadID, ApplicationID: appID, Subject: "Next step: Technical interview with LinearLabs", Counterpart: "recruiter@linearlabs.test"},
		emailMessages: []EmailMessage{
			{Direction: "inbound", BodyText: "Please join us on Tuesday, Nov 24 at 2pm EST via https://zoom.us/j/123456. Complete within 48 hours. Base comp range $185,000."},
		},
		answers: []Answer{
			{ID: "ans-1", Category: "salary", Question: "Expected salary", Answer: "$170,000", UpdatedAt: now.Add(-120 * 24 * time.Hour)},
			{ID: "ans-2", Category: "salary", Question: "Target base", Answer: "$195,000", UpdatedAt: now},
			{ID: "ans-3", Category: "custom", Question: "Why us", Answer: "I admire [[Company Name]]", UpdatedAt: now},
		},
		atsProviders:  []ATSProviderHealth{{ATSProvider: "greenhouse", TotalRuns: 10, SubmittedRuns: 9, SuccessRate: 90}},
		savedSearches: []SavedSearch{{ID: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1", Name: "Go Remote"}},
	}
	store.jobsPage = JobsPage{Jobs: []JobSummary{{ID: "j1", Title: "Senior Go Engineer", CompanyName: "Acme"}}, Total: 1}
	mux := commercialMux(store)

	// #2 Re-apply conflict check detects overlapping company+role on different board job ID
	checkRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/ai-apply/reapply-check", `{"applicationIds":["`+appID+`"]}`)
	if checkRec.Code != http.StatusOK || !strings.Contains(checkRec.Body.String(), `"company_role"`) {
		t.Fatalf("reapply check = %d: %s", checkRec.Code, checkRec.Body.String())
	}
	// Each id is a lookup, so one request checks at most maxReapplyCheckIDs.
	manyIDs := make([]string, maxReapplyCheckIDs+1)
	for i := range manyIDs {
		manyIDs[i] = fmt.Sprintf(`"aaaaaaaa-aaaa-4aaa-8aaa-%012d"`, i)
	}
	tooMany := `{"applicationIds":[` + strings.Join(manyIDs, ",") + `]}`
	for _, path := range []string{"/api/jobs/ai-apply/reapply-check", "/api/jobs/ai-apply/preflight/autofix"} {
		if rec := doJSONReq(t, mux, http.MethodPost, path, tooMany); rec.Code != http.StatusBadRequest {
			t.Fatalf("%s with %d ids = %d, want 400", path, len(manyIDs), rec.Code)
		}
	}
	// Autofix reads the recent submissions once, however many applications it checks.
	store.priorReads.Store(0)
	autofix := doJSONReq(t, mux, http.MethodPost, "/api/jobs/ai-apply/preflight/autofix",
		`{"applicationIds":["`+appID+`","`+appID+`","aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3"]}`)
	if autofix.Code != http.StatusOK || !strings.Contains(autofix.Body.String(), `"company_role"`) || store.priorReads.Load() != 1 {
		t.Fatalf("autofix = %d reads=%d: %s", autofix.Code, store.priorReads.Load(), autofix.Body.String())
	}

	// #2 Queue skips on reapply_cooldown unless forceReapply is true
	skipRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/ai-apply/runs", `{"applicationIds":["`+appID+`"]}`)
	if skipRec.Code != http.StatusOK || !strings.Contains(skipRec.Body.String(), `"reapply_cooldown"`) {
		t.Fatalf("expected reapply_cooldown skip, got %d: %s", skipRec.Code, skipRec.Body.String())
	}
	forceRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/ai-apply/runs", `{"applicationIds":["`+appID+`"],"forceReapply":true}`)
	if forceRec.Code != http.StatusOK || len(store.reservedRuns) != 1 {
		t.Fatalf("expected forceReapply=true to reserve run, got %d: %s", forceRec.Code, forceRec.Body.String())
	}

	// #3 Mail action extractor + apply action
	extRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/mail/threads/"+threadID+"/extracted-actions", "")
	if extRec.Code != http.StatusOK || !strings.Contains(extRec.Body.String(), "zoom.us/j/123456") || !strings.Contains(extRec.Body.String(), `"schedule_interview"`) {
		t.Fatalf("extracted actions = %d: %s", extRec.Code, extRec.Body.String())
	}
	applyActRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/mail/threads/"+threadID+"/apply-action", `{"action":"schedule_interview"}`)
	if applyActRec.Code != http.StatusCreated {
		t.Fatalf("apply action = %d: %s", applyActRec.Code, applyActRec.Body.String())
	}
	offerRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/mail/threads/"+threadID+"/apply-action", `{"action":"log_offer"}`)
	if offerRec.Code != http.StatusCreated || !strings.Contains(offerRec.Body.String(), `"baseSalary":185000`) || !strings.Contains(offerRec.Body.String(), `"ptoDays":15`) {
		t.Fatalf("log offer action = %d: %s", offerRec.Code, offerRec.Body.String())
	}
	if rec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/mail/threads/"+threadID+"/apply-action", `{"action":"log_offer","baseSalary":20000000}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("oversized offer base = %d: %s", rec.Code, rec.Body.String())
	}

	// #8 ATS health
	atsRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/ai-apply/ats-health", "")
	if atsRec.Code != http.StatusOK || !strings.Contains(atsRec.Body.String(), `"greenhouse"`) {
		t.Fatalf("ats health = %d: %s", atsRec.Code, atsRec.Body.String())
	}
	if len(store.atsAllSites) != 1 || store.atsAllSites[0] {
		t.Fatalf("a member's ATS health must list only their own sites, got allSites=%v", store.atsAllSites)
	}
	store.atsCooldownErr = errors.New("pacing table down")
	if rec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/ai-apply/ats-health", ""); rec.Code != http.StatusInternalServerError {
		t.Fatalf("ats health with a failed cooldown read = %d, want 500", rec.Code)
	}
	store.atsCooldownErr = nil

	// #9 Answer audit catches unfinished placeholder, conflict, and stale (>90d)
	ansRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/answers/audit", "")
	if ansRec.Code != http.StatusOK ||
		!strings.Contains(ansRec.Body.String(), `"unfinished"`) ||
		!strings.Contains(ansRec.Body.String(), `"conflict"`) ||
		!strings.Contains(ansRec.Body.String(), `"stale"`) {
		t.Fatalf("answer audit = %d: %s", ansRec.Code, ansRec.Body.String())
	}

	// #10 Saved search webhook dry-run preview
	whRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/saved-searches/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1/test-webhook", `{"dryRun":true,"format":"slack"}`)
	if whRec.Code != http.StatusOK || !strings.Contains(whRec.Body.String(), `"previewOnly":true`) {
		t.Fatalf("webhook preview = %d: %s", whRec.Code, whRec.Body.String())
	}
}

func TestCommercialOffersLoopsLaunchpadReportsAndExtensionFit(t *testing.T) {
	t.Parallel()
	appID := "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3"
	salMin, salMax := 175000, 210000
	store := &commercialTestStore{
		fakeFeatureStore: &fakeFeatureStore{
			appByID: &Application{ID: appID, JobID: "job-1", JobTitle: "Senior Platform Engineer", JobCompany: "LinearCorp", Status: "interviewing"},
			apps: []Application{
				{ID: appID, JobID: "job-1", JobTitle: "Senior Platform Engineer", JobCompany: "LinearCorp", Status: "interviewing"},
			},
			offers: []JobOfferDTO{
				{ID: "offer-1", ApplicationID: appID, CompanyName: "LinearCorp", RoleTitle: "Senior Platform Engineer", BaseSalary: 180000, EquityVestYears: 4},
			},
			salaryBenchmark: CompBenchmarkDTO{SampleSize: 6, P50: 192500, P75: 215000, P90: 230000},
			jobsPage: JobsPage{
				Jobs: []JobSummary{{
					ID: "job-1", Title: "Senior Platform Engineer", CompanyName: "LinearCorp", Country: "US",
					Status: "active", Remote: true, FirstSeenAt: time.Now(), SalaryMin: &salMin, SalaryMax: &salMax, SalaryCurrency: "USD",
				}},
				Total: 1,
			},
		},
		jobMatchData: []JobMatchData{
			{ID: "job-1", Title: "Senior Platform Engineer", CompanyName: "LinearCorp", Description: "Need Go, PostgreSQL, Kubernetes, Terraform"},
		},
		extTokenHash: extensionTokenHash("ljx_test_fit"),
		catalogMatch: CatalogMatch{
			Matched:    true,
			Confidence: "exact",
			Job:        &CatalogMatchJob{ID: "job-1", Title: "Senior Platform Engineer", Company: "LinearCorp"},
		},
		warmContacts: []extensionWarmContact{{ID: "c1", FullName: "Alex Rivera", Relationship: "referral"}},
		weeklyReport: WeeklyCareerReport{
			Pipeline: WeeklyPipelineSnapshot{AppliedInWin: 6, Interviewing: 1},
			Learning: WeeklyLearningSnapshot{ActiveStudyDays: 4, ProblemsSolvedWin: 9, OpenMistakes: 2},
		},
	}
	mux := commercialMux(store)

	// #7 Linked offer + Negotiation plan
	offRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/applications/"+appID+"/offer", "")
	if offRec.Code != http.StatusOK || !strings.Contains(offRec.Body.String(), `"offer-1"`) {
		t.Fatalf("app offer = %d: %s", offRec.Code, offRec.Body.String())
	}
	negRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/offers/negotiation-plan", `{
		"companyName":"LinearCorp","roleTitle":"Senior Platform Engineer","baseSalary":180000,"competingOfferAnnual":205000
	}`)
	if negRec.Code != http.StatusOK || !strings.Contains(negRec.Body.String(), `"recommendedCounter"`) || !strings.Contains(negRec.Body.String(), "competing_offer") {
		t.Fatalf("negotiation plan = %d: %s", negRec.Code, negRec.Body.String())
	}

	// #18 Save practice debrief to application + #16 List interview loops
	debRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/applications/"+appID+"/prep-from-session", `{
		"sessionId":"sess-99","mode":"system-design","topic":"Rate Limiter","score":82,
		"feedback":"Clear token bucket design","improvements":["Clarify Redis failover SLA"]
	}`)
	if debRec.Code != http.StatusCreated {
		t.Fatalf("prep-from-session = %d: %s", debRec.Code, debRec.Body.String())
	}
	store.fakeFeatureStore.prepNotes = append(store.fakeFeatureStore.prepNotes, InterviewPrepNoteDTO{
		ID: "note-1", ApplicationID: appID, RoundName: "Practice Debrief: Rate Limiter", RoundType: "system_design", Outcome: "passed",
		PrepChecklist: []PrepChecklistItem{{ID: "drill-1", Label: "Drill: Clarify Redis failover SLA", Done: false}},
	})
	loopRec := doJSONReq(t, mux, http.MethodGet, "/api/jobs/interviews/loops", "")
	if loopRec.Code != http.StatusOK || !strings.Contains(loopRec.Body.String(), `"thankYouPendingCount":`) {
		t.Fatalf("interview loops = %d: %s", loopRec.Code, loopRec.Body.String())
	}

	// #11 Weekly career report JSON & Markdown
	repJSON := doJSONReq(t, mux, http.MethodGet, "/api/jobs/reports/weekly?days=7", "")
	if repJSON.Code != http.StatusOK || !strings.Contains(repJSON.Body.String(), `"problemsSolvedWindow":9`) {
		t.Fatalf("weekly report json = %d: %s", repJSON.Code, repJSON.Body.String())
	}
	repCSV := doJSONReq(t, mux, http.MethodGet, "/api/jobs/reports/weekly?days=7&format=csv", "")
	if repCSV.Code != http.StatusOK || !strings.Contains(repCSV.Header().Get("Content-Type"), "text/csv") {
		t.Fatalf("weekly report csv = %d: %s", repCSV.Code, repCSV.Body.String())
	}

	// #20 Career Launchpad wizard
	padRec := doJSONReq(t, mux, http.MethodPost, "/api/jobs/launchpad", `{
		"targetRoles":["Senior Platform Engineer"],"targetTrack":"systems","workMode":"remote","country":"US","minSalary":170000,"skills":["Go"]
	}`)
	if padRec.Code != http.StatusOK || !strings.Contains(padRec.Body.String(), `"matchingJobs":1`) || len(store.prefs.Titles) != 1 {
		t.Fatalf("launchpad = %d: %s", padRec.Code, padRec.Body.String())
	}

	// #9 Extension rich job-fit
	fitReq := httptest.NewRequest(http.MethodPost, "/api/extension/v1/job-fit", strings.NewReader(`{
		"title":"Senior Platform Engineer","company":"LinearCorp","description":"Seeking Go, PostgreSQL, Kubernetes"
	}`))
	fitReq.Header.Set("Authorization", "Bearer ljx_test_fit")
	fitReq.Header.Set("Content-Type", "application/json")
	fitRec := httptest.NewRecorder()
	mux.ServeHTTP(fitRec, fitReq)
	if fitRec.Code != http.StatusOK {
		t.Fatalf("extension job-fit = %d: %s", fitRec.Code, fitRec.Body.String())
	}
	var fitBody map[string]any
	if err := json.Unmarshal(fitRec.Body.Bytes(), &fitBody); err != nil {
		t.Fatalf("decode fit: %v", err)
	}
	if matched, _ := fitBody["matched"].(bool); !matched {
		t.Fatalf("expected matched=true, got %+v", fitBody)
	}
	if warmCount, _ := fitBody["warmContactsCount"].(float64); warmCount != 1 {
		t.Fatalf("expected warmContactsCount=1, got %v", fitBody["warmContactsCount"])
	}
}

func TestLaunchpadRejectsForeignResumeBeforeSavingPreferences(t *testing.T) {
	store := &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}}
	rec := doJSONReq(t, commercialMux(store), http.MethodPost, "/api/jobs/launchpad", `{"targetRoles":["Engineer"],"resumeId":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaab"}`)
	if rec.Code != http.StatusNotFound || len(store.prefs.Titles) != 0 {
		t.Fatalf("foreign resume accepted or preferences mutated: %d %s", rec.Code, rec.Body.String())
	}
}

func TestNegotiationDraftDoesNotInventCompetingOffer(t *testing.T) {
	store := &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}}
	rec := doJSONReq(t, commercialMux(store), http.MethodPost, "/api/jobs/offers/negotiation-plan", `{"baseSalary":180000}`)
	if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "competing_offer") {
		t.Fatalf("invented competing offer: %d %s", rec.Code, rec.Body.String())
	}
}

type failingPrepExtrasStore struct{ Store }

func (failingPrepExtrasStore) FetchInterviewPrepExtras(context.Context, string, []string) (map[string]interviewPrepExtrasRow, error) {
	return nil, errors.New("storage unavailable")
}
func (failingPrepExtrasStore) UpdateInterviewPrepExtras(context.Context, string, string, bool, []PrepChecklistItem, *time.Time, bool, bool, []string) (interviewPrepExtrasRow, error) {
	return interviewPrepExtrasRow{}, errors.New("storage unavailable")
}
func TestInterviewChecklistFailureIsNotAcknowledged(t *testing.T) {
	h := newTestHandler(failingPrepExtrasStore{}, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	note := &InterviewPrepNoteDTO{ID: "note"}
	err := h.updateInterviewPrepExtras(context.Background(), proProfile().ID, note, true, []PrepChecklistItem{{ID: "one", Label: "Prepare", Done: true}}, nil, false, false, nil)
	if err == nil || len(note.PrepChecklist) != 0 {
		t.Fatalf("failed save acknowledged: note=%+v err=%v", note, err)
	}
}

// A pause saved while the pass was matching (from any server) stops the
// pass from queueing its picks; the candidate's own "queue these" still runs.
func TestPausedAutopilotQueuesNoPicks(t *testing.T) {
	store := &commercialTestStore{
		fakeFeatureStore: &fakeFeatureStore{},
		aiSettings:       AIApplySettings{Enabled: true, Mode: "auto"},
		prefs:            ApplyPreferences{AutopilotEnabled: false},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	picks := []autopilotPick{{AppID: "77777777-7777-4777-8777-777777777777", Score: 90}}
	if got := h.queueAutoMatchPicks(context.Background(), testProfileID, picks, false); len(store.reservedRuns) != 0 {
		t.Fatalf("paused autopilot queued %d runs (%+v)", len(store.reservedRuns), got)
	}
}
