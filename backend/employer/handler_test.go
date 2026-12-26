package employer

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/internal/postingtext"
)

type candidateReplyAuth struct {
	profile *profile.Profile
	code    int
	message string
}

func (a candidateReplyAuth) ProfileFromRequest(context.Context, *http.Request) (*profile.Profile, int, string) {
	return a.profile, a.code, a.message
}

func (a candidateReplyAuth) SessionsEnabled() bool { return true }

func TestAccessCapabilities(t *testing.T) {
	tests := []struct {
		role       string
		admin      bool
		publish    bool
		applicants bool
	}{
		{role: RoleOwner, admin: true, publish: true, applicants: true},
		{role: RoleAdmin, admin: true, publish: true, applicants: true},
		{role: RoleRecruiter, publish: true, applicants: true},
		{role: RoleHiringManager, applicants: true},
	}
	for _, test := range tests {
		t.Run(test.role, func(t *testing.T) {
			access := Access{Role: test.role}
			if got := access.CanAdminister(); got != test.admin {
				t.Fatalf("CanAdminister() = %v, want %v", got, test.admin)
			}
			if got := access.CanPublish(); got != test.publish {
				t.Fatalf("CanPublish() = %v, want %v", got, test.publish)
			}
			if got := access.CanWorkWithApplicants(); got != test.applicants {
				t.Fatalf("CanWorkWithApplicants() = %v, want %v", got, test.applicants)
			}
		})
	}
}

func TestInterviewValidation(t *testing.T) {
	now := time.Date(2026, 7, 27, 12, 0, 0, 0, time.UTC)
	valid := EmployerInterview{
		StartsAt: now.Add(time.Hour), EndsAt: now.Add(2 * time.Hour),
		Timezone: "America/Chicago", MeetingURL: "https://meet.example.com/interview",
		Status: "scheduled",
	}
	if !validInterview(valid, now) {
		t.Fatal("valid interview was rejected")
	}
	invalid := valid
	invalid.EndsAt = invalid.StartsAt
	if validInterview(invalid, now) {
		t.Fatal("zero-duration interview was accepted")
	}
}

func TestVerifiedOrganizationStates(t *testing.T) {
	for _, status := range []string{"verified", "manual_verified"} {
		if !(Access{VerificationStatus: status}).Verified() {
			t.Fatalf("%q should be verified", status)
		}
	}
	for _, status := range []string{"unverified", "pending", "manual_pending", "rejected"} {
		if (Access{VerificationStatus: status}).Verified() {
			t.Fatalf("%q should not be verified", status)
		}
	}
}

func TestNormalizeDomain(t *testing.T) {
	for _, input := range []string{"example.com", "https://jobs.example.com/path", "EXAMPLE.CO.UK."} {
		if _, ok := normalizeDomain(input); !ok {
			t.Fatalf("normalizeDomain(%q) rejected a valid domain", input)
		}
	}
	for _, input := range []string{"localhost", "127.0.0.1", "https://", "bad_domain.com"} {
		if _, ok := normalizeDomain(input); ok {
			t.Fatalf("normalizeDomain(%q) accepted an invalid domain", input)
		}
	}
}

func TestPostingValidation(t *testing.T) {
	valid := normalizePostingInput(PostingInput{
		Title:              "Senior Platform Engineer",
		Location:           "Chicago, IL",
		WorkMode:           "hybrid",
		EmploymentType:     "full_time",
		Description:        "Build and operate reliable services used by customers around the world.",
		ScreeningQuestions: json.RawMessage(`[]`),
		ApplicationRoute:   "internal",
	})
	if err := validatePostingInput(valid, true); err != nil {
		t.Fatalf("valid posting: %v", err)
	}
	invalid := valid
	invalid.ApplicationRoute = "external"
	invalid.ApplyURL = ""
	if err := validatePostingInput(invalid, true); !errors.Is(err, ErrInvalidPosting) {
		t.Fatalf("invalid route error = %v", err)
	}
	invalid = valid
	invalid.ApplicationRoute = "external"
	invalid.ApplyURL = "javascript:alert(1)"
	if err := validatePostingInput(invalid, true); !errors.Is(err, ErrInvalidPosting) {
		t.Fatalf("unsafe URL error = %v", err)
	}
	invalid = valid
	invalid.ApplicationRoute = "email"
	invalid.ApplyEmail = "not-an-email"
	if err := validatePostingInput(invalid, true); !errors.Is(err, ErrInvalidPosting) {
		t.Fatalf("invalid email error = %v", err)
	}
	for _, unsafeEmail := range []string{
		"Candidate <candidate@example.com>",
		"candidate @example.com",
		"candidate@example.com\nBcc:other@example.com",
		"candidate@@example.com",
	} {
		invalid.ApplyEmail = unsafeEmail
		if err := validatePostingInput(invalid, true); !errors.Is(err, ErrInvalidPosting) {
			t.Fatalf("unsafe email %q error = %v", unsafeEmail, err)
		}
	}
	invalid = valid
	invalid.SalaryCurrency = "US DOLLARS"
	if err := validatePostingInput(invalid, true); !errors.Is(err, ErrInvalidPosting) {
		t.Fatalf("invalid salary currency error = %v", err)
	}
	zero := 0
	invalid = valid
	invalid.SalaryMin = &zero
	if err := validatePostingInput(invalid, true); !errors.Is(err, ErrInvalidPosting) {
		t.Fatalf("zero salary error = %v", err)
	}
	global := valid
	global.SalaryCurrency = " ngn "
	global = normalizePostingInput(global)
	if global.SalaryCurrency != "NGN" {
		t.Fatalf("normalized salary currency = %q", global.SalaryCurrency)
	}
	if err := validatePostingInput(global, true); err != nil {
		t.Fatalf("global salary currency: %v", err)
	}
}

func TestValidatePostingUpdate(t *testing.T) {
	tests := []struct {
		name            string
		status          string
		currentVersion  int
		expectedVersion int
		canPublish      bool
		want            error
	}{
		{name: "draft", status: "draft", currentVersion: 3, expectedVersion: 3},
		{name: "stale", status: "draft", currentVersion: 3, expectedVersion: 2, want: ErrStalePosting},
		{name: "published permission", status: "published", currentVersion: 3, expectedVersion: 3, want: ErrInsufficientRole},
		{name: "published authorized", status: "published", currentVersion: 3, expectedVersion: 3, canPublish: true},
		{name: "closed", status: "closed", currentVersion: 3, expectedVersion: 3, canPublish: true, want: ErrInvalidTransition},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := validatePostingUpdate(
				test.status,
				test.currentVersion,
				test.expectedVersion,
				test.canPublish,
			)
			if !errors.Is(err, test.want) {
				t.Fatalf("error = %v, want %v", err, test.want)
			}
		})
	}
}

func TestValidateLockedApplyTarget(t *testing.T) {
	initial := ApplyTarget{ScreeningQuestions: json.RawMessage(`[{"id":"work-auth"}]`)}
	locked := ApplyTarget{
		Status:             "published",
		VerificationStatus: "verified",
		ScreeningQuestions: initial.ScreeningQuestions,
	}
	if err := validateLockedApplyTarget(locked, initial, "internal"); err != nil {
		t.Fatalf("valid target: %v", err)
	}
	for name, mutate := range map[string]func(*ApplyTarget) string{
		"closed": func(target *ApplyTarget) string {
			target.Status = "closed"
			return "internal"
		},
		"unverified": func(target *ApplyTarget) string {
			target.VerificationStatus = "pending"
			return "internal"
		},
		"external": func(_ *ApplyTarget) string {
			return "external"
		},
	} {
		t.Run(name, func(t *testing.T) {
			candidate := locked
			route := mutate(&candidate)
			if err := validateLockedApplyTarget(candidate, initial, route); !errors.Is(err, ErrJobNotAccepting) {
				t.Fatalf("error = %v, want %v", err, ErrJobNotAccepting)
			}
		})
	}
	locked.ScreeningQuestions = json.RawMessage(`[{"id":"location"}]`)
	if err := validateLockedApplyTarget(locked, initial, "internal"); !errors.Is(err, ErrStalePosting) {
		t.Fatalf("stale questions error = %v", err)
	}
}

func TestNotificationPreferenceQuietHours(t *testing.T) {
	start, end := "22:00", "07:00"
	preference := normalizePreference(NotificationPreference{
		Event: "*", Channel: "in_app", Cadence: "immediate", Enabled: true,
		Timezone: "America/Chicago", QuietHoursStart: &start, QuietHoursEnd: &end,
	})
	if !validPreference(preference) {
		t.Fatal("valid overnight quiet hours were rejected")
	}
	duringQuiet := time.Date(2026, 7, 28, 4, 0, 0, 0, time.UTC)
	if got := notificationDispositionAt([]NotificationPreference{preference}, "reply", "in_app", duringQuiet); got != notificationDefer {
		t.Fatalf("quiet disposition = %v, want defer", got)
	}
	outsideQuiet := time.Date(2026, 7, 28, 18, 0, 0, 0, time.UTC)
	if got := notificationDispositionAt([]NotificationPreference{preference}, "reply", "in_app", outsideQuiet); got != notificationDeliver {
		t.Fatalf("daytime disposition = %v, want deliver", got)
	}
}

func TestNotificationPreferenceRequiresCompleteQuietWindow(t *testing.T) {
	start := "22:00"
	preference := normalizePreference(NotificationPreference{
		Event: "reply", Channel: "email", Cadence: "immediate", Enabled: true,
		Timezone: "UTC", QuietHoursStart: &start,
	})
	if validPreference(preference) {
		t.Fatal("one-sided quiet window was accepted")
	}
}

func TestNotificationPreferenceExactEventOverridesWildcard(t *testing.T) {
	preferences := []NotificationPreference{
		{Event: "*", Channel: "in_app", Cadence: "immediate", Enabled: true, Timezone: "UTC"},
		{Event: "reply", Channel: "in_app", Cadence: "off", Enabled: false, Timezone: "UTC"},
	}
	if got := notificationDispositionAt(preferences, "reply", "in_app", time.Now()); got != notificationSuppress {
		t.Fatalf("exact-event disposition = %v, want suppress", got)
	}
}

func TestNotificationPreferenceEventUsesCanonicalWorkspaceEvents(t *testing.T) {
	tests := []struct {
		scope string
		kind  string
		want  string
	}{
		{scope: "candidate", kind: "employer_stage_change", want: "stage_change"},
		{scope: "employer", kind: "applicant_stage_change", want: "stage_change"},
		{scope: "candidate", kind: "interview_scheduled", want: "interview"},
		{scope: "candidate", kind: "interview_request", want: "interview"},
		{scope: "candidate", kind: "employer_reply", want: "reply"},
		{scope: "candidate", kind: "saved_search", want: "job_match"},
		{scope: "employer", kind: "candidate_reply", want: "candidate_reply"},
	}
	for _, test := range tests {
		if got := notificationPreferenceEvent(test.scope, test.kind); got != test.want {
			t.Fatalf("notificationPreferenceEvent(%q, %q) = %q, want %q", test.scope, test.kind, got, test.want)
		}
	}
}

func TestBrowserPushCannotBeEnabledWithoutProvider(t *testing.T) {
	if notificationPreferenceProviderAvailable(NotificationPreference{
		Event: "*", Channel: "web_push", Cadence: "immediate", Enabled: true,
	}) {
		t.Fatal("enabled browser push was accepted without a provider")
	}
	if !notificationPreferenceProviderAvailable(NotificationPreference{
		Event: "*", Channel: "web_push", Cadence: "off", Enabled: false,
	}) {
		t.Fatal("disabled browser push preference must remain configurable")
	}
}

func TestNormalizeMessageThreadSearch(t *testing.T) {
	query, err := normalizeMessageThreadSearch("  Ada Lovelace  ")
	if err != nil || query != "Ada Lovelace" {
		t.Fatalf("normalized query = %q, %v", query, err)
	}
	if _, err := normalizeMessageThreadSearch(strings.Repeat("a", 201)); !errors.Is(err, ErrInvalidMessage) {
		t.Fatalf("long query error = %v, want %v", err, ErrInvalidMessage)
	}
}

func TestEmployerMessageThreadMetadataContract(t *testing.T) {
	body, err := json.Marshal(MessageThread{
		ID: "thread-1", OrganizationID: "org-1", SubmissionID: "submission-1",
		Subject: "Application: Engineer", CandidateName: "Ada Lovelace",
		CandidateEmail: "ada@example.test", JobTitle: "Engineer",
		LastMessage: "Thank you", UnreadCount: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	var payload map[string]any
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatal(err)
	}
	for key, want := range map[string]any{
		"id": "thread-1", "submissionId": "submission-1",
		"candidateName": "Ada Lovelace", "candidateEmail": "ada@example.test",
		"lastMessage": "Thank you",
	} {
		if got := payload[key]; got != want {
			t.Fatalf("%s = %v, want %v", key, got, want)
		}
	}
}

func TestCandidateReplyHandlerRequiresSignIn(t *testing.T) {
	mux := http.NewServeMux()
	NewHandler(nil, nil, nil).Register(mux)
	requests := []struct {
		method string
		path   string
		body   string
	}{
		{method: http.MethodGet, path: "/api/jobs/first-party/messages"},
		{method: http.MethodGet, path: "/api/jobs/first-party/messages/11111111-1111-4111-8111-111111111111"},
		{method: http.MethodPost, path: "/api/jobs/first-party/messages/11111111-1111-4111-8111-111111111111/read"},
		{
			method: http.MethodPost,
			path:   "/api/jobs/applications/11111111-1111-4111-8111-111111111111/messages/reply",
			body:   `{"body":"Thank you","idempotencyKey":"reply-1"}`,
		},
	}
	for _, request := range requests {
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, httptest.NewRequest(
			request.method, request.path, strings.NewReader(request.body),
		))
		if response.Code != http.StatusUnauthorized {
			t.Fatalf("%s %s status = %d, want %d", request.method, request.path, response.Code, http.StatusUnauthorized)
		}
	}
}

func TestCandidateReplyHandlerRejectsInvalidApplicationAndMissingIdempotency(t *testing.T) {
	handler := NewHandler(nil, candidateReplyAuth{
		profile: &profile.Profile{ID: "22222222-2222-4222-8222-222222222222"},
	}, nil)
	mux := http.NewServeMux()
	handler.Register(mux)

	invalidApplication := httptest.NewRecorder()
	mux.ServeHTTP(invalidApplication, httptest.NewRequest(
		http.MethodPost,
		"/api/jobs/applications/not-an-id/messages/reply",
		strings.NewReader(`{"body":"Thank you","idempotencyKey":"reply-1"}`),
	))
	if invalidApplication.Code != http.StatusNotFound {
		t.Fatalf("invalid application status = %d, want %d", invalidApplication.Code, http.StatusNotFound)
	}

	missingKey := httptest.NewRecorder()
	mux.ServeHTTP(missingKey, httptest.NewRequest(
		http.MethodPost,
		"/api/jobs/applications/11111111-1111-4111-8111-111111111111/messages/reply",
		strings.NewReader(`{"body":"Thank you"}`),
	))
	if missingKey.Code != http.StatusBadRequest {
		t.Fatalf("missing key status = %d, want %d", missingKey.Code, http.StatusBadRequest)
	}

	for _, request := range []struct {
		method string
		path   string
	}{
		{method: http.MethodGet, path: "/api/jobs/first-party/messages/not-an-id"},
		{method: http.MethodPost, path: "/api/jobs/first-party/messages/not-an-id/read"},
	} {
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, httptest.NewRequest(request.method, request.path, nil))
		if response.Code != http.StatusNotFound {
			t.Fatalf("%s %s status = %d, want %d", request.method, request.path, response.Code, http.StatusNotFound)
		}
	}

	tooLongSearch := httptest.NewRecorder()
	mux.ServeHTTP(tooLongSearch, httptest.NewRequest(
		http.MethodGet,
		"/api/jobs/first-party/messages?q="+strings.Repeat("a", 201),
		nil,
	))
	if tooLongSearch.Code != http.StatusBadRequest {
		t.Fatalf("long search status = %d, want %d", tooLongSearch.Code, http.StatusBadRequest)
	}
}

func TestPublishingRequiresATechTitleWhileTheFocusIsOn(t *testing.T) {
	t.Cleanup(func() { postingtext.SetITOnly(false) })
	posting := normalizePostingInput(PostingInput{
		Title:              "Registered Nurse",
		Location:           "Chicago, IL",
		WorkMode:           "on_site",
		EmploymentType:     "full_time",
		Description:        "Care for patients on a busy medical-surgical unit with a supportive team.",
		ScreeningQuestions: json.RawMessage(`[]`),
		ApplicationRoute:   "internal",
	})
	postingtext.SetITOnly(true)
	if err := validatePostingInput(posting, false); err != nil {
		t.Fatalf("draft save = %v, want drafts to stay editable", err)
	}
	err := validatePostingInput(posting, true)
	if !errors.Is(err, ErrNotTechRole) {
		t.Fatalf("publish non-tech = %v, want ErrNotTechRole", err)
	}
	res := httptest.NewRecorder()
	writeRepositoryError(res, err)
	if res.Code != http.StatusUnprocessableEntity || !strings.Contains(res.Body.String(), "technology roles only") {
		t.Fatalf("status = %d body = %s, want 422 naming the reason", res.Code, res.Body.String())
	}
	postingtext.SetITOnly(false)
	if err := validatePostingInput(posting, true); err != nil {
		t.Fatalf("publish with the focus off = %v", err)
	}
	if got := InternalApplyPath("abc"); got != "/jobs/search?job=abc" {
		t.Fatalf("internal apply path = %q", got)
	}
}

func TestDecodeOptionalJSONHandlesChunkedAndEmptyBodies(t *testing.T) {
	var body struct {
		Method string `json:"method"`
	}
	req := httptest.NewRequest(http.MethodPost, "/api/employer/organizations/org-1/domain/verify", strings.NewReader(`{"method":"manual"}`))
	req.ContentLength = -1 // simulate chunked transfer encoding
	rec := httptest.NewRecorder()
	if !decodeOptionalJSON(rec, req, &body) {
		t.Fatal("expected chunked JSON body to decode")
	}
	if body.Method != "manual" {
		t.Fatalf("method = %q, want manual", body.Method)
	}

	var emptyTarget struct {
		Method string `json:"method"`
	}
	emptyReq := httptest.NewRequest(http.MethodPost, "/api/employer/organizations/org-1/domain/verify", http.NoBody)
	emptyReq.ContentLength = -1
	if !decodeOptionalJSON(httptest.NewRecorder(), emptyReq, &emptyTarget) {
		t.Fatal("expected empty chunked body to succeed cleanly")
	}
}

func TestSanitizeInvitedMembershipHidesAccountIdentity(t *testing.T) {
	invited := sanitizeInvitedMembership(Membership{
		ID:          "m1",
		ProfileID:   "11111111-1111-4111-8111-111111111111",
		InviteEmail: "target@example.com",
		DisplayName: "Secret Person",
		Status:      "invited",
	})
	if invited.ProfileID != "" || invited.DisplayName != "" {
		t.Fatalf("invited membership leaked identity: %+v", invited)
	}
	if invited.InviteEmail != "target@example.com" {
		t.Fatalf("invited email should be preserved, got %q", invited.InviteEmail)
	}
	active := sanitizeInvitedMembership(Membership{
		ID:          "m2",
		ProfileID:   "22222222-2222-4222-8222-222222222222",
		DisplayName: "Active Teammate",
		Status:      "active",
	})
	if active.ProfileID == "" || active.DisplayName != "Active Teammate" {
		t.Fatalf("active membership lost identity: %+v", active)
	}
}

func TestCanInviteByProfileIDRequiresVerifiedOrg(t *testing.T) {
	pending := Access{VerificationStatus: "pending"}
	verified := Access{VerificationStatus: "verified"}
	manual := Access{VerificationStatus: "manual_verified"}
	if canInviteByProfileID("22222222-2222-4222-8222-222222222222", pending) {
		t.Fatal("unverified org must not invite by profile ID")
	}
	if !canInviteByProfileID("", pending) {
		t.Fatal("unverified org must still be able to invite by email")
	}
	if !canInviteByProfileID("22222222-2222-4222-8222-222222222222", verified) {
		t.Fatal("verified org must be able to invite by profile ID")
	}
	if !canInviteByProfileID("22222222-2222-4222-8222-222222222222", manual) {
		t.Fatal("manual_verified org must be able to invite by profile ID")
	}
}
