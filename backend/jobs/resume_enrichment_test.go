package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

type enrichmentFakeStore struct {
	Store
	profile *ApplicantProfile
	answers []Answer
	prefs   ApplyPreferences
	nextID  int
}

func (s *enrichmentFakeStore) GetApplicantProfile(_ context.Context, _ string) (*ApplicantProfile, error) {
	if s.profile == nil {
		return nil, nil
	}
	cp := *s.profile
	cp.Extra = append(json.RawMessage(nil), s.profile.Extra...)
	return &cp, nil
}

func (s *enrichmentFakeStore) UpsertApplicantProfile(_ context.Context, profileID string, in ApplicantProfile) (ApplicantProfile, error) {
	in.ProfileID = profileID
	cp := in
	cp.Extra = append(json.RawMessage(nil), in.Extra...)
	s.profile = &cp
	return in, nil
}

func (s *enrichmentFakeStore) ListAnswers(_ context.Context, _ string) ([]Answer, error) {
	out := make([]Answer, len(s.answers))
	copy(out, s.answers)
	return out, nil
}

func (s *enrichmentFakeStore) CreateAnswer(_ context.Context, _, category, question, answer string, isDefault bool) (Answer, error) {
	s.nextID++
	row := Answer{
		ID:        fmt.Sprintf("ans-%d", s.nextID),
		Category:  category,
		Question:  question,
		Answer:    answer,
		IsDefault: isDefault,
	}
	s.answers = append(s.answers, row)
	return row, nil
}

func (s *enrichmentFakeStore) GetApplyPreferences(_ context.Context, _ string) (ApplyPreferences, error) {
	return s.prefs, nil
}

func (s *enrichmentFakeStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	s.prefs = in
	return in, nil
}

type enrichmentFakeResumeSource struct {
	ResumeSource
	latestID string
	mappings map[string]json.RawMessage
}

func (r *enrichmentFakeResumeSource) ResumeMappingForOwner(_ context.Context, resumeID, _ string) (json.RawMessage, bool, error) {
	raw, ok := r.mappings[resumeID]
	return raw, ok, nil
}

func (r *enrichmentFakeResumeSource) LatestResumeIDForOwner(_ context.Context, _ string) (string, bool, error) {
	if r.latestID == "" {
		return "", false, nil
	}
	return r.latestID, true, nil
}

var sampleEnrichmentMapping = json.RawMessage(`{
  "contact": {
    "name": "Ada Lovelace",
    "headline": "Senior Backend Engineer",
    "email": "ada@example.com",
    "phone": "+1 512-555-0199",
    "location": "Austin, TX",
    "links": ["linkedin.com/in/adalovelace", "github.com/adalovelace", "ada.dev"]
  },
  "summary": "Backend engineer specializing in distributed Go services, PostgreSQL performance, and developer tooling.",
  "skills": [
    {"name": "Go", "category": "Languages", "tags": ["golang"], "weight": 2},
    {"name": "PostgreSQL", "category": "Data", "tags": ["sql"], "weight": 1},
    {"name": "Kubernetes", "category": "Infra", "tags": ["k8s"], "weight": 1},
    {"name": "TypeScript", "category": "Languages", "tags": ["ts"], "weight": 1}
  ],
  "experience": [
    {
      "company": "Acme Cloud",
      "role": "Senior Software Engineer",
      "location": "Austin, TX",
      "start": "Jan 2022",
      "end": "Present",
      "bullets": [{"text": "Built Go ingestion pipeline processing 50k events/sec.", "tags": ["go"]}]
    },
    {
      "company": "Beta Systems",
      "role": "Software Engineer",
      "location": "Austin, TX",
      "start": "Jun 2019",
      "end": "Dec 2021",
      "bullets": [{"text": "Designed multi-tenant Postgres schema.", "tags": ["postgresql"]}]
    }
  ],
  "projects": [
    {
      "name": "ChronicleDB",
      "role": "Author",
      "link": "https://github.com/adalovelace/chronicledb",
      "tags": ["Go", "Raft"],
      "bullets": [{"text": "Implemented Raft log compaction with 40% lower memory footprint.", "tags": ["go"]}]
    }
  ],
  "education": [
    {
      "school": "University of Texas at Austin",
      "degree": "B.S. Computer Science",
      "location": "Austin, TX",
      "start": "2015",
      "end": "2019",
      "details": "GPA: 3.92/4.0, Dean's List"
    }
  ],
  "certifications": [
    {"name": "AWS Solutions Architect", "issuer": "Amazon", "date": "2024", "url": ""}
  ],
  "languages": ["English", "French"]
}`)

func TestExtractResumeEnrichmentDerivesStructuredSignals(t *testing.T) {
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	sig, ok := ExtractResumeEnrichment(sampleEnrichmentMapping, now)
	if !ok {
		t.Fatal("expected ExtractResumeEnrichment to succeed")
	}
	if sig.FirstName != "Ada" || sig.LastName != "Lovelace" {
		t.Fatalf("name split = %q / %q", sig.FirstName, sig.LastName)
	}
	if sig.City != "Austin" || sig.Region != "TX" || sig.Country != "United States" {
		t.Fatalf("location parsed = %q, %q, %q", sig.City, sig.Region, sig.Country)
	}
	if sig.Contact.linkedin != "https://linkedin.com/in/adalovelace" || sig.Contact.github != "https://github.com/adalovelace" {
		t.Fatalf("normalized links = %#v", sig.Contact)
	}
	if sig.EmploymentStatus != "employed" {
		t.Fatalf("employmentStatus = %q, want employed", sig.EmploymentStatus)
	}
	if sig.YearsExperience != 7 {
		t.Fatalf("yearsExperience = %d, want 7", sig.YearsExperience)
	}
	if sig.SeniorityLevel != "senior" {
		t.Fatalf("seniorityLevel = %q, want senior", sig.SeniorityLevel)
	}
	if sig.PrimaryLanguage != "go" {
		t.Fatalf("primaryLanguage = %q, want go", sig.PrimaryLanguage)
	}
	if sig.PrimaryTrack != "backend" {
		t.Fatalf("primaryTrack = %q, want backend", sig.PrimaryTrack)
	}
	if sig.GPA == nil || *sig.GPA != 3.92 || sig.GPAScale == nil || *sig.GPAScale != 4.0 {
		t.Fatalf("gpa = %v / %v", sig.GPA, sig.GPAScale)
	}
}

type retryEnrichmentStore struct {
	*enrichmentFakeStore
	fail bool
}

func (s *retryEnrichmentStore) ListAnswers(ctx context.Context, profileID string) ([]Answer, error) {
	if s.fail {
		return nil, context.DeadlineExceeded
	}
	return s.enrichmentFakeStore.ListAnswers(ctx, profileID)
}

func TestResumeEnrichmentRetriesPartialWrites(t *testing.T) {
	store := &retryEnrichmentStore{enrichmentFakeStore: &enrichmentFakeStore{}, fail: true}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	id := uuid.NewString()
	run := func() ResumeEnrichmentResult {
		t.Helper()
		opts := ResumeEnrichmentOptions{IncludeAnswers: true, IncludePreferences: true}
		_, result, err := h.EnrichFromResumeMapping(t.Context(), proProfile().ID, id, sampleEnrichmentMapping, opts)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	if first := run(); first.AnswersCreated != 0 || first.Metadata.MappingHash != "" {
		t.Fatal("a failed answer read marked the whole résumé complete")
	}
	store.fail = false
	if second := run(); second.AnswersCreated == 0 || second.SkippedDuplicate {
		t.Fatal("missing answers were not retried")
	}
	if !run().SkippedDuplicate {
		t.Fatal("successful retry did not restore duplicate suppression")
	}
}

func TestResumeEnrichmentSkipsSupersededWorkBeforeFirstRead(t *testing.T) {
	store := &enrichmentFakeStore{}
	work := resumeEnrichmentWork{
		h:       newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil),
		baseCtx: t.Context(), resumeID: uuid.NewString(), mapping: sampleEnrichmentMapping,
	}
	slot := &resumeEnrichmentSlot{pending: &resumeEnrichmentWork{}}
	newResumeEnrichmentRegistry().runOne(proProfile().ID, slot, work)
	if store.profile != nil || len(store.answers) != 0 {
		t.Fatal("superseded work populated the profile")
	}
}

func TestEnrichFromResumeMappingFillBlankOnlyAndIdempotent(t *testing.T) {
	store := &enrichmentFakeStore{
		profile: &ApplicantProfile{
			FullName: "Custom User Name", // Must NEVER be overwritten
		},
		answers: []Answer{
			{ID: "existing-1", Category: "general", Question: "First Name", Answer: "MyPreferredFirst", IsDefault: true},
		},
		prefs: ApplyPreferences{
			Titles: []string{"Staff Platform Engineer"}, // Must NEVER be overwritten
		},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	resumeID := uuid.NewString()
	profileID := proProfile().ID

	saved, res, err := h.EnrichFromResumeMapping(context.Background(), profileID, resumeID, sampleEnrichmentMapping, ResumeEnrichmentOptions{
		IncludeAnswers:     true,
		IncludePreferences: true,
	})
	if err != nil {
		t.Fatalf("EnrichFromResumeMapping error: %v", err)
	}
	if saved.FullName != "Custom User Name" {
		t.Fatalf("existing FullName was overwritten: %q", saved.FullName)
	}
	if saved.Email != "ada@example.com" || saved.City != "Austin" || saved.Region != "TX" || saved.Country != "United States" {
		t.Fatalf("blank profile fields were not populated: %#v", saved)
	}
	if saved.EmploymentStatus != "employed" || saved.GPA == nil || *saved.GPA != 3.92 {
		t.Fatalf("expected employment status & GPA: %#v", saved)
	}
	if res.AnswersCreated < 8 {
		t.Fatalf("expected >=8 starter answers created, got %d (%v)", res.AnswersCreated, res.AnswerQuestions)
	}
	// Verify existing "First Name" answer was NOT duplicated or overwritten, while "Last Name" WAS created.
	firstCount := 0
	foundLast := false
	foundYoE := false
	for _, a := range store.answers {
		if normalizeQuestion(a.Question) == "first name" {
			firstCount++
			if a.Answer != "MyPreferredFirst" {
				t.Fatalf("existing First Name answer altered: %q", a.Answer)
			}
		}
		if normalizeQuestion(a.Question) == "last name" && a.Answer == "Lovelace" {
			foundLast = true
		}
		if strings.Contains(strings.ToLower(a.Question), "years of professional experience") {
			foundYoE = true
		}
	}
	if firstCount != 1 || !foundLast || !foundYoE {
		t.Fatalf("answers state mismatch: firstCount=%d foundLast=%v foundYoE=%v answers=%#v", firstCount, foundLast, foundYoE, store.answers)
	}
	// Verify existing Titles kept, while blank Locations and ExperienceLevels filled.
	if len(store.prefs.Titles) != 1 || store.prefs.Titles[0] != "Staff Platform Engineer" {
		t.Fatalf("existing preferred titles overwritten: %#v", store.prefs.Titles)
	}
	if len(store.prefs.Locations) != 1 || store.prefs.Locations[0] != "Austin, TX" {
		t.Fatalf("expected blank locations filled: %#v", store.prefs.Locations)
	}
	if len(store.prefs.ExperienceLevels) != 1 || store.prefs.ExperienceLevels[0] != "senior" {
		t.Fatalf("expected blank experienceLevels filled: %#v", store.prefs.ExperienceLevels)
	}

	// Second pass with identical mapping hash must short-circuit cleanly.
	_, res2, err := h.EnrichFromResumeMapping(context.Background(), profileID, resumeID, sampleEnrichmentMapping, ResumeEnrichmentOptions{
		IncludeAnswers:     true,
		IncludePreferences: true,
		Force:              false,
	})
	if err != nil {
		t.Fatalf("second pass error: %v", err)
	}
	if !res2.SkippedDuplicate || res2.AnswersCreated != 0 {
		t.Fatalf("expected duplicate mapping to skip: %#v", res2)
	}

	// Verify answerFromProfile resolves enriched facts at 0 LLM tokens.
	if ans, ok := answerFromProfile(aiQuestion{Label: "Current Job Title"}, &saved, ""); !ok || ans != "Senior Software Engineer" {
		t.Fatalf("answerFromProfile(Current Job Title) = %q, %v", ans, ok)
	}
	if ans, ok := answerFromProfile(aiQuestion{Label: "Current Employer"}, &saved, ""); !ok || ans != "Acme Cloud" {
		t.Fatalf("answerFromProfile(Current Employer) = %q, %v", ans, ok)
	}
	if ans, ok := answerFromProfile(aiQuestion{Label: "Highest Degree"}, &saved, ""); !ok || ans != "B.S. Computer Science" {
		t.Fatalf("answerFromProfile(Highest Degree) = %q, %v", ans, ok)
	}
	if ans, ok := answerFromProfile(aiQuestion{Label: "University"}, &saved, ""); !ok || ans != "University of Texas at Austin" {
		t.Fatalf("answerFromProfile(University) = %q, %v", ans, ok)
	}
	if ans, ok := answerFromProfile(aiQuestion{Label: "Years of experience"}, &saved, ""); !ok || ans == "" {
		t.Fatalf("answerFromProfile(Years of experience) = %q, %v", ans, ok)
	}
	// Safety guard: third-party contact facts must still be refused.
	if ans, ok := answerFromProfile(aiQuestion{Label: "Employer Phone"}, &saved, ""); ok || ans != "" {
		t.Fatalf("expected Employer Phone refused, got %q", ans)
	}
}

func TestHandleEnrichAnswersFromResumeEndpoint(t *testing.T) {
	resumeID := uuid.NewString()
	store := &enrichmentFakeStore{}
	resumes := &enrichmentFakeResumeSource{
		latestID: resumeID,
		mappings: map[string]json.RawMessage{resumeID: sampleEnrichmentMapping},
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, resumes, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	req := httptest.NewRequest(http.MethodPost, "/api/jobs/answers/enrich-from-resume", bytes.NewBufferString(`{}`))
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body.String())
	}
	var payload struct {
		Profile    ApplicantProfile       `json:"profile"`
		Enrichment ResumeEnrichmentResult `json:"enrichment"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Profile.FullName != "Ada Lovelace" {
		t.Fatalf("profile fullName = %q", payload.Profile.FullName)
	}
	if payload.Enrichment.AnswersCreated < 10 {
		t.Fatalf("expected >=10 answers created, got %d", payload.Enrichment.AnswersCreated)
	}
	if len(payload.Enrichment.Metadata.InferredAnswerIDs) != payload.Enrichment.AnswersCreated {
		t.Fatalf("inferredAnswerIds count = %d, want %d", len(payload.Enrichment.Metadata.InferredAnswerIDs), payload.Enrichment.AnswersCreated)
	}
	if payload.Enrichment.Metadata.RoleCategory == "" || payload.Enrichment.Metadata.SmartSearchQuery == "" || len(payload.Enrichment.Metadata.PastEmployers) != 2 {
		t.Fatalf("expected expanded enrichment metadata: %#v", payload.Enrichment.Metadata)
	}

	// GET /api/jobs/enrichment-summary returns the cached zero-token signals.
	sumReq := httptest.NewRequest(http.MethodGet, "/api/jobs/enrichment-summary", nil)
	sumRec := httptest.NewRecorder()
	mux.ServeHTTP(sumRec, sumReq)
	if sumRec.Code != http.StatusOK {
		t.Fatalf("enrichment-summary status = %d: %s", sumRec.Code, sumRec.Body.String())
	}
	var summary EnrichmentSummaryDTO
	if err := json.Unmarshal(sumRec.Body.Bytes(), &summary); err != nil {
		t.Fatal(err)
	}
	if !summary.Available || summary.Metadata == nil || summary.Metadata.CurrentCompany != "Acme Cloud" {
		t.Fatalf("unexpected enrichment summary: %#v", summary)
	}
}

func TestResumeEnrichmentRemotePrefUsesCanonicalRemoteValue(t *testing.T) {
	remoteMapping := json.RawMessage(`{
		"contact": {"name": "Grace Hopper", "headline": "Staff Systems Engineer", "location": "Remote"},
		"skills": [{"name": "Go", "weight": 1}],
		"experience": [{"company": "CompilerCo", "role": "Staff Systems Engineer", "start": "2020", "end": "Present"}]
	}`)
	store := &enrichmentFakeStore{}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	_, res, err := h.EnrichFromResumeMapping(context.Background(), proProfile().ID, uuid.NewString(), remoteMapping, ResumeEnrichmentOptions{
		IncludePreferences: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if store.prefs.RemotePref != "remote" {
		t.Fatalf("RemotePref = %q, want remote (res=%#v)", store.prefs.RemotePref, res)
	}
	store.prefs.RemotePref = "any"
	_, _, err = h.EnrichFromResumeMapping(context.Background(), proProfile().ID, uuid.NewString(), remoteMapping, ResumeEnrichmentOptions{IncludePreferences: true})
	if err != nil || store.prefs.RemotePref != "any" {
		t.Fatalf("explicit preference changed: %q, err=%v", store.prefs.RemotePref, err)
	}
}

func TestAnswerAuditDetectsDriftAgainstParsedResume(t *testing.T) {
	now := time.Date(2026, 11, 19, 0, 0, 0, 0, time.UTC)
	meta := &ResumeEnrichmentMetadata{
		YearsOfExperience: 8,
		CurrentCompany:    "Acme Cloud",
	}
	answers := []Answer{
		{ID: "a1", Category: "general", Question: "How many years of professional experience do you have?", Answer: "4 years", UpdatedAt: now},
		{ID: "a2", Category: "general", Question: "Current Employer", Answer: "OldCorp", UpdatedAt: now},
		{ID: "a3", Category: "general", Question: "First Name", Answer: "Ada", UpdatedAt: now},
	}
	report := auditSavedAnswersWithMeta(answers, meta, now)
	driftBuckets := map[string]bool{}
	for _, iss := range report.Issues {
		if iss.Kind == "drift" {
			driftBuckets[iss.Bucket] = true
		}
	}
	if !driftBuckets["experience_years"] || !driftBuckets["current_employer"] {
		t.Fatalf("expected drift issues for experience_years and current_employer, got %#v", report.Issues)
	}
}

func TestNetworkOverviewPersonalizesOutreachFromResumeMetadata(t *testing.T) {
	now := time.Date(2026, 11, 19, 0, 0, 0, 0, time.UTC)
	meta := &ResumeEnrichmentMetadata{
		CurrentTitle:  "Senior Software Engineer",
		PastEmployers: []string{"Acme Cloud", "Beta Systems"},
		School:        "University of Texas at Austin",
		TopSkills:     []string{"Go", "PostgreSQL", "Kubernetes"},
	}
	contacts := []Contact{
		{ID: "c1", FullName: "Jordan Lee", CompanyName: "Beta Systems", Notes: "Worked together on platform"},
		{ID: "c2", FullName: "Samira Patel", CompanyName: "Stripe", Notes: "Met via University of Texas at Austin alumni group"},
	}
	items := buildNetworkOverviewWithMeta(contacts, map[string]contactTouchAgg{}, nil, meta, now)
	byID := map[string]NetworkContactOverview{}
	for _, it := range items {
		byID[it.ID] = it
	}
	if !strings.Contains(byID["c1"].SuggestedMessage, "connection to Beta Systems") || !strings.Contains(byID["c1"].SuggestedMessage, "Senior Software Engineer") {
		t.Fatalf("unexpected shared-employer message: %q", byID["c1"].SuggestedMessage)
	}
	if !strings.Contains(byID["c2"].SuggestedMessage, "fellow University of Texas at Austin alumni") || !strings.Contains(byID["c2"].SuggestedMessage, "Go, PostgreSQL") {
		t.Fatalf("unexpected alumni message: %q", byID["c2"].SuggestedMessage)
	}
}

func TestResumeEnrichmentDoesNotTreatEndedRoleAsCurrent(t *testing.T) {
	raw := json.RawMessage(`{"contact":{"name":"Ada","headline":"Engineer"},"experience":[{"company":"PastCo","role":"Engineer","start":"2020","end":"2024"}]}`)
	sig, ok := ExtractResumeEnrichment(raw, time.Now())
	if !ok || sig.CurrentTitle != "" || sig.CurrentCompany != "" || sig.EmploymentStatus == "employed" {
		t.Fatalf("ended role reported as current: %#v", sig)
	}
}

func TestResumeEnrichmentReadsLocalizedDateRanges(t *testing.T) {
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	cases := []struct {
		name, mapping, title, company string
		years                         int
	}{
		{"spanish", `{"contact":{"name":"Lucía Gómez"},"experience":[
			{"company":"Acme","role":"Ingeniera de software","start":"marzo de 2022","end":"Actualidad"},
			{"company":"Beta","role":"Desarrolladora","start":"octubre de 2017","end":"diciembre de 2019"}]}`,
			"Ingeniera de software", "Acme", 6},
		{"arabic", `{"contact":{"name":"Omar Haddad"},"experience":[
			{"company":"شركة النور","role":"مهندس برمجيات","start":"مارس 2021","end":"حتى الآن"},
			{"company":"شركة الأفق","role":"مطور","start":"تشرين الأول 2016","end":"شباط 2019"}]}`,
			"مهندس برمجيات", "شركة النور", 8},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			sig, ok := ExtractResumeEnrichment(json.RawMessage(tc.mapping), now)
			if !ok {
				t.Fatal("expected ExtractResumeEnrichment to succeed")
			}
			if sig.CurrentTitle != tc.title || sig.CurrentCompany != tc.company || sig.EmploymentStatus != "employed" {
				t.Fatalf("current role = %q at %q (%q)", sig.CurrentTitle, sig.CurrentCompany, sig.EmploymentStatus)
			}
			if sig.YearsExperience != tc.years {
				t.Fatalf("yearsExperience = %d, want %d", sig.YearsExperience, tc.years)
			}
		})
	}
}

func TestParseResumeDateReadsLocalizedMonths(t *testing.T) {
	now := time.Date(2026, 6, 1, 0, 0, 0, 0, time.UTC)
	cases := []struct {
		raw   string
		isEnd bool
		want  time.Time
	}{
		{"marzo de 2021", false, time.Date(2021, 3, 1, 0, 0, 0, 0, time.UTC)},
		{"03.2021", false, time.Date(2021, 3, 1, 0, 0, 0, 0, time.UTC)},
		{"Sept. 2019", true, time.Date(2019, 9, 1, 0, 0, 0, 0, time.UTC)},
		{"janv. 2022", false, time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC)},
		{"كانون الثاني 2019", false, time.Date(2019, 1, 1, 0, 0, 0, 0, time.UTC)},
		{"2019", true, time.Date(2019, 12, 1, 0, 0, 0, 0, time.UTC)},
		{"heute", true, now},
		{"حاليًا", true, now},
	}
	for _, tc := range cases {
		got, ok := parseResumeDate(tc.raw, now, tc.isEnd)
		if !ok || !got.Equal(tc.want) {
			t.Errorf("parseResumeDate(%q, end=%v) = %v %v, want %v", tc.raw, tc.isEnd, got, ok, tc.want)
		}
	}
	if _, ok := parseResumeDate("Actualidad", now, false); ok {
		t.Error("a present word is not a start date")
	}
}
