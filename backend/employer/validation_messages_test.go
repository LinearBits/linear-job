package employer

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func validDraft() PostingInput {
	return normalizePostingInput(PostingInput{
		Title:       "Senior Backend Engineer",
		Department:  "Backend",
		Location:    "Zürich, Switzerland",
		Description: strings.Repeat("Own the services behind our robotics fleet. ", 3),
	})
}

func TestPostingValidationNamesTheProblem(t *testing.T) {
	big := maxPostingSalary + 1
	zero := 0
	low, high := 150000, 120000
	tests := []struct {
		name   string
		mutate func(*PostingInput)
		want   string
	}{
		{"salary beyond the column", func(in *PostingInput) { in.SalaryMax = &big }, "Salary is too large"},
		{"zero salary", func(in *PostingInput) { in.SalaryMin = &zero }, "more than zero"},
		{"inverted range", func(in *PostingInput) { in.SalaryMin, in.SalaryMax = &low, &high }, "minimum salary is higher"},
		{"long title", func(in *PostingInput) { in.Title = strings.Repeat("a", maxPostingTitle+1) }, "Job title is too long"},
		{"long description", func(in *PostingInput) {
			in.Description = strings.Repeat("d", maxPostingDescription+1)
		}, "Keep it under 50,000 characters"},
		{"email route without email", func(in *PostingInput) { in.ApplicationRoute = "email" }, "email address applications go to"},
		{"bad apply link", func(in *PostingInput) {
			in.ApplicationRoute = "external"
			in.ApplyURL = "ftp://jobs.example.com"
		}, "starting with https://"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			in := validDraft()
			test.mutate(&in)
			err := validatePostingInput(in, false)
			if !errors.Is(err, ErrInvalidPosting) {
				t.Fatalf("validatePostingInput() = %v, want ErrInvalidPosting", err)
			}
			if !strings.Contains(err.Error(), test.want) {
				t.Fatalf("message %q does not mention %q", err.Error(), test.want)
			}
		})
	}
}

func TestPostingPublishChecksSayWhatIsMissing(t *testing.T) {
	in := validDraft()
	in.Location = ""
	err := validatePostingInput(in, true)
	if !errors.Is(err, ErrInvalidPosting) || !strings.Contains(err.Error(), "location") {
		t.Fatalf("publish without location = %v", err)
	}
	in = validDraft()
	in.Description = "Too short."
	if err := validatePostingInput(in, true); err == nil || !strings.Contains(err.Error(), "40 characters") {
		t.Fatalf("publish with short description = %v", err)
	}
}

func TestPostingLengthsCountCharactersNotBytes(t *testing.T) {
	in := validDraft()
	in.Title = strings.Repeat("工", maxPostingTitle) // 600 bytes, 200 characters
	if err := validatePostingInput(in, false); err != nil {
		t.Fatalf("a 200-character CJK title was refused: %v", err)
	}
	in.Title = strings.Repeat("工", maxPostingTitle+1)
	if err := validatePostingInput(in, false); err == nil {
		t.Fatal("a 201-character title was accepted")
	}
}

func TestDuplicateTitleStaysWithinTheLimit(t *testing.T) {
	long := strings.Repeat("ü", maxPostingTitle)
	copied := duplicateTitle(long)
	if got := len([]rune(copied)); got != maxPostingTitle {
		t.Fatalf("copy title has %d characters, want %d", got, maxPostingTitle)
	}
	if !strings.HasPrefix(copied, "Copy of ") {
		t.Fatalf("copy title %q", copied)
	}
	if got := duplicateTitle("  "); got != "Copy of untitled role" {
		t.Fatalf("empty title copy = %q", got)
	}
	in := validDraft()
	in.Title = copied
	if err := validatePostingInput(in, false); err != nil {
		t.Fatalf("duplicated long title does not validate: %v", err)
	}
}

func TestOrganizationSlugFoldsAccentsAndFallsBack(t *testing.T) {
	tests := map[string]string{
		"Ünïcödé Labs GmbH":     "unicode-labs-gmbh",
		"Zürich Straße AG":      "zurich-strasse-ag",
		"  Acme, Inc.  ":        "acme-inc",
		"株式会社テスト":               "",
		strings.Repeat("a", 90): strings.Repeat("a", maxOrganizationSlug),
	}
	for name, want := range tests {
		if got := organizationSlug(name); got != want {
			t.Errorf("organizationSlug(%q) = %q, want %q", name, got, want)
		}
	}
	if got := slugCandidate("acme", 1); got != "acme" {
		t.Errorf("first candidate = %q", got)
	}
	if got := slugCandidate("acme", 3); got != "acme-3" {
		t.Errorf("third candidate = %q", got)
	}
	long := strings.Repeat("b", maxOrganizationSlug)
	if got := slugCandidate(long, 12); len(got) > maxOrganizationSlug || !strings.HasSuffix(got, "-12") {
		t.Errorf("long candidate = %q (%d)", got, len(got))
	}
}

func TestNonLatinNamesNeverRunOutOfAddresses(t *testing.T) {
	seen := map[string]bool{}
	for i := 0; i < 50; i++ {
		slug := slugWithSuffix("company", randomSlugSuffix())
		if !regexp.MustCompile(`^company-[0-9a-f]{6}$`).MatchString(slug) {
			t.Fatalf("fallback slug %q", slug)
		}
		seen[slug] = true
	}
	if len(seen) < 45 {
		t.Fatalf("random suffixes repeat too often: %d distinct of 50", len(seen))
	}
	long := strings.Repeat("c", maxOrganizationSlug)
	if got := slugWithSuffix(long, "a1b2c3"); len(got) > maxOrganizationSlug || !strings.HasSuffix(got, "-a1b2c3") {
		t.Fatalf("long base with suffix = %q", got)
	}
	if numberedSlugAttempts >= maxSlugAttempts {
		t.Fatal("no attempts left for random suffixes after the numbered ones")
	}
}

func TestOrganizationNameCountsCharacters(t *testing.T) {
	if problem := organizationNameProblem("株式"); problem != "" {
		t.Fatalf("two-character Japanese name refused: %s", problem)
	}
	if problem := organizationNameProblem("A"); !strings.Contains(problem, "at least 2") {
		t.Fatalf("one-character name: %q", problem)
	}
	if problem := organizationNameProblem(strings.Repeat("会", maxOrganizationName)); problem != "" {
		t.Fatalf("160-character name refused: %s", problem)
	}
	if problem := organizationNameProblem(strings.Repeat("会", maxOrganizationName+1)); problem == "" {
		t.Fatal("161-character name accepted")
	}
}

func TestNormalizeDomainDropsWWW(t *testing.T) {
	got, ok := normalizeDomain("https://www.Acme.com/about")
	if !ok || got != "acme.com" {
		t.Fatalf("normalizeDomain = %q, %v", got, ok)
	}
}

func TestEscapeLikeMatchesWildcardsLiterally(t *testing.T) {
	if got := database.EscapeLike(`50%_off\`); got != `50\%\_off\\` {
		t.Fatalf("EscapeLike = %q", got)
	}
}

func TestCandidateNotificationsUseWords(t *testing.T) {
	for stage := range validStages {
		message := candidateStageMessage(stage)
		if message == "Your application is now "+stage+"." || strings.Contains(message, "_") {
			t.Errorf("stage %q message leaks the key: %q", stage, message)
		}
	}
	if got := stageLabel("screening"); got != "Screening" {
		t.Fatalf("stageLabel = %q", got)
	}
}

func TestInterviewTimesUseTheInterviewTimezone(t *testing.T) {
	at := time.Date(2026, 11, 19, 14, 0, 0, 0, time.UTC)
	if got := formatInterviewWhen(at, "Europe/Zurich"); got != "Thu, Nov 19, 2026 at 3:00 PM CET" {
		t.Fatalf("formatInterviewWhen = %q", got)
	}
	if got := formatInterviewWhen(at, "Not/AZone"); !strings.HasSuffix(got, "2:00 PM UTC") {
		t.Fatalf("unknown zone = %q", got)
	}
	before := EmployerInterview{StartsAt: at, EndsAt: at.Add(time.Hour), Timezone: "UTC", Status: "scheduled"}
	cancelled := before
	cancelled.Status = "cancelled"
	if title, body := interviewUpdateMessage(before, cancelled); title != "Interview cancelled" ||
		!strings.Contains(body, "was cancelled") {
		t.Fatalf("cancel message = %q / %q", title, body)
	}
	moved := before
	moved.StartsAt = at.Add(24 * time.Hour)
	moved.EndsAt = moved.StartsAt.Add(time.Hour)
	if title, _ := interviewUpdateMessage(before, moved); title != "Interview rescheduled" {
		t.Fatalf("reschedule title = %q", title)
	}
}

func TestInterviewProblemExplainsRefusal(t *testing.T) {
	now := time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC)
	past := EmployerInterview{
		StartsAt: now.Add(-time.Hour), EndsAt: now, Timezone: "UTC", Status: "scheduled",
	}
	if got := interviewProblem(past, now); !strings.Contains(got, "future") {
		t.Fatalf("past interview problem = %q", got)
	}
	backwards := EmployerInterview{
		StartsAt: now.Add(2 * time.Hour), EndsAt: now.Add(time.Hour), Timezone: "UTC", Status: "scheduled",
	}
	if got := interviewProblem(backwards, now); !strings.Contains(got, "end time after") {
		t.Fatalf("backwards interview problem = %q", got)
	}
}

type labelledAnswer struct {
	ID       string          `json:"id"`
	Question string          `json:"question"`
	Answer   json.RawMessage `json:"answer"`
}

func decodeLabelled(t *testing.T, body json.RawMessage) []labelledAnswer {
	t.Helper()
	var got []labelledAnswer
	if err := json.Unmarshal(body, &got); err != nil {
		t.Fatal(err)
	}
	return got
}

func TestLabelledAnswersShowTheQuestionText(t *testing.T) {
	questions := json.RawMessage(`[
		{"id":"authorized","prompt":"Are you authorized to work in Switzerland?","type":"boolean","required":true,"options":[]},
		{"id":"proudest","prompt":"Which system are you proudest of?","type":"textarea","required":true,"options":[]}
	]`)
	answers := json.RawMessage(`{"proudest":"A ROS fleet scheduler","authorized":true,"removed-question":"kept"}`)
	body, changed := labelledAnswers(questions, questions, answers)
	got := decodeLabelled(t, body)
	if len(got) != 3 || got[0].Question != "Are you authorized to work in Switzerland?" ||
		string(got[0].Answer) != "true" || got[1].ID != "proudest" || got[2].Question != "removed-question" {
		t.Fatalf("labelledAnswers = %+v", got)
	}
	if changed {
		t.Fatal("the same question set should not read as changed")
	}
	if body, _ := labelledAnswers(questions, questions, json.RawMessage(`{}`)); string(body) != `{}` {
		t.Fatal("empty answers should pass through")
	}
}

// The employer reads the wording the candidate answered, not the posting's
// current wording, and learns that the questions moved on.
func TestLabelledAnswersKeepTheWordingTheCandidateAnswered(t *testing.T) {
	answered := json.RawMessage(`[
		{"id":"notice","prompt":"What is your notice period?","type":"text","required":true,"options":[]},
		{"id":"relocate","prompt":"Can you relocate to Zurich?","type":"boolean","required":false,"options":[]}
	]`)
	current := json.RawMessage(`[
		{"id":"relocate","prompt":"Can you work from our Berlin office three days a week?","type":"boolean","required":true,"options":[]},
		{"id":"salary","prompt":"Expected salary?","type":"text","required":true,"options":[]}
	]`)
	answers := json.RawMessage(`{"relocate":true,"notice":"Two months","salary-old":"kept"}`)
	body, changed := labelledAnswers(answered, current, answers)
	got := decodeLabelled(t, body)
	if len(got) != 3 ||
		got[0].Question != "What is your notice period?" ||
		got[1].Question != "Can you relocate to Zurich?" ||
		got[2].Question != "salary-old" {
		t.Fatalf("labelledAnswers = %+v", got)
	}
	if !changed {
		t.Fatal("a reworded question should report that the questions changed")
	}

	// An answer the answered set lacks borrows the current prompt.
	body, _ = labelledAnswers(json.RawMessage(`[]`), current, json.RawMessage(`{"salary":"120k"}`))
	if got := decodeLabelled(t, body); len(got) != 1 || got[0].Question != "Expected salary?" {
		t.Fatalf("fallback label = %+v", got)
	}
}

func TestUnknownPostingActionIsNotFound(t *testing.T) {
	h := &Handler{auth: candidateReplyAuth{profile: &profile.Profile{ID: "83cb2015-2fd1-428e-ac2b-ac8eb087bad7"}}}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/jobs/{postingId}/{action}", h.handlePostingAction)
	req := httptest.NewRequest(http.MethodPost,
		"/api/employer/organizations/1e74d4f1-f87d-4f6c-b473-c0f7876e5b5c/jobs/5ba2dde8-8c63-4699-be9c-40a57543506a/bogus", nil)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rec.Code)
	}
}
