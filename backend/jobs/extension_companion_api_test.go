package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

type extensionCompanionTestStore struct {
	extensionTestStore
	apps         []Application
	updatedApp   *Application
	lastUpdate   ApplicationUpdate
	coverLetters []CoverLetter
	savedAnswers []Answer
	contacts     []Contact
	touches      []ContactTouch
	messages     []EmailMessage
	interviews   []InterviewEvent
}

type companionPlanProfiles struct{ profile *profile.Profile }

func (s *companionPlanProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (s *companionPlanProfiles) ProfileByID(context.Context, string) (*profile.Profile, error) {
	return s.profile, nil
}

func (s *companionPlanProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return s.profile.HasStaffEntitlements(), nil
}

func (s *extensionCompanionTestStore) ListApplications(_ context.Context, _ string, limit, offset int, status, search string) (ApplicationsPage, error) {
	filtered := make([]Application, 0, len(s.apps))
	for _, app := range s.apps {
		if status != "" && !strings.EqualFold(app.Status, status) {
			continue
		}
		if search != "" && !strings.Contains(strings.ToLower(strings.Join([]string{
			app.JobTitle, app.JobCompany, app.CapturedLocation, app.Notes, app.CanonicalURL,
		}, " ")), strings.ToLower(search)) {
			continue
		}
		filtered = append(filtered, app)
	}
	start := min(offset, len(filtered))
	end := min(start+limit, len(filtered))
	return ApplicationsPage{
		Applications: filtered[start:end],
		Total:        len(filtered),
		Limit:        limit,
		Offset:       offset,
	}, nil
}

func (s *extensionCompanionTestStore) ApplicationStats(_ context.Context, _ string) (ApplicationCounts, error) {
	var c ApplicationCounts
	for _, a := range s.apps {
		switch a.Status {
		case "saved":
			c.Saved++
		case "applied":
			c.Applied++
		case "interviewing":
			c.Interviewing++
		case "offer":
			c.Offer++
		case "rejected":
			c.Rejected++
		case "withdrawn":
			c.Withdrawn++
		}
	}
	return c, nil
}

func (s *extensionCompanionTestStore) UpdateApplication(_ context.Context, id, _ string, upd ApplicationUpdate) (*Application, error) {
	s.lastUpdate = upd
	if s.updatedApp != nil {
		return s.updatedApp, nil
	}
	out := Application{ID: id, Status: "saved", JobTitle: "Staff Engineer", JobCompany: "Acme"}
	if upd.Status != nil {
		out.Status = *upd.Status
	}
	if upd.Notes != nil {
		out.Notes = *upd.Notes
	}
	return &out, nil
}

func (s *extensionCompanionTestStore) ListInterviewEvents(_ context.Context, _ string, _ bool) ([]InterviewEvent, error) {
	return s.interviews, nil
}

func (s *extensionCompanionTestStore) ListCoverLetters(_ context.Context, _ string) ([]CoverLetter, error) {
	return s.coverLetters, nil
}

func (s *extensionCompanionTestStore) CreateCoverLetter(_ context.Context, _ string, jobID *string, title, jobTitle, jobCompany, body, tone, source, model string) (CoverLetter, error) {
	cl := CoverLetter{
		ID:         "44444444-4444-4444-4444-444444444444",
		JobID:      jobID,
		Title:      title,
		JobTitle:   jobTitle,
		JobCompany: jobCompany,
		Body:       body,
		Tone:       tone,
		Source:     source,
		Model:      model,
		CreatedAt:  time.Now().UTC(),
		UpdatedAt:  time.Now().UTC(),
	}
	s.coverLetters = append(s.coverLetters, cl)
	return cl, nil
}

func (s *extensionCompanionTestStore) ListAnswers(_ context.Context, _ string) ([]Answer, error) {
	return s.savedAnswers, nil
}

func (s *extensionCompanionTestStore) CreateAnswer(_ context.Context, _, category, question, answer string, isDefault bool) (Answer, error) {
	a := Answer{
		ID:        "55555555-5555-5555-5555-555555555555",
		Category:  category,
		Question:  question,
		Answer:    answer,
		IsDefault: isDefault,
		CreatedAt: time.Now().UTC(),
		UpdatedAt: time.Now().UTC(),
	}
	s.savedAnswers = append(s.savedAnswers, a)
	return a, nil
}

func (s *extensionCompanionTestStore) ListContacts(_ context.Context, _, _, _ string) ([]Contact, error) {
	return s.contacts, nil
}

func (s *extensionCompanionTestStore) GetContact(_ context.Context, id, _ string) (*Contact, error) {
	for i := range s.contacts {
		if s.contacts[i].ID == id {
			return &s.contacts[i], nil
		}
	}
	return nil, nil
}

func (s *extensionCompanionTestStore) FindContactDuplicate(_ context.Context, _, _, _ string) (*Contact, error) {
	return nil, nil
}

func (s *extensionCompanionTestStore) CreateContact(_ context.Context, in ContactInput) (Contact, error) {
	c := Contact{
		ID:           "66666666-6666-6666-6666-666666666666",
		CompanyName:  in.CompanyName,
		FullName:     in.FullName,
		Role:         in.Role,
		Email:        in.Email,
		LinkedInURL:  in.LinkedInURL,
		Relationship: in.Relationship,
		Source:       in.Source,
		Notes:        in.Notes,
	}
	s.contacts = append(s.contacts, c)
	return c, nil
}

func (s *extensionCompanionTestStore) UpdateContact(_ context.Context, _ ContactInput) (*Contact, error) {
	return nil, nil
}

func (s *extensionCompanionTestStore) DeleteContact(_ context.Context, _, _ string) (bool, error) {
	return false, nil
}

func (s *extensionCompanionTestStore) AttachContact(_ context.Context, _, _, _ string) (bool, error) {
	return true, nil
}

func (s *extensionCompanionTestStore) DetachContact(_ context.Context, _, _, _ string) (bool, error) {
	return false, nil
}

func (s *extensionCompanionTestStore) ListContactTouches(_ context.Context, _, _ string) ([]ContactTouch, error) {
	return s.touches, nil
}

func (s *extensionCompanionTestStore) CreateContactTouch(_ context.Context, in ContactTouchInput) (*ContactTouch, error) {
	t := ContactTouch{
		ID:            1,
		ContactID:     in.ContactID,
		ApplicationID: in.ApplicationID,
		Channel:       in.Channel,
		Direction:     in.Direction,
		Summary:       in.Summary,
	}
	s.touches = append(s.touches, t)
	return &t, nil
}

func (s *extensionCompanionTestStore) ListDueFollowUps(_ context.Context, _ string, _ time.Time) ([]FollowUp, error) {
	return nil, nil
}

func (s *extensionCompanionTestStore) ListApplicationFollowUps(_ context.Context, _, _ string) ([]FollowUp, error) {
	return nil, nil
}

func (s *extensionCompanionTestStore) SearchEmailMessages(_ context.Context, _, _, _ string, _, _ int32) ([]EmailMessage, error) {
	return s.messages, nil
}

func (s *extensionCompanionTestStore) CountEmailUnread(_ context.Context, _ string) (int, error) {
	return len(s.messages), nil
}

type fakeExtensionResumeLookup struct {
	ResumeSource
	resumeID string
	catalog  json.RawMessage
	mapping  json.RawMessage
}

func (f *fakeExtensionResumeLookup) LatestResumeIDForOwner(_ context.Context, _ string) (string, bool, error) {
	if f.resumeID == "" {
		return "", false, nil
	}
	return f.resumeID, true, nil
}

func (f *fakeExtensionResumeLookup) ResumeMappingForOwner(_ context.Context, id, _ string) (json.RawMessage, bool, error) {
	if id == f.resumeID {
		return f.mapping, true, nil
	}
	return nil, false, nil
}

func (f *fakeExtensionResumeLookup) ResumeVariantMappingForOwner(_ context.Context, _, _ string) (json.RawMessage, bool, error) {
	return f.mapping, true, nil
}

func (f *fakeExtensionResumeLookup) ResumeVariantOwnedBy(_ context.Context, _, _ string) (bool, error) {
	return true, nil
}

func (f *fakeExtensionResumeLookup) ExtensionResumeCatalog(_ context.Context, _ string) (json.RawMessage, error) {
	return f.catalog, nil
}

func (f *fakeExtensionResumeLookup) ResumeFileForOwner(_ context.Context, id, _ string) (string, string, []byte, bool, error) {
	if id == f.resumeID {
		return "alex_resume.pdf", "application/pdf", []byte("%PDF-1.4 mock"), true, nil
	}
	return "", "", nil, false, nil
}

func TestExtensionCompanionEndpoints(t *testing.T) {
	t.Parallel()
	const token = "ljx_companion-token"
	yes := true
	no := false
	store := &extensionCompanionTestStore{
		extensionTestStore: extensionTestStore{
			authTokenHash: extensionTokenHash(token),
			applicantProfile: ApplicantProfile{
				ProfileID:         proProfile().ID,
				FullName:          "Alex Rivera",
				Email:             "alex@example.com",
				ApplyInboxAddress: "alex_apply@careers.linearbits.com",
				ApplyInboxEnabled: true,
				WorkAuthorized:    &yes,
				NeedsSponsorship:  &no,
				SalaryExpectation: "$210,000",
				LinkedInURL:       "https://www.linkedin.com/in/alex-rivera",
			},
			captureRecord: &ExtensionCaptureRecord{
				ApplicationID: "33333333-3333-3333-3333-333333333333",
				CanonicalURL:  "https://boards.greenhouse.io/acme/jobs/99",
				ATSProvider:   "greenhouse",
			},
			application: &Application{
				ID:         "33333333-3333-3333-3333-333333333333",
				Status:     "applied",
				JobTitle:   "Staff Platform Engineer",
				JobCompany: "Acme",
			},
		},
		apps: []Application{
			{
				ID:           "33333333-3333-3333-3333-333333333333",
				Status:       "applied",
				JobTitle:     "Staff Platform Engineer",
				JobCompany:   "Acme",
				CanonicalURL: "https://boards.greenhouse.io/acme/jobs/99",
				ATSProvider:  "greenhouse",
			},
		},
		savedAnswers: []Answer{
			{
				ID:       "ans-1",
				Category: "motivation",
				Question: "Why do you want to work at Acme?",
				Answer:   "I love distributed infrastructure at scale.",
			},
		},
		messages: []EmailMessage{
			{
				ID:          101,
				ThreadID:    "thr-1",
				Direction:   "inbound",
				FromAddress: "no-reply@greenhouse.io",
				Subject:     "Your Acme security code: 842917",
				BodyText:    "Enter verification code 842917 or click https://boards.greenhouse.io/verify/abc123 to confirm.",
				ReceivedAt:  time.Now().UTC(),
				// The receiving server authenticated the sender (DKIM pass).
				SenderVerified: true,
			},
		},
	}

	resumes := &fakeExtensionResumeLookup{
		resumeID: "11111111-1111-1111-1111-111111111111",
		catalog:  json.RawMessage(`[{"id":"11111111-1111-1111-1111-111111111111","title":"Staff Infrastructure Resume","fileName":"alex_resume.pdf","contentType":"application/pdf","hasFile":true,"variants":[]}]`),
		mapping: json.RawMessage(`{
			"basics":{"name":"Alex Rivera","label":"Staff Platform Engineer"},
			"skills":[{"name":"Backend","keywords":["Go","Kubernetes","PostgreSQL","Terraform"]}],
			"work":[{"company":"CloudCorp","position":"Senior Platform Engineer","summary":"Built Kubernetes and Go microservices with PostgreSQL."}]
		}`),
	}

	handler := newTestHandler(store, fakeAuth{p: proProfile()}, resumes, nil, nil, nil)
	mux := http.NewServeMux()
	handler.Register(mux)

	authed := func(method, path, body string) *httptest.ResponseRecorder {
		var r *bytes.Reader
		if body != "" {
			r = bytes.NewReader([]byte(body))
		} else {
			r = bytes.NewReader(nil)
		}
		req := httptest.NewRequest(method, path, r)
		req.Header.Set("Authorization", "Bearer "+token)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}

	// 1. Pipeline list + counts + server-side status & query filtering
	appsRes := authed(http.MethodGet, "/api/extension/v1/applications?limit=20&status=applied&q=Acme", "")
	if appsRes.Code != http.StatusOK || !strings.Contains(appsRes.Body.String(), `"Staff Platform Engineer"`) {
		t.Fatalf("GET /applications status=%d body=%s", appsRes.Code, appsRes.Body.String())
	}
	appsFilteredOut := authed(http.MethodGet, "/api/extension/v1/applications?limit=20&status=offer", "")
	if appsFilteredOut.Code != http.StatusOK || !strings.Contains(appsFilteredOut.Body.String(), `"total":0`) {
		t.Fatalf("GET /applications?status=offer status=%d body=%s", appsFilteredOut.Code, appsFilteredOut.Body.String())
	}

	// 2. PATCH application status (all 6 statuses including interviewing) + notes
	patchRes := authed(http.MethodPatch, "/api/extension/v1/applications/33333333-3333-3333-3333-333333333333", `{"status":"interviewing","notes":"Recruiter screen Friday 2pm"}`)
	if patchRes.Code != http.StatusOK || !strings.Contains(patchRes.Body.String(), `"interviewing"`) || !strings.Contains(patchRes.Body.String(), `"Recruiter screen Friday 2pm"`) {
		t.Fatalf("PATCH /applications/{id} status=%d body=%s", patchRes.Code, patchRes.Body.String())
	}

	// 3. Batch status lookup for job feed duplicate badges
	batchRes := authed(http.MethodPost, "/api/extension/v1/applications/batch-status", `{"items":[{"key":"card-1","url":"https://boards.greenhouse.io/acme/jobs/99","ats":"greenhouse"}]}`)
	if batchRes.Code != http.StatusOK || !strings.Contains(batchRes.Body.String(), `"tracked":true`) {
		t.Fatalf("POST /applications/batch-status status=%d body=%s", batchRes.Code, batchRes.Body.String())
	}

	// 4. Resume catalog, active resume persistence (`PUT /resumes/active`), & binary download
	resList := authed(http.MethodGet, "/api/extension/v1/resumes", "")
	if resList.Code != http.StatusOK || !strings.Contains(resList.Body.String(), `"Staff Infrastructure Resume"`) {
		t.Fatalf("GET /resumes status=%d body=%s", resList.Code, resList.Body.String())
	}
	setActive := authed(http.MethodPut, "/api/extension/v1/resumes/active", `{"resumeId":"11111111-1111-1111-1111-111111111111","variantId":"22222222-2222-2222-2222-222222222222"}`)
	if setActive.Code != http.StatusOK || !strings.Contains(setActive.Body.String(), `"activeResumeId":"11111111-1111-1111-1111-111111111111"`) || !strings.Contains(setActive.Body.String(), `"activeResumeVariantId":"22222222-2222-2222-2222-222222222222"`) {
		t.Fatalf("PUT /resumes/active status=%d body=%s", setActive.Code, setActive.Body.String())
	}
	bootAfterActive := authed(http.MethodGet, "/api/extension/v1/bootstrap", "")
	if bootAfterActive.Code != http.StatusOK || !strings.Contains(bootAfterActive.Body.String(), `"activeResumeVariantId":"22222222-2222-2222-2222-222222222222"`) {
		t.Fatalf("GET /bootstrap after active resume status=%d body=%s", bootAfterActive.Code, bootAfterActive.Body.String())
	}
	resFile := authed(http.MethodGet, "/api/extension/v1/resumes/11111111-1111-1111-1111-111111111111/file", "")
	if resFile.Code != http.StatusOK || !strings.HasPrefix(resFile.Body.String(), "%PDF-1.4") {
		t.Fatalf("GET /resumes/{id}/file status=%d", resFile.Code)
	}

	// 5. Server-backed ATS Score
	atsRes := authed(http.MethodPost, "/api/extension/v1/ats-score", `{
		"title":"Staff Platform Engineer",
		"company":"Acme",
		"description":"We need a Staff Platform Engineer skilled in Go, Kubernetes, PostgreSQL, Terraform, and Kafka."
	}`)
	if atsRes.Code != http.StatusOK || !strings.Contains(atsRes.Body.String(), `"matchedSkills"`) {
		t.Fatalf("POST /ats-score status=%d body=%s", atsRes.Code, atsRes.Body.String())
	}

	// 6. Tailored Cover Letter Generation + Vault Save
	clRes := authed(http.MethodPost, "/api/extension/v1/cover-letters/generate", `{
		"jobTitle":"Staff Platform Engineer",
		"company":"Acme",
		"jobDescription":"Build Go and Kubernetes infrastructure at scale.",
		"tone":"confident",
		"save":true
	}`)
	if clRes.Code != http.StatusOK || !strings.Contains(clRes.Body.String(), `"coverLetter"`) || len(store.coverLetters) != 1 {
		t.Fatalf("POST /cover-letters/generate status=%d body=%s", clRes.Code, clRes.Body.String())
	}

	// 7. Smart Screening Answer Suggest (saved answer, verified profile, and safe fallback) + Save Answer
	sugLib := authed(http.MethodPost, "/api/extension/v1/answers/suggest", `{"question":"Why do you want to work at Acme?"}`)
	if sugLib.Code != http.StatusOK || !strings.Contains(sugLib.Body.String(), `"source":"library"`) {
		t.Fatalf("POST /answers/suggest library status=%d body=%s", sugLib.Code, sugLib.Body.String())
	}
	sugVault := authed(http.MethodPost, "/api/extension/v1/answers/suggest", `{"question":"Will you require visa sponsorship in the future?"}`)
	if sugVault.Code != http.StatusOK || !strings.Contains(sugVault.Body.String(), `"source":"profile"`) || !strings.Contains(sugVault.Body.String(), `"answer":"No"`) {
		t.Fatalf("POST /answers/suggest vault status=%d body=%s", sugVault.Code, sugVault.Body.String())
	}
	store.applicantProfile.NeedsSponsorship = nil
	sugUnknown := authed(http.MethodPost, "/api/extension/v1/answers/suggest", `{"question":"Will you require visa sponsorship in the future?"}`)
	if sugUnknown.Code != http.StatusOK || !strings.Contains(sugUnknown.Body.String(), `"source":"none"`) || !strings.Contains(sugUnknown.Body.String(), `"answer":""`) {
		t.Fatalf("unknown sponsorship must ask candidate: status=%d body=%s", sugUnknown.Code, sugUnknown.Body.String())
	}
	store.applicantProfile.NeedsSponsorship = &no
	sugCurrentPay := authed(http.MethodPost, "/api/extension/v1/answers/suggest", `{"question":"What was your previous salary?"}`)
	if sugCurrentPay.Code != http.StatusOK || !strings.Contains(sugCurrentPay.Body.String(), `"source":"none"`) {
		t.Fatalf("previous salary must not use desired pay: status=%d body=%s", sugCurrentPay.Code, sugCurrentPay.Body.String())
	}
	sugOtherEmployer := authed(http.MethodPost, "/api/extension/v1/answers/suggest", `{"question":"Why do you want to work at Beta?","company":"Beta"}`)
	if sugOtherEmployer.Code != http.StatusOK || !strings.Contains(sugOtherEmployer.Body.String(), `"source":"template"`) || strings.Contains(sugOtherEmployer.Body.String(), "Acme") {
		t.Fatalf("saved Acme answer must not be reused for Beta: status=%d body=%s", sugOtherEmployer.Code, sugOtherEmployer.Body.String())
	}
	sugProject := authed(http.MethodPost, "/api/extension/v1/answers/suggest", `{"question":"Tell us about a production incident you led."}`)
	if sugProject.Code != http.StatusOK || !strings.Contains(sugProject.Body.String(), `"source":"none"`) || !strings.Contains(sugProject.Body.String(), `"answer":""`) {
		t.Fatalf("unknown project must not be invented: status=%d body=%s", sugProject.Code, sugProject.Body.String())
	}
	saveAns := authed(http.MethodPost, "/api/extension/v1/answers", `{"category":"screening","question":"Earliest start date?","answer":"Within 2 weeks"}`)
	if saveAns.Code != http.StatusCreated {
		t.Fatalf("POST /answers status=%d body=%s", saveAns.Code, saveAns.Body.String())
	}
	beforeAnswers := len(store.savedAnswers)
	unfinishedAnswer := authed(http.MethodPost, "/api/extension/v1/answers", `{"category":"screening","question":"Describe a project","answer":"I led [[project]]."}`)
	if unfinishedAnswer.Code != http.StatusBadRequest || len(store.savedAnswers) != beforeAnswers {
		t.Fatalf("unfinished extension answer was saved: status=%d body=%s", unfinishedAnswer.Code, unfinishedAnswer.Body.String())
	}
	beforeLetters := len(store.coverLetters)
	unfinishedLetter := authed(http.MethodPost, "/api/extension/v1/cover-letters/generate", `{"jobTitle":"Engineer","company":"Acme","body":"Dear team, {{role}}","save":true}`)
	if unfinishedLetter.Code != http.StatusUnprocessableEntity || len(store.coverLetters) != beforeLetters {
		t.Fatalf("unfinished extension letter was saved: status=%d body=%s", unfinishedLetter.Code, unfinishedLetter.Body.String())
	}

	// 8. Contacts clipper + initial touch log
	contactRes := authed(http.MethodPost, "/api/extension/v1/contacts", `{
		"fullName":"Jordan Lee",
		"companyName":"Acme",
		"role":"Staff Technical Recruiter",
		"linkedinUrl":"https://www.linkedin.com/in/jordan-lee",
		"relationship":"recruiter",
		"touchChannel":"linkedin",
		"touchSummary":"Clipped recruiter from job page"
	}`)
	if contactRes.Code != http.StatusCreated || len(store.contacts) != 1 || len(store.touches) != 1 {
		t.Fatalf("POST /contacts status=%d body=%s", contactRes.Code, contactRes.Body.String())
	}

	// 9. Apply-Inbox OTP & Magic-Link extraction HUD
	inboxRes := authed(http.MethodGet, "/api/extension/v1/inbox/summary", "")
	if inboxRes.Code != http.StatusOK || !strings.Contains(inboxRes.Body.String(), `"842917"`) || !strings.Contains(inboxRes.Body.String(), `"https://boards.greenhouse.io/verify/abc123"`) || !strings.Contains(inboxRes.Body.String(), `"senderVerified":true`) {
		t.Fatalf("GET /inbox/summary status=%d body=%s", inboxRes.Code, inboxRes.Body.String())
	}

	// 10.Expanded ATS normalization (24+ enterprise ATS platforms)
	for _, provider := range []string{"icims", "taleo", "bamboohr", "workable", "rippling", "gem", "jobvite", "personio", "pinpoint", "dover"} {
		if got := normalizeExtensionATS(provider); got != provider {
			t.Fatalf("normalizeExtensionATS(%q) = %q", provider, got)
		}
	}
}

func TestExtensionCoverLetterUsesPlatformAIOnlyForStaff(t *testing.T) {
	t.Setenv("BILLING_DEV_UNLOCK", "")
	blank := fallbackExtensionCoverLetter(nil, nil, "", "", "", "concise")
	if !strings.Contains(blank, "Dear hiring team,") || !strings.Contains(blank, "this opportunity") || strings.Contains(blank, "this role position") {
		t.Fatalf("fallback without job context is malformed: %q", blank)
	}
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		requests.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": "Dear Acme team, I am applying for the Engineer role."}}},
		})
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL)

	const token = "ljx_cover-letter-plan-test"
	store := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
		authTokenHash:    extensionTokenHash(token),
		applicantProfile: ApplicantProfile{FullName: "Alex Rivera"},
	}}
	resumes := &fakeExtensionResumeLookup{
		resumeID: "11111111-1111-1111-1111-111111111111",
		mapping:  json.RawMessage(`{"skills":[{"name":"Backend","keywords":["Go"]}]}`),
	}
	profiles := &companionPlanProfiles{profile: &profile.Profile{ID: proProfile().ID, PlanID: "free"}}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, resumes, profiles, resumeopenai.NewClientWithKey("platform-test"), nil)
	mux := http.NewServeMux()
	h.Register(mux)
	request := func() map[string]any {
		t.Helper()
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/cover-letters/generate", bytes.NewBufferString(`{"jobTitle":"Engineer","company":"Acme","jobDescription":"Build Go services.","resumeId":"11111111-1111-1111-1111-111111111111"}`))
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("cover letter status %d: %s", rec.Code, rec.Body.String())
		}
		var body map[string]any
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body
	}

	free := request()
	if free["source"] != "template" || requests.Load() != 0 {
		t.Fatalf("free profile used platform AI: source=%v requests=%d", free["source"], requests.Load())
	}
	for _, invented := range []string{"hands-on engineering", "shipping reliable, measurable outcomes", "contribute immediately"} {
		if strings.Contains(free["body"].(string), invented) {
			t.Fatalf("fallback invented an achievement: %q", free["body"])
		}
	}
	profiles.profile.PlanID = "pro"
	profiles.profile.SubscriptionStatus = "active"
	if paid := request(); paid["source"] != "template" || requests.Load() != 0 {
		t.Fatalf("Pro member used platform AI: source=%v requests=%d", paid["source"], requests.Load())
	}
	profiles.profile.AdminRole = profile.RoleAdmin
	staff := request()
	if staff["source"] != "ai" || requests.Load() != 1 {
		t.Fatalf("staff profile did not use platform AI: source=%v requests=%d", staff["source"], requests.Load())
	}
}

func TestExtensionCreateContactRejectsInvalidApplicationID(t *testing.T) {
	const token = "ljx_contact-bad-appid"
	store := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
		authTokenHash: extensionTokenHash(token),
	}}
	mux := extensionTestMux(store)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/contacts", strings.NewReader(`{"fullName":"Jordan Lee","applicationId":"not-a-uuid"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want 400; body=%s", rec.Code, rec.Body.String())
	}
}

// The store drops a malformed filter, so passing one through listed every contact.
func TestExtensionListContactsRejectsMalformedFilter(t *testing.T) {
	const token = "ljx_contact-bad-filter"
	store := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
		authTokenHash: extensionTokenHash(token),
	}}
	mux := extensionTestMux(store)
	for _, query := range []string{"applicationId=local-123", "companyId=acme"} {
		req := httptest.NewRequest(http.MethodGet, "/api/extension/v1/contacts?"+query, nil)
		req.Header.Set("Authorization", "Bearer "+token)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("%s: status = %d, want 400; body=%s", query, rec.Code, rec.Body.String())
		}
	}
}

// jobtrace_contacts.source must be one of manual/import/mail_thread/
// interview_event: a clipped contact used to insert an empty source.
func TestExtensionCreateContactStoresManualSource(t *testing.T) {
	const token = "ljx_contact-source"
	store := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
		authTokenHash: extensionTokenHash(token),
	}}
	mux := extensionTestMux(store)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/contacts", strings.NewReader(`{"fullName":"Jordan Lee","companyName":"Acme"}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusCreated || len(store.contacts) != 1 {
		t.Fatalf("status = %d, want 201; body=%s", rec.Code, rec.Body.String())
	}
	if got := store.contacts[0]; got.Source != "manual" || got.Relationship != "unknown" {
		t.Fatalf("contact stored source=%q relationship=%q, want manual/unknown", got.Source, got.Relationship)
	}
}

// jobtrace_cover_letters.source takes only ai or manual: the non-AI fallback
// letter is saved as manual while the response still reports a template.
func TestExtensionFallbackCoverLetterSavesAsManual(t *testing.T) {
	const token = "ljx_fallback-letter"
	store := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{
		authTokenHash: extensionTokenHash(token),
	}}
	mux := extensionTestMux(store)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/cover-letters/generate", strings.NewReader(`{"jobTitle":"Engineer","company":"Acme","jobDescription":"Build Go services.","save":true}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK || len(store.coverLetters) != 1 {
		t.Fatalf("status = %d, want 200 with one saved letter; body=%s", rec.Code, rec.Body.String())
	}
	var body struct {
		Source string `json:"source"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Source != "template" {
		t.Fatalf("response source = %q, want template", body.Source)
	}
	if got := store.coverLetters[0].Source; got != "manual" {
		t.Fatalf("stored source = %q, want manual", got)
	}
}

// privateClipStore holds another member's private extension clip: listed by id
// (ListJobsForMatch does not filter by owner) but not visible to the caller.
type privateClipStore struct {
	*extensionCompanionTestStore
}

func (s privateClipStore) ListJobsForMatch(context.Context, []string) ([]JobMatchData, error) {
	return []JobMatchData{{ID: "00000000-0000-4000-8000-0000000000c1", Title: "Secret Staff Role", CompanyName: "Stealth Co", Description: "Private notes."}}, nil
}

func (s privateClipStore) JobVisibleTo(context.Context, string, string) (bool, error) {
	return false, nil
}

func TestExtensionCoverLetterIgnoresAnotherMembersPrivateJob(t *testing.T) {
	const token = "ljx_private-clip"
	inner := &extensionCompanionTestStore{extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash(token)}}
	mux := extensionTestMux(privateClipStore{inner})
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/cover-letters/generate",
		strings.NewReader(`{"jobId":"00000000-0000-4000-8000-0000000000c1","company":"Acme","save":true}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if strings.Contains(rec.Body.String(), "Secret Staff Role") || strings.Contains(rec.Body.String(), "Stealth Co") {
		t.Fatalf("private clip leaked into the response: %s", rec.Body.String())
	}
	for _, letter := range inner.coverLetters {
		if letter.JobID != nil {
			t.Fatalf("saved letter linked to another member's job %q", *letter.JobID)
		}
	}
}

type parentCheckedResumeLookup struct {
	*fakeExtensionResumeLookup
	parentByVariant map[string]string
}

func (p *parentCheckedResumeLookup) ResumeVariantParentID(_ context.Context, variantID, _ string) (string, bool, error) {
	id, ok := p.parentByVariant[variantID]
	return id, ok, nil
}

func TestExtensionVariantParentValidationAndLegacyUrlsBatchStatus(t *testing.T) {
	t.Parallel()
	const token = "ljx_variant-parent"
	resumeA := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1"
	resumeB := "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2"
	variantB := "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2"

	store := &extensionCompanionTestStore{
		extensionTestStore: extensionTestStore{
			authTokenHash: extensionTokenHash(token),
			captureRecord: &ExtensionCaptureRecord{
				ApplicationID: "33333333-3333-3333-3333-333333333333",
				CanonicalURL:  "https://boards.greenhouse.io/acme/jobs/77",
				ATSProvider:   "greenhouse",
			},
			application: &Application{
				ID:           "33333333-3333-3333-3333-333333333333",
				Status:       "saved",
				JobTitle:     "Go Engineer",
				JobCompany:   "Acme",
				CanonicalURL: "https://boards.greenhouse.io/acme/jobs/77",
				Notes:        "Ask about Go runtime",
				Tags:         []string{"remote"},
			},
			applicantProfile: ApplicantProfile{
				ProfileID: proProfile().ID,
				Extra: json.RawMessage(`{
					"activeResumeId": "` + resumeA + `",
					"activeResumeVariantId": "` + variantB + `"
				}`),
			},
		},
		apps: []Application{
			{
				ID:           "33333333-3333-3333-3333-333333333333",
				Status:       "saved",
				JobTitle:     "Go Engineer",
				JobCompany:   "Acme",
				CanonicalURL: "https://boards.greenhouse.io/acme/jobs/77",
				Notes:        "Ask about Go runtime",
				Tags:         []string{"remote"},
			},
		},
	}
	resumes := &parentCheckedResumeLookup{
		fakeExtensionResumeLookup: &fakeExtensionResumeLookup{
			resumeID: resumeA,
			mapping:  json.RawMessage(`{"skills":[{"name":"Go"}]}`),
		},
		parentByVariant: map[string]string{variantB: resumeB},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, resumes, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	// 1. Cross-resume active variant is dropped rather than mixed across resumes.
	prefRes, prefVar, found, err := h.preferredExtensionResumeSelection(context.Background(), proProfile().ID)
	if err != nil || !found || prefRes != resumeA || prefVar != "" {
		t.Fatalf("preferred selection = (%q, %q, %v, %v), want (%q, \"\", true, nil)", prefRes, prefVar, found, err, resumeA)
	}

	// 2. Setting active resume rejects a variant belonging to a different resume.
	putReq := httptest.NewRequest(http.MethodPut, "/api/extension/v1/resumes/active",
		strings.NewReader(`{"resumeId":"`+resumeA+`","variantId":"`+variantB+`"}`))
	putReq.Header.Set("Authorization", "Bearer "+token)
	putRec := httptest.NewRecorder()
	mux.ServeHTTP(putRec, putReq)
	if putRec.Code != http.StatusBadRequest {
		t.Fatalf("mismatched variant status = %d, want 400; body=%s", putRec.Code, putRec.Body.String())
	}

	// 3. Resolving only variantId recovers parent resumeID.
	resolvedID, _, resolvedOK, rerr := h.resolveExtensionResumeMapping(context.Background(), proProfile().ID, "", variantB)
	if rerr != nil || !resolvedOK || resolvedID != resumeB {
		t.Fatalf("resolved variant parent = (%q, %v, %v), want %q", resolvedID, resolvedOK, rerr, resumeB)
	}

	// 4. Legacy {urls:[...]} batch-status request also matches tracked apps.
	batchReq := httptest.NewRequest(http.MethodPost, "/api/extension/v1/applications/batch-status",
		strings.NewReader(`{"urls":["https://boards.greenhouse.io/acme/jobs/77?utm_source=feed"]}`))
	batchReq.Header.Set("Authorization", "Bearer "+token)
	batchRec := httptest.NewRecorder()
	mux.ServeHTTP(batchRec, batchReq)
	if batchRec.Code != http.StatusOK || !strings.Contains(batchRec.Body.String(), `"status":"saved"`) {
		t.Fatalf("batch-status = %d %s", batchRec.Code, batchRec.Body.String())
	}
}

func TestExtensionSuggestAnswerMatchesOptionsForSelectFields(t *testing.T) {
	t.Parallel()
	const token = "ljx_suggest-select"
	yes := true
	store := &extensionCompanionTestStore{
		extensionTestStore: extensionTestStore{
			authTokenHash: extensionTokenHash(token),
			applicantProfile: ApplicantProfile{
				ProfileID:           proProfile().ID,
				FullName:            "Alex Rivera",
				Email:               "alex@example.com",
				WorkAuthorized:      &yes,
				AuthorizedCountries: []string{"US"},
			},
		},
	}
	mux := extensionTestMux(store)
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/answers/suggest", strings.NewReader(`{
		"question":"Are you legally authorized to work in the United States?",
		"type":"select",
		"options":["Yes, I am authorized","No, I require sponsorship"]
	}`))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	if !strings.Contains(rec.Body.String(), `"answer":"Yes, I am authorized"`) && !strings.Contains(rec.Body.String(), `"answer":"Yes"`) {
		t.Fatalf("unexpected suggest answer body: %s", rec.Body.String())
	}
}

func TestExtensionExternalJobIDDropsSharedPathWords(t *testing.T) {
	for _, c := range []struct{ ats, id, want string }{
		{"successfactors", "career", ""},
		{"successfactors", "acme:111", "acme:111"},
		{"ziprecruiter", "jobs-search", ""},
		{"ziprecruiter", "a1b2", "a1b2"},
		{"ashby", "no-digits", "no-digits"},
		{"generic", "123", ""},
	} {
		if got := extensionExternalJobID(c.ats, c.id); got != c.want {
			t.Fatalf("%s %q = %q, want %q", c.ats, c.id, got, c.want)
		}
	}
}
