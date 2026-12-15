package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// proposalFakeStore adds the review endpoints and snapshots to fakeStore.
type proposalFakeStore struct {
	*fakeStore
	mu sync.Mutex

	snapshotLabels   []string
	snapshotMappings []json.RawMessage
	acceptedMode     string
	acceptedDiag     *ResumeParseDiagnostics
}

var _ resumeProposalStore = (*proposalFakeStore)(nil)

func (s *proposalFakeStore) AcceptResumeParseProposal(
	_ context.Context, id, ownerID string, expectedVersion int, proposalCreatedAt string,
	mapping json.RawMessage, parseMode string, diagnostics *ResumeParseDiagnostics,
) (*Resume, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.fakeStore.resume
	if r == nil || r.ID != id || r.OwnerProfileID != ownerID || r.MappingVersion != expectedVersion ||
		r.ParseProposal == nil || !sameProposal(r.ParseProposal, proposalCreatedAt) {
		return nil, false, nil
	}
	s.snapshotLabels = append(s.snapshotLabels, acceptSnapshotLabel)
	s.snapshotMappings = append(s.snapshotMappings, append(json.RawMessage(nil), r.Mapping...))
	r.Mapping = append(json.RawMessage(nil), mapping...)
	r.MappingVersion++
	r.ParseMode = parseMode
	r.ParseDiagnostics = diagnostics
	r.ParseProposal = nil
	s.acceptedMode = parseMode
	s.acceptedDiag = diagnostics
	return cloneResume(*r), true, nil
}

func (s *proposalFakeStore) DismissResumeParseProposal(_ context.Context, id, ownerID, proposalCreatedAt string) (*Resume, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	r := s.fakeStore.resume
	if r == nil || r.ID != id || r.OwnerProfileID != ownerID || r.ParseProposal == nil ||
		!sameProposal(r.ParseProposal, proposalCreatedAt) {
		return nil, false, nil
	}
	r.ParseProposal = nil
	return cloneResume(*r), true, nil
}

func (s *proposalFakeStore) ListResumeSnapshots(context.Context, string, string) ([]ResumeSnapshot, error) {
	return nil, nil
}

func (s *proposalFakeStore) CreateResumeSnapshot(
	_ context.Context, _, _, _, label, _, _ string, mapping json.RawMessage,
) (*ResumeSnapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.snapshotLabels = append(s.snapshotLabels, label)
	s.snapshotMappings = append(s.snapshotMappings, append(json.RawMessage(nil), mapping...))
	return &ResumeSnapshot{ID: "snap-1"}, nil
}

func (s *proposalFakeStore) UpdateResumeSnapshotMeta(context.Context, string, string, string, string, *string, *string) (*ResumeSnapshot, bool, error) {
	return nil, false, nil
}

func (s *proposalFakeStore) DeleteResumeSnapshot(context.Context, string, string, string) (bool, error) {
	return false, nil
}

const proposalCurrentMapping = `{"contact":{"name":"Jane Doe"},"summary":"Draft summary","skills":[],"experience":[],` +
	`"projects":[],"education":[],"certifications":[],"templateId":"modern",` +
	`"presentation":{"accentColor":"#123456","sectionTitles":{"experience":"Where I Worked"}}}`

const proposalReading = `{"contact":{"name":"Jane Doe","email":"jane@example.com"},"summary":"Platform engineer",` +
	`"skills":[{"name":"Go","category":"","tags":[],"weight":1}],"experience":[],"projects":[],"education":[],` +
	`"certifications":[],"templateId":"original","presentation":{"accentColor":"#000000",` +
	`"sectionTitles":{"experience":"Professional Experience","skills":"Technical Skills"}}}`

var proposalCreatedAt = time.Date(2026, 11, 17, 16, 5, 0, 123456789, time.UTC)

func newProposalStore() *proposalFakeStore {
	return &proposalFakeStore{fakeStore: &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, Title: "Jane Resume",
		RawText:        "Jane Doe\njane@example.com\nPlatform engineer\nSkills: Go",
		Mapping:        json.RawMessage(proposalCurrentMapping),
		MappingVersion: 3, ParseStatus: "ready", ParseMode: "basic",
		ParseProposal: &ResumeParseProposal{
			Mapping: json.RawMessage(proposalReading), ParseMode: "python", BasedOnVersion: 3,
			CreatedAt:   proposalCreatedAt,
			Diagnostics: &ResumeParseDiagnostics{ParserID: "unified-v1", Engine: engineLanePython},
		},
	}}}
}

func TestAcceptParseProposalKeepsCurrentLookAndSnapshotsFirst(t *testing.T) {
	store := newProposalStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	// The owner removed nothing but the reviewed body still carries the reading's
	// template; accepting it must not switch the résumé's template or colours.
	body := `{"expectedVersion":3,"mapping":` + proposalReading + `}`
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/parse-proposal/accept", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	got := decodeResume(t, rec)
	if got.ParseProposal != nil || got.MappingVersion != 4 || store.acceptedMode != "python" {
		t.Fatalf("proposal=%v version=%d mode=%q", got.ParseProposal, got.MappingVersion, store.acceptedMode)
	}
	var mapping Mapping
	if err := json.Unmarshal(got.Mapping, &mapping); err != nil {
		t.Fatal(err)
	}
	if mapping.Summary != "Platform engineer" || mapping.Contact.Email != "jane@example.com" {
		t.Fatalf("reading not applied: %+v", mapping)
	}
	if mapping.TemplateID != "modern" || mapping.Presentation == nil || mapping.Presentation.AccentColor != "#123456" {
		t.Fatalf("look changed on accept: template=%q presentation=%+v", mapping.TemplateID, mapping.Presentation)
	}
	titles := mapping.Presentation.SectionTitles
	if titles["experience"] != "Where I Worked" || titles["skills"] != "Technical Skills" {
		t.Fatalf("section titles=%v, want the owner's rename kept and the file's title added", titles)
	}
	if len(store.snapshotLabels) != 1 || string(store.snapshotMappings[0]) != proposalCurrentMapping {
		t.Fatalf("snapshots=%v, want the previous mapping saved before replacing it", store.snapshotLabels)
	}
	if store.acceptedDiag == nil || len(store.acceptedDiag.Diagnostics.Ungrounded) != 0 {
		t.Fatalf("diagnostics=%+v, want a clean exact-text check for the accepted reading", store.acceptedDiag)
	}
}

func TestAcceptParseProposalRejectsStaleVersion(t *testing.T) {
	store := newProposalStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	body := `{"expectedVersion":2,"mapping":` + proposalReading + `}`
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/parse-proposal/accept", strings.NewReader(body)))
	if rec.Code != http.StatusConflict {
		t.Fatalf("status=%d, want 409 (body=%s)", rec.Code, rec.Body.String())
	}
	if len(store.snapshotLabels) != 0 || string(store.resume.Mapping) != proposalCurrentMapping {
		t.Fatal("a stale accept must not snapshot or change the résumé")
	}
}

func TestAcceptParseProposalIsOwnerOnly(t *testing.T) {
	store := newProposalStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile("someone-else")}, nil)
	body := `{"expectedVersion":3,"mapping":` + proposalReading + `}`
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/parse-proposal/accept", strings.NewReader(body)))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status=%d, want 404", rec.Code)
	}
}

func TestDismissParseProposalLeavesTheResumeAndIsRepeatable(t *testing.T) {
	store := newProposalStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	for i := 0; i < 2; i++ {
		rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/parse-proposal/dismiss", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("dismiss %d: status=%d body=%s", i, rec.Code, rec.Body.String())
		}
		got := decodeResume(t, rec)
		if got.ParseProposal != nil || got.MappingVersion != 3 || string(got.Mapping) != proposalCurrentMapping {
			t.Fatalf("dismiss %d changed the résumé: %+v", i, got)
		}
	}
}

func TestPublicViewerNeverSeesTheProposal(t *testing.T) {
	store := newProposalStore()
	store.resume.IsPublic = true
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile("viewer")}, nil)
	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/r1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "parseProposal") {
		t.Fatalf("proposal leaked to a public viewer: %s", rec.Body.String())
	}
}

func TestBackgroundParseUsesTheAIReadingAloneWhenAvailable(t *testing.T) {
	pythonCalls := 0
	parser := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/parse" {
			pythonCalls++
		}
		http.NotFound(w, r)
	}))
	t.Cleanup(parser.Close)
	llmCalls := 0
	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		llmCalls++
		summary := "Platform engineer"
		if llmCalls > 1 {
			summary = "Principal platform engineer"
		}
		reply := `{"contact":{"name":"Jane Doe","headline":"Principal Systems Engineer","tagline":"Go | Kubernetes","email":"jane@example.com","phone":"","location":"Austin, TX","links":[]},` +
			`"summary":"` + summary + `","skills":[{"name":"Go","category":"","tags":["go"],"weight":1}],` +
			`"experience":[],"projects":[],"education":[],"certifications":[],"awards":[],"publications":[],"languages":[],` +
			`"sectionTitles":{},"sectionOrder":[],"templateId":"modern"}`
		content, _ := json.Marshal(reply)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":` + string(content) + `}}]}`))
	}))
	t.Cleanup(llm.Close)
	t.Setenv("OPENAI_BASE_URL", llm.URL)

	store := newIngestionFakeStore(&fakeStore{})
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o-mini"))
	h.SetPythonParserClient(newPythonParserClient(parser.URL+"/api", parser.Client()))

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nPrincipal Systems Engineer\nAustin, TX\nPlatform engineer\nGo")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
	}
	created := decodeResume(t, rec)
	store.waitForCompletion(t)
	snapshot := store.snapshot()
	if snapshot.completeCalls != 1 || snapshot.current.ParseStatus != "ready" || snapshot.current.ParseMode != "ai" {
		t.Fatalf("initial upload: complete=%d status=%q mode=%q, want direct AI completion",
			snapshot.completeCalls, snapshot.current.ParseStatus, snapshot.current.ParseMode)
	}
	if pythonCalls != 0 {
		t.Fatalf("python parse called %d times; want 0", pythonCalls)
	}
	var gotMapping Mapping
	if err := json.Unmarshal(snapshot.current.Mapping, &gotMapping); err != nil {
		t.Fatal(err)
	}
	if gotMapping.Contact.Headline != "Principal Systems Engineer" || gotMapping.Contact.Location != "Austin, TX" {
		t.Fatalf("headline/location omitted in AI mapping: %+v", gotMapping.Contact)
	}
	if gotMapping.TemplateID != "modern" {
		t.Fatalf("templateId = %q, want modern", gotMapping.TemplateID)
	}

	// Reprocessing an already-AI-parsed resume creates a proposal so user edits are protected.
	reprocessRec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/"+created.ID+"/process", nil))
	if reprocessRec.Code != http.StatusAccepted {
		t.Fatalf("reprocess status=%d body=%s", reprocessRec.Code, reprocessRec.Body.String())
	}
	store.waitForCompletion(t)
	reSnap := store.snapshot()
	if reSnap.proposal == nil || reSnap.proposal.ParseMode != "ai" {
		t.Fatalf("reprocess proposal=%+v, want AI proposal", reSnap.proposal)
	}
}

func TestAcceptOrDismissRefusesAReadingTheOwnerDidNotReview(t *testing.T) {
	store := newProposalStore()
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	older := proposalCreatedAt.Add(-time.Minute).Format(time.RFC3339Nano)

	body := `{"expectedVersion":3,"proposalCreatedAt":"` + older + `","mapping":` + proposalReading + `}`
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/parse-proposal/accept", strings.NewReader(body)))
	if rec.Code != http.StatusConflict {
		t.Fatalf("accept of another reading: status=%d, want 409", rec.Code)
	}
	rec = serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/parse-proposal/dismiss",
		strings.NewReader(`{"proposalCreatedAt":"`+older+`"}`)))
	if rec.Code != http.StatusConflict {
		t.Fatalf("dismiss of another reading: status=%d, want 409", rec.Code)
	}
	if store.resume.ParseProposal == nil || len(store.snapshotLabels) != 0 {
		t.Fatal("a refused accept or dismiss must leave the waiting reading and history alone")
	}

	reviewed := proposalCreatedAt.Format(time.RFC3339Nano)
	body = `{"expectedVersion":3,"proposalCreatedAt":"` + reviewed + `","mapping":` + proposalReading + `}`
	rec = serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/parse-proposal/accept", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("accept of the reviewed reading: status=%d body=%s", rec.Code, rec.Body.String())
	}
}

func TestSameResumeContentIgnoresTagsWeightsAndLook(t *testing.T) {
	a := json.RawMessage(`{"contact":{"name":"Jane"},"skills":[{"name":"Go","category":"Backend","tags":["go"],"weight":1}],` +
		`"experience":[{"company":"Acme","role":"Engineer","bullets":[{"text":"Built X","tags":["x"]}]}],"templateId":"original"}`)
	b := json.RawMessage(`{"contact":{"name":"Jane"},"skills":[{"name":"Go","category":"Backend","tags":["golang"],"weight":0.8}],` +
		`"experience":[{"company":"Acme","role":"Engineer","bullets":["Built X"]}],"presentation":{"accentColor":"#000"}}`)
	if !sameResumeContent(a, b) {
		t.Fatal("tags, weights and look must not count as a change")
	}
	c := json.RawMessage(`{"contact":{"name":"Jane"},"skills":[{"name":"Go","category":"Backend"}],` +
		`"experience":[{"company":"Acme","role":"Engineer","bullets":["Built X and Y"]}]}`)
	if sameResumeContent(a, c) {
		t.Fatal("a changed bullet is a change")
	}
}
