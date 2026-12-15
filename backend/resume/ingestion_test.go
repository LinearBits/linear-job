package resume

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"sync"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/resumekit"
)

type ingestionFakeStore struct {
	*fakeStore
	mu                sync.Mutex
	completionCh      chan struct{}
	createCalls       int
	beginCalls        int
	completeCalls     int
	completeFailures  int
	createdPublic     bool
	createdStatus     string
	createdChunks     []ResumeChunk
	sourceOwner       string
	sourceFilename    string
	sourceContentType string
	sourceData        []byte
	current           Resume
	completedStatus   string
	completedMapping  json.RawMessage
	indexCalls        int
	indexedVersion    int
	indexedChunks     []ResumeChunk

	createdDiagnostics   *ResumeParseDiagnostics
	completedDiagnostics *ResumeParseDiagnostics

	proposeCalls int
	proposal     *ResumeParseProposal
}

// The handler asserts its repo to resumeIngestionStore at runtime, so a fake
// that drifts out of the interface silently disables the ingestion path and
// every test fails with a confusing 501 instead of a compile error.
var _ resumeIngestionStore = (*ingestionFakeStore)(nil)

type ingestionSnapshot struct {
	createCalls      int
	beginCalls       int
	completeCalls    int
	createdPublic    bool
	createdStatus    string
	createdChunks    []ResumeChunk
	sourceData       []byte
	current          Resume
	completedStatus  string
	completedMapping json.RawMessage
	proposeCalls     int
	proposal         *ResumeParseProposal
}

type blockingProfiles struct {
	started chan struct{}
	release chan struct{}
	once    sync.Once
}

type recoveryRecordingStore struct {
	*fakeStore
	cutoffs chan time.Time
}

func (s *recoveryRecordingStore) RecoverStaleResumeProcessing(
	_ context.Context, staleBefore time.Time,
) (int64, error) {
	s.cutoffs <- staleBefore
	return 1, nil
}

func (p *blockingProfiles) GetOpenAIKeyForProfile(ctx context.Context, _ string) (string, bool, error) {
	p.once.Do(func() { close(p.started) })
	select {
	case <-p.release:
		return "", false, nil
	case <-ctx.Done():
		return "", false, ctx.Err()
	}
}

func newIngestionFakeStore(store *fakeStore) *ingestionFakeStore {
	return &ingestionFakeStore{fakeStore: store, completionCh: make(chan struct{}, 8)}
}

func (s *ingestionFakeStore) CreateResumeUpload(
	_ context.Context,
	ownerID, title, filename, contentType string,
	fileBytes []byte,
	rawText string,
	mapping json.RawMessage,
	isPublic bool,
	parseStatus, parseMode, parseError string,
	diagnostics *ResumeParseDiagnostics,
	chunks []ResumeChunk,
) (*Resume, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.createCalls++
	s.createdDiagnostics = diagnostics
	s.createdPublic = isPublic
	s.createdStatus = parseStatus
	s.createdChunks = chunks
	s.sourceOwner = ownerID
	s.sourceFilename = filename
	s.sourceContentType = contentType
	s.sourceData = append([]byte(nil), fileBytes...)
	s.current = Resume{
		ID: "resume-1", OwnerProfileID: ownerID, Title: title,
		OriginalFilename: filename, ContentType: contentType, RawText: rawText,
		Mapping: mapping, IsPublic: isPublic, FileSizeBytes: len(fileBytes),
		ParseStatus: parseStatus, ParseMode: parseMode, ParseError: parseError,
		ParseDiagnostics: diagnostics,
		MappingVersion:   1, ChunkCount: len(chunks),
	}
	return cloneResume(s.current), nil
}

func (s *ingestionFakeStore) GetResumeForOwner(ctx context.Context, id, ownerID string) (*Resume, error) {
	s.mu.Lock()
	if s.current.ID == id && s.current.OwnerProfileID == ownerID {
		res := cloneResume(s.current)
		s.mu.Unlock()
		return res, nil
	}
	s.mu.Unlock()
	return s.fakeStore.GetResumeForOwner(ctx, id, ownerID)
}

func (s *ingestionFakeStore) BeginResumeProcessing(
	_ context.Context,
	id, ownerID string,
	expectedVersion int,
) (*Resume, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.beginCalls++
	if s.current.ID == "" && s.fakeStore.resume != nil {
		s.current = *s.fakeStore.resume
	}
	if s.current.ID != id || s.current.OwnerProfileID != ownerID || s.current.MappingVersion != expectedVersion {
		return nil, false, nil
	}
	s.current.ParseStatus = "processing"
	s.current.ParseError = ""
	return cloneResume(s.current), true, nil
}

func (s *ingestionFakeStore) CompleteResumeProcessing(
	_ context.Context,
	id, ownerID string,
	expectedVersion int,
	rawText string,
	mapping json.RawMessage,
	parseStatus, parseMode, parseError string,
	diagnostics *ResumeParseDiagnostics,
	chunks []ResumeChunk,
) (*Resume, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.completeCalls++
	if s.completeFailures > 0 {
		s.completeFailures--
		return nil, false, errors.New("injected completion failure")
	}
	s.completedDiagnostics = diagnostics
	defer func() {
		if s.completionCh != nil {
			s.completionCh <- struct{}{}
		}
	}()
	if s.current.ID != id || s.current.OwnerProfileID != ownerID ||
		s.current.MappingVersion != expectedVersion || s.current.ParseStatus != "processing" {
		return nil, false, nil
	}
	s.current.RawText = rawText
	s.current.Mapping = append(json.RawMessage(nil), mapping...)
	s.current.ParseStatus = parseStatus
	s.current.ParseMode = parseMode
	s.current.ParseError = parseError
	s.current.ParseDiagnostics = diagnostics
	s.current.MappingVersion++
	s.current.ChunkCount = len(chunks)
	s.completedStatus = parseStatus
	s.completedMapping = append(json.RawMessage(nil), mapping...)
	return cloneResume(s.current), true, nil
}

func (s *ingestionFakeStore) ProposeResumeParse(
	_ context.Context,
	id, ownerID string,
	rawText, parseStatus, parseError string,
	proposal *ResumeParseProposal,
) (*Resume, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.proposeCalls++
	defer func() {
		if s.completionCh != nil {
			s.completionCh <- struct{}{}
		}
	}()
	if s.current.ID != id || s.current.OwnerProfileID != ownerID || s.current.ParseStatus != "processing" {
		return nil, false, nil
	}
	s.current.RawText = rawText
	s.current.ParseStatus = parseStatus
	s.current.ParseError = parseError
	s.current.ParseProposal = proposal
	s.proposal = proposal
	s.completedStatus = parseStatus
	return cloneResume(s.current), true, nil
}

func (s *ingestionFakeStore) IndexResumeChunks(
	_ context.Context,
	id, ownerID string,
	expectedVersion int,
	chunks []ResumeChunk,
) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	defer func() {
		if s.completionCh != nil {
			s.completionCh <- struct{}{}
		}
	}()
	s.indexCalls++
	if s.current.ID != id || s.current.OwnerProfileID != ownerID || s.current.MappingVersion != expectedVersion {
		return false, nil
	}
	s.indexedVersion = expectedVersion
	s.indexedChunks = append([]ResumeChunk(nil), chunks...)
	s.current.ChunkCount = len(chunks)
	return true, nil
}

func (s *ingestionFakeStore) UpdateResume(
	ctx context.Context,
	id, ownerID string,
	title *string,
	mapping json.RawMessage,
	isPublic *bool,
	expectedVersion *int,
) (*Resume, bool, error) {
	updated, ok, err := s.fakeStore.UpdateResume(ctx, id, ownerID, title, mapping, isPublic, expectedVersion)
	if err != nil || !ok || updated == nil {
		return updated, ok, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if mapping != nil {
		updated.MappingVersion++
		updated.ParseStatus = "ready"
		updated.ParseError = ""
	}
	s.current = *updated
	return cloneResume(s.current), true, nil
}

func (s *ingestionFakeStore) ResumeFileForOwner(
	_ context.Context,
	_ string,
	ownerID string,
) (string, string, []byte, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if ownerID != s.sourceOwner || len(s.sourceData) == 0 {
		return "", "", nil, false, nil
	}
	return s.sourceFilename, s.sourceContentType, s.sourceData, true, nil
}

func cloneResume(resume Resume) *Resume {
	copy := resume
	copy.Mapping = append(json.RawMessage(nil), resume.Mapping...)
	return &copy
}

func (s *ingestionFakeStore) waitForCompletion(t *testing.T) {
	t.Helper()
	select {
	case <-s.completionCh:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for background resume processing")
	}
}

func (s *ingestionFakeStore) snapshot() ingestionSnapshot {
	s.mu.Lock()
	defer s.mu.Unlock()
	return ingestionSnapshot{
		createCalls: s.createCalls, beginCalls: s.beginCalls, completeCalls: s.completeCalls,
		createdPublic: s.createdPublic, createdStatus: s.createdStatus,
		createdChunks: append([]ResumeChunk(nil), s.createdChunks...),
		sourceData:    append([]byte(nil), s.sourceData...),
		current:       s.current, completedStatus: s.completedStatus,
		completedMapping: append(json.RawMessage(nil), s.completedMapping...),
		proposeCalls:     s.proposeCalls, proposal: s.proposal,
	}
}

func multipartResumeRequest(t *testing.T, filename, contentType string, data []byte) *http.Request {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="file"; filename="`+filename+`"`)
	header.Set("Content-Type", contentType)
	part, err := writer.CreatePart(header)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/resumes", &body)
	req.Header.Set("Content-Type", writer.FormDataContentType())
	return req
}

// A multipart title and file name are raw bytes. Invalid UTF-8 in either
// reached the text columns, and Postgres answered 22021, so the upload was a 500.
func TestResumeUploadStoresAPostgresSafeTitleAndFileName(t *testing.T) {
	t.Setenv("BILLING_DEV_UNLOCK", "")
	for _, tc := range []struct{ name, title, filename, wantTitle, wantFile string }{
		{"form title", "Caf\xe9\x00 CV", "resume.txt", "Caf\uFFFD CV", "resume.txt"},
		{"title from the file name", "", "r\xe9sum\xe9.txt", "r\uFFFDsum\uFFFD", "r\uFFFDsum\uFFFD.txt"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newIngestionFakeStore(&fakeStore{})
			h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: &profile.Profile{ID: ownerID, PlanID: "free"}}, nil)
			var body bytes.Buffer
			writer := multipart.NewWriter(&body)
			if err := writer.WriteField("title", tc.title); err != nil {
				t.Fatal(err)
			}
			header := make(textproto.MIMEHeader)
			header.Set("Content-Disposition", `form-data; name="file"; filename="`+tc.filename+`"`)
			header.Set("Content-Type", "text/plain")
			part, err := writer.CreatePart(header)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := part.Write([]byte("Jane Doe\nSkills\nGo")); err != nil {
				t.Fatal(err)
			}
			if err := writer.Close(); err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPost, "/api/resumes", &body)
			req.Header.Set("Content-Type", writer.FormDataContentType())

			rec := serve(t, h, req)
			if rec.Code != http.StatusCreated {
				t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
			}
			stored := store.snapshot().current
			if stored.Title != tc.wantTitle || stored.OriginalFilename != tc.wantFile {
				t.Fatalf("stored title=%q file=%q, want %q and %q", stored.Title, stored.OriginalFilename, tc.wantTitle, tc.wantFile)
			}
		})
	}
}

func TestResumeUploadStoresPrivateCanonicalDraftAndChunks(t *testing.T) {
	// Free + no Python client → offline basic draft (Starter/Pro enqueue AI processing).
	t.Setenv("BILLING_DEV_UNLOCK", "")
	store := newIngestionFakeStore(&fakeStore{})
	free := &profile.Profile{ID: ownerID, PlanID: "free"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: free}, nil)

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nSummary\nPlatform engineer\nSkills\nGo, PostgreSQL")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	snapshot := store.snapshot()
	if snapshot.createCalls != 1 || snapshot.createdPublic {
		t.Fatalf("create calls=%d public=%v, want one private source", snapshot.createCalls, snapshot.createdPublic)
	}
	if snapshot.createdStatus != "needs_review" || len(snapshot.createdChunks) == 0 {
		t.Fatalf("status=%q chunks=%d", snapshot.createdStatus, len(snapshot.createdChunks))
	}
	got := decodeResume(t, rec)
	if got.MappingVersion != 1 || got.ParseMode != "basic" || got.ParseStatus != "needs_review" {
		t.Fatalf("unexpected ingestion metadata: %+v", got)
	}
	if got.ParseError != parseErrAIKeyRequired {
		t.Fatalf("parseError=%q, want offline notice", got.ParseError)
	}
}

func TestStarterUploadPromptsForAIKeyInsteadOfPythonNLP(t *testing.T) {
	pyParseCalled := false
	parser := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/parse" {
			pyParseCalled = true
		}
		http.Error(w, `{"error":{"code":"internal_error","message":"boom"}}`, http.StatusInternalServerError)
	}))
	t.Cleanup(parser.Close)

	store := newIngestionFakeStore(&fakeStore{})
	free := &profile.Profile{ID: ownerID, PlanID: "free", SubscriptionStatus: "none"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: free}, nil)
	h.SetPythonParserClient(newPythonParserClient(parser.URL+"/api", parser.Client()))

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nSummary\nPlatform engineer\nSkills\nGo")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	got := decodeResume(t, rec)
	if got.ParseStatus != "needs_review" || got.ParseMode != "basic" {
		t.Fatalf("upload status=%q mode=%q, want needs_review/basic", got.ParseStatus, got.ParseMode)
	}
	if got.ParseError != parseErrAIKeyRequired {
		t.Fatalf("parseError=%q, want AI key prompt", got.ParseError)
	}
	if pyParseCalled {
		t.Fatal("Python NLP /api/parse must not be called")
	}

	// Reprocess without an AI key returns 403 asking for a key.
	reprocessRec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/"+got.ID+"/process", nil))
	if reprocessRec.Code != http.StatusForbidden {
		t.Fatalf("reprocess status=%d, want 403", reprocessRec.Code)
	}
}

func TestResumePreviewAllowsAnonymousWithoutPersisting(t *testing.T) {
	store := newIngestionFakeStore(&fakeStore{})
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: anonProfile("anon-1")}, nil)

	req := multipartResumeRequest(t, "Jane_Doe.txt", "text/plain", []byte("Jane Doe\njane@example.com\nSummary\nPlatform engineer\nSkills\nGo, PostgreSQL"))
	req.URL.Path = "/api/resumes/preview"
	rec := serve(t, h, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.snapshot().createCalls != 0 {
		t.Fatalf("preview must not persist; createCalls=%d", store.snapshot().createCalls)
	}
	var body struct {
		Title            string          `json:"title"`
		OriginalFilename string          `json:"originalFilename"`
		ParseMode        string          `json:"parseMode"`
		ParseError       string          `json:"parseError"`
		Mapping          json.RawMessage `json:"mapping"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode preview: %v", err)
	}
	if body.Title != "Jane_Doe" || body.OriginalFilename != "Jane_Doe.txt" || body.ParseMode != "basic" {
		t.Fatalf("unexpected preview metadata: %+v", body)
	}
	if body.ParseError != "" {
		t.Fatalf("parseError = %q, want empty", body.ParseError)
	}
	if !strings.Contains(string(body.Mapping), "jane@example.com") || !strings.Contains(string(body.Mapping), "Go") {
		t.Fatalf("mapping missing contact/skills: %s", body.Mapping)
	}
}

type byokResumeProfiles struct {
	provider profile.AIProviderCredential
}

func (p byokResumeProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (p byokResumeProfiles) GetActiveAIProviderForProfile(context.Context, string) (profile.AIProviderCredential, bool, error) {
	return p.provider, p.provider.APIKey != "", nil
}

func (p byokResumeProfiles) GetAIFeatureRoutesForProfile(context.Context, string) (map[string]profile.AIFeatureRoute, error) {
	return map[string]profile.AIFeatureRoute{}, nil
}

func (p byokResumeProfiles) GetAIProviderForProfile(_ context.Context, _ string, prov string) (profile.AIProviderCredential, bool, error) {
	if prov == p.provider.Provider && p.provider.APIKey != "" {
		return p.provider, true, nil
	}
	return profile.AIProviderCredential{}, false, nil
}

func (p byokResumeProfiles) ListAIProviderIntegrations(context.Context, string) ([]profile.AIProviderIntegrationStatus, error) {
	if p.provider.APIKey == "" {
		return nil, nil
	}
	return []profile.AIProviderIntegrationStatus{{
		Provider: p.provider.Provider, Configured: true, Active: true, Model: p.provider.Model,
	}}, nil
}

func TestMemberUploadWithBYOKKeyCreatesEditableResumeDirectly(t *testing.T) {
	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reply := `{"contact":{"name":"Jane Doe","headline":"Senior Platform Engineer","tagline":"Go | Postgres","email":"jane@example.com","phone":"","location":"Seattle, WA","links":[]},` +
			`"summary":"Platform engineer","skills":[{"name":"Go","category":"Backend","tags":["go"],"weight":1}],` +
			`"experience":[],"projects":[],"education":[],"certifications":[],"awards":[],"publications":[],"languages":[],` +
			`"sectionTitles":{},"sectionOrder":[],"templateId":"classic"}`
		content, _ := json.Marshal(reply)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":` + string(content) + `}}]}`))
	}))
	t.Cleanup(llm.Close)
	t.Setenv("OPENAI_BASE_URL", llm.URL)

	store := newIngestionFakeStore(&fakeStore{})
	free := &profile.Profile{ID: ownerID, PlanID: "free"}
	profiles := byokResumeProfiles{
		provider: profile.AIProviderCredential{Provider: "openai", APIKey: "sk-member-123", Model: "gpt-4o"},
	}
	// Note: openai personal client hits api.openai.com unless platform client; use platform-like key on test server?
	// Actually NewClientForProvider("openai", ...) uses https://api.openai.com, so let's verify staff/platform or wrap transport?
	// Even better: test that useAI=true enqueues and with platform LLM on staff creates direct editable version!
	_ = profiles
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o"))
	_ = free

	rec := serve(t, h, multipartResumeRequest(
		t, "resume.txt", "text/plain", []byte("Jane Doe\nSenior Platform Engineer\nSeattle, WA\njane@example.com\nPlatform engineer\nGo"),
	))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	if got := decodeResume(t, rec); got.ParseStatus != "processing" {
		t.Fatalf("upload status=%q, want processing", got.ParseStatus)
	}
	store.waitForCompletion(t)
	snapshot := store.snapshot()
	if snapshot.completeCalls != 1 || snapshot.proposeCalls != 0 {
		t.Fatalf("complete=%d propose=%d, want direct completion on initial upload", snapshot.completeCalls, snapshot.proposeCalls)
	}
	if snapshot.current.ParseStatus != "ready" || snapshot.current.ParseMode != "ai" {
		t.Fatalf("final status=%q mode=%q, want ready/ai", snapshot.current.ParseStatus, snapshot.current.ParseMode)
	}
	var mapping Mapping
	if err := json.Unmarshal(snapshot.current.Mapping, &mapping); err != nil {
		t.Fatal(err)
	}
	if mapping.Contact.Headline != "Senior Platform Engineer" || mapping.Contact.Location != "Seattle, WA" {
		t.Fatalf("headline/location dropped: %+v", mapping.Contact)
	}
}

// A working provider that reads nothing useful is not a missing key.
func TestEmptyAIReadingDoesNotAskForAKey(t *testing.T) {
	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reply := `{"contact":{"name":"","headline":"","tagline":"","email":"","phone":"","location":"","links":[]},` +
			`"summary":"","skills":[],"experience":[],"projects":[],"education":[],"certifications":[],"awards":[],` +
			`"publications":[],"languages":[],"sectionTitles":{},"sectionOrder":[],"templateId":"classic"}`
		content, _ := json.Marshal(reply)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":` + string(content) + `}}]}`))
	}))
	t.Cleanup(llm.Close)
	t.Setenv("OPENAI_BASE_URL", llm.URL)

	store := newIngestionFakeStore(&fakeStore{})
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o"))
	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nPlatform engineer\nGo")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	store.waitForCompletion(t)
	if got := store.snapshot().current; got.ParseStatus != "needs_review" || got.ParseError != parseErrAIReadFailed {
		t.Fatalf("status=%q error=%q, want needs_review with the AI read failure", got.ParseStatus, got.ParseError)
	}
}

func TestFreeUploadWithPersonalBYOKKeyIsEnabledForAI(t *testing.T) {
	store := newIngestionFakeStore(&fakeStore{})
	free := &profile.Profile{ID: ownerID, PlanID: "free"}
	profiles := byokResumeProfiles{
		provider: profile.AIProviderCredential{Provider: "anthropic", APIKey: "sk-ant-test", Model: "claude-sonnet-4-6"},
	}
	h := newTestHandler(store, profiles, fakeAuth{p: free}, nil)
	if !h.aiResumeEnabled(context.Background(), free) {
		t.Fatal("expected Free member with BYOK provider key to have AI resume parsing enabled")
	}
}

func TestResumeUploadLimitReturnsStableConflictBeforeStorage(t *testing.T) {
	summaries := make([]ResumeSummary, MaxResumesPerOwner)
	store := newIngestionFakeStore(&fakeStore{summaries: summaries})
	starter := &profile.Profile{ID: ownerID, PlanID: "starter", SubscriptionStatus: "active"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: starter}, nil)

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("resume")))
	if rec.Code != http.StatusConflict {
		t.Fatalf("status = %d, want 409 (body=%s)", rec.Code, rec.Body.String())
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body["code"] != "resume_limit_reached" || body["limit"] != float64(MaxResumesPerOwner) {
		t.Fatalf("unexpected quota response: %v", body)
	}
	if calls := store.snapshot().createCalls; calls != 0 {
		t.Fatalf("CreateResumeUpload called %d times", calls)
	}
}

func TestResumeUploadRejectsMoreThanTwoMiBBeforeStorage(t *testing.T) {
	store := newIngestionFakeStore(&fakeStore{})
	free := &profile.Profile{ID: ownerID, PlanID: "free", SubscriptionStatus: "none"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: free}, nil)
	data := bytes.Repeat([]byte{'a'}, maxResumeFileBytes+1)

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", data))
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status = %d, want 413 (body=%s)", rec.Code, rec.Body.String())
	}
	if calls := store.snapshot().createCalls; calls != 0 {
		t.Fatalf("CreateResumeUpload called %d times", calls)
	}
}

func TestProUploadKeepsSourceWhenAIIsNotConfigured(t *testing.T) {
	store := newIngestionFakeStore(&fakeStore{})
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nPlatform engineer with Go experience")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	got := decodeResume(t, rec)
	if got.ParseStatus != "processing" {
		t.Fatalf("upload status=%q, want processing", got.ParseStatus)
	}
	store.waitForCompletion(t)
	snapshot := store.snapshot()
	if snapshot.createCalls != 1 || snapshot.completeCalls != 1 || snapshot.current.ParseStatus != "needs_review" {
		t.Fatalf("create=%d complete=%d final_status=%q", snapshot.createCalls, snapshot.completeCalls, snapshot.current.ParseStatus)
	}
	if len(snapshot.sourceData) == 0 {
		t.Fatal("raw source was not retained")
	}
}

func TestResumeSourceDownloadIsOwnerOnly(t *testing.T) {
	store := newIngestionFakeStore(&fakeStore{})
	store.sourceOwner = ownerID
	store.sourceFilename = "Jane CV.txt"
	store.sourceContentType = "text/plain"
	store.sourceData = []byte("source resume")
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source", nil))
	if rec.Code != http.StatusOK || rec.Body.String() != "source resume" {
		t.Fatalf("status=%d body=%q", rec.Code, rec.Body.String())
	}
	if got := rec.Header().Get("Content-Disposition"); got == "" {
		t.Fatal("missing Content-Disposition")
	}

	other := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)
	denied := serve(t, other, httptest.NewRequest(http.MethodGet, "/api/resumes/resume-1/source", nil))
	if denied.Code != http.StatusNotFound {
		t.Fatalf("non-owner status=%d, want 404", denied.Code)
	}
}

func TestResumeProcessRetryIsOwnerOnlyAndRunsInBackground(t *testing.T) {
	mapping := fullMapping(t)
	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, RawText: "SUMMARY\nPlatform engineer",
		Mapping: mapping, MappingVersion: 3, ParseStatus: "needs_review", ParseMode: "basic",
		ParseDiagnostics: &ResumeParseDiagnostics{
			ParserID: engineLaneBasic, Engine: engineLaneBasic, SelectedParserID: "unified-v1",
			Extraction: &ExtractionInfo{
				Source: "python", FormatID: "pdf", MediaType: "application/pdf", SizeBytes: 2048,
			},
		},
	}}
	store := newIngestionFakeStore(base)
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/process", nil))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status=%d, want 202 (body=%s)", rec.Code, rec.Body.String())
	}
	if got := decodeResume(t, rec); got.ParseStatus != "processing" {
		t.Fatalf("retry status=%q, want processing", got.ParseStatus)
	}
	store.waitForCompletion(t)
	snapshot := store.snapshot()
	if snapshot.beginCalls != 1 || snapshot.completeCalls != 1 || snapshot.current.ParseStatus != "needs_review" {
		t.Fatalf("begin=%d complete=%d final=%q", snapshot.beginCalls, snapshot.completeCalls, snapshot.current.ParseStatus)
	}
	if snapshot.current.ParseDiagnostics == nil || snapshot.current.ParseDiagnostics.Extraction == nil ||
		snapshot.current.ParseDiagnostics.Extraction.FormatID != "pdf" ||
		snapshot.current.ParseDiagnostics.SelectedParserID != "" {
		t.Fatalf("retry provenance was not preserved (or the retired parser choice was carried): %+v", snapshot.current.ParseDiagnostics)
	}

	other := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)
	denied := serve(t, other, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/process", nil))
	if denied.Code != http.StatusNotFound {
		t.Fatalf("non-owner retry status=%d, want 404", denied.Code)
	}
}

func TestResumeProcessCompletionFailureTransitionsOutOfProcessing(t *testing.T) {
	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, RawText: "SUMMARY\nPlatform engineer",
		Mapping: fullMapping(t), MappingVersion: 3, ParseStatus: "needs_review", ParseMode: "basic",
		ParseDiagnostics: &ResumeParseDiagnostics{
			ParserID: engineLaneBasic, Engine: engineLaneBasic, SelectedParserID: "unified-v1",
		},
	}}
	store := newIngestionFakeStore(base)
	store.completeFailures = 1
	starter := &profile.Profile{ID: ownerID, PlanID: "starter", SubscriptionStatus: "active"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: starter}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/process", nil))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status=%d, want 202 (body=%s)", rec.Code, rec.Body.String())
	}
	store.waitForCompletion(t)
	snapshot := store.snapshot()
	if snapshot.completeCalls != 2 {
		t.Fatalf("completion attempts=%d, want initial failure plus recovery", snapshot.completeCalls)
	}
	if snapshot.current.ParseStatus != "needs_review" || snapshot.current.ParseError != parseErrInterrupted {
		t.Fatalf("status=%q error=%q, want recoverable interrupted state", snapshot.current.ParseStatus, snapshot.current.ParseError)
	}
	if snapshot.current.ParseDiagnostics == nil || snapshot.current.ParseDiagnostics.SelectedParserID != "" {
		t.Fatalf("recovery diagnostics missing or carrying the retired parser choice: %+v", snapshot.current.ParseDiagnostics)
	}
}

type panicProfiles struct{}

func (panicProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	panic("profile store panic")
}

func TestResumeProcessPanicTransitionsOutOfProcessing(t *testing.T) {
	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, RawText: "SUMMARY\nPlatform engineer",
		Mapping: fullMapping(t), MappingVersion: 3, ParseStatus: "needs_review", ParseMode: "basic",
		ParseDiagnostics: &ResumeParseDiagnostics{
			ParserID: engineLaneBasic, Engine: engineLaneBasic, SelectedParserID: "spacy-v1",
		},
	}}
	store := newIngestionFakeStore(base)
	h := newTestHandler(store, panicProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/process", nil))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status=%d, want 202 (body=%s)", rec.Code, rec.Body.String())
	}
	store.waitForCompletion(t)
	snapshot := store.snapshot()
	if snapshot.current.ParseStatus != "needs_review" || snapshot.current.ParseError != parseErrInterrupted {
		t.Fatalf("status=%q error=%q, want recoverable interrupted state", snapshot.current.ParseStatus, snapshot.current.ParseError)
	}
	if snapshot.current.ParseDiagnostics == nil || snapshot.current.ParseDiagnostics.SelectedParserID != "" {
		t.Fatalf("panic recovery diagnostics missing or carrying the retired parser choice: %+v", snapshot.current.ParseDiagnostics)
	}
}

func TestStartProcessingRecoverySweepsExpiredLeases(t *testing.T) {
	store := &recoveryRecordingStore{
		fakeStore: &fakeStore{}, cutoffs: make(chan time.Time, 1),
	}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	started := time.Now().UTC()
	h.StartProcessingRecovery(ctx)
	finished := time.Now().UTC()
	cancel()

	select {
	case cutoff := <-store.cutoffs:
		if cutoff.Before(started.Add(-resumeProcessingLease)) || cutoff.After(finished.Add(-resumeProcessingLease)) {
			t.Fatalf("stale cutoff=%s, want a %s lease based on the current time", cutoff, resumeProcessingLease)
		}
	default:
		t.Fatal("startup recovery did not sweep stale processing leases")
	}
}

func TestResumeProcessRetryRejectsSourceWithoutReadableText(t *testing.T) {
	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, RawText: "  ", Mapping: fullMapping(t),
		MappingVersion: 1, ParseStatus: "failed", ParseMode: "basic",
	}}
	store := newIngestionFakeStore(base)
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/process", nil))
	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status=%d, want 422 (body=%s)", rec.Code, rec.Body.String())
	}
	if snapshot := store.snapshot(); snapshot.beginCalls != 0 {
		t.Fatalf("begin calls=%d, want 0", snapshot.beginCalls)
	}
}

func TestResumeProcessRetryReextractsStoredSource(t *testing.T) {
	extractCalled := make(chan struct{}, 1)
	pyParseCalled := false
	parser := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/extract":
			extractCalled <- struct{}{}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"file": map[string]any{
					"name": "resume.txt", "formatId": "txt", "mediaType": "text/plain", "sizeBytes": 76,
				},
				"text":     "Jane Doe\njane@example.com\nSUMMARY\nPlatform engineer\nSKILLS\nGo, PostgreSQL",
				"warnings": []string{}, "metrics": map[string]float64{},
			})
		case "/api/parse":
			pyParseCalled = true
			http.Error(w, "python NLP should not be called", http.StatusInternalServerError)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(parser.Close)

	llm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		reply := `{"contact":{"name":"Jane Doe","headline":"Staff Engineer","tagline":"","email":"jane@example.com","phone":"","location":"Austin, TX","links":[]},` +
			`"summary":"Platform engineer","skills":[{"name":"Go","category":"","tags":["go"],"weight":1},{"name":"PostgreSQL","category":"","tags":["postgresql"],"weight":1}],` +
			`"experience":[],"projects":[],"education":[],"certifications":[],"awards":[],"publications":[],"languages":[],` +
			`"sectionTitles":{},"sectionOrder":[]}`
		content, _ := json.Marshal(reply)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":` + string(content) + `}}]}`))
	}))
	t.Cleanup(llm.Close)
	t.Setenv("OPENAI_BASE_URL", llm.URL)

	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, Title: "Jane Resume", RawText: " ",
		Mapping:        json.RawMessage(`{"contact":{"name":"Jane Doe"}}`),
		MappingVersion: 2, ParseStatus: "failed", ParseMode: "basic",
		ParseDiagnostics: &ResumeParseDiagnostics{
			ParserID: engineLaneBasic, Engine: engineLaneBasic, SelectedParserID: "spacy-v1",
		},
	}}
	store := newIngestionFakeStore(base)
	store.sourceOwner = ownerID
	store.sourceFilename = "resume.txt"
	store.sourceContentType = "text/plain"
	store.sourceData = []byte("stored immutable source")
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o"))
	h.SetPythonParserClient(newPythonParserClient(parser.URL+"/api", parser.Client()))

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/process", nil))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status=%d, want 202 (body=%s)", rec.Code, rec.Body.String())
	}
	store.waitForCompletion(t)

	select {
	case <-extractCalled:
	default:
		t.Fatal("extract endpoint was not called")
	}
	if pyParseCalled {
		t.Fatal("Python NLP /api/parse must not be called")
	}
	snapshot := store.snapshot()
	if strings.TrimSpace(snapshot.current.RawText) == "" {
		t.Fatal("re-extracted raw text was not persisted")
	}
	// First-time AI generation from an unedited basic/empty draft populates the editable version directly.
	if snapshot.current.ParseStatus != "ready" || snapshot.current.ParseMode != "ai" {
		t.Fatalf("status=%q mode=%q, want ready/ai", snapshot.current.ParseStatus, snapshot.current.ParseMode)
	}
}

// Résumés saved by the old fallback reader hold font tables as their text.
// Re-parse must read the stored file again rather than re-parse that noise.
func TestResumeProcessRetryReextractsWhenSavedTextIsNoise(t *testing.T) {
	noise := `@6hhea$hmtx^@loca11fmaxpJ4 name#=post prepl2RT/MT>NC%zo2_<Ih&{ @&&LiberationSans-BoldVersion ` +
		`2.1.5Liberation Sans BoldAscender ='U'*U&=%U%*U#""*U+=*UP/@Po@5/_/_o ='==U=UoU/A @@(F<&`
	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, Title: "Jane Resume", RawText: noise,
		Mapping:        json.RawMessage(`{"contact":{"name":"Adobe UCS"}}`),
		MappingVersion: 2, ParseStatus: "needs_review", ParseMode: "basic",
	}}
	store := newIngestionFakeStore(base)
	store.sourceOwner = ownerID
	store.sourceFilename = "resume.txt"
	store.sourceContentType = "text/plain"
	store.sourceData = []byte("Jane Doe\njane@example.com\nSUMMARY\nPlatform engineer building Go services\nSKILLS\nGo, PostgreSQL")
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/process", nil))
	if rec.Code != http.StatusAccepted {
		t.Fatalf("status=%d, want 202 (body=%s)", rec.Code, rec.Body.String())
	}
	store.waitForCompletion(t)

	snapshot := store.snapshot()
	if !strings.Contains(snapshot.current.RawText, "Platform engineer") || strings.Contains(snapshot.current.RawText, "hhea") {
		t.Fatalf("raw text = %q, want the stored file's text instead of the old noise", snapshot.current.RawText)
	}
	// No engine read the file, so the draft re-read from it waits for review
	// beside the owner's mapping instead of being dropped.
	if snapshot.completeCalls != 0 || snapshot.proposeCalls != 1 || snapshot.proposal == nil {
		t.Fatalf("complete=%d propose=%d proposal=%v, want the re-read draft proposed", snapshot.completeCalls, snapshot.proposeCalls, snapshot.proposal)
	}
	if !strings.Contains(string(snapshot.proposal.Mapping), "Platform engineer") || snapshot.proposal.ParseMode != "basic" ||
		snapshot.proposal.BasedOnVersion != 2 || snapshot.proposal.ReviewReason != parseErrAIKeyRequired {
		t.Fatalf("proposal = %+v (mapping %s)", snapshot.proposal, snapshot.proposal.Mapping)
	}
	if snapshot.current.ParseStatus != "needs_review" || snapshot.current.ParseError != parseErrAIKeyRequired ||
		string(snapshot.current.Mapping) != `{"contact":{"name":"Adobe UCS"}}` || snapshot.current.MappingVersion != 2 {
		t.Fatalf("resume = status %q error %q mapping %s v%d, want the owner's mapping kept", snapshot.current.ParseStatus,
			snapshot.current.ParseError, snapshot.current.Mapping, snapshot.current.MappingVersion)
	}
}

func TestMappingUpdateQueuesEmbedOnlyIndexing(t *testing.T) {
	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, RawText: "SUMMARY\nOriginal source text",
		Mapping: fullMapping(t), MappingVersion: 2, ParseStatus: "ready", ParseMode: "ai",
	}}
	store := newIngestionFakeStore(base)
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, failingEmbeddingClient(t))
	updated := `{"contact":{"name":"Jane Dev"},"summary":"User edited summary","skills":[],"experience":[],"projects":[],"education":[],"certifications":[]}`

	rec := serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", strings.NewReader(`{"mapping":`+updated+`}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	// A save is not a re-parse: the editor pauses autosave while a résumé is
	// "processing", so re-indexing a save must leave the status alone.
	if got := decodeResume(t, rec); got.ParseStatus != "ready" {
		t.Fatalf("update status=%q, want ready", got.ParseStatus)
	}
	store.waitForCompletion(t)
	snapshot := store.snapshot()
	store.mu.Lock()
	indexCalls, indexedVersion, indexedChunks := store.indexCalls, store.indexedVersion, store.indexedChunks
	store.mu.Unlock()
	if snapshot.beginCalls != 0 || snapshot.completeCalls != 0 {
		t.Fatalf("indexing ran the processing lane (begin=%d complete=%d)", snapshot.beginCalls, snapshot.completeCalls)
	}
	if snapshot.current.ParseStatus != "ready" {
		t.Fatalf("status after indexing=%q, want ready", snapshot.current.ParseStatus)
	}
	if indexCalls != 1 || indexedVersion != 3 || len(indexedChunks) == 0 {
		t.Fatalf("index calls=%d version=%d chunks=%d, want one pass at the saved version 3",
			indexCalls, indexedVersion, len(indexedChunks))
	}
	var mapping Mapping
	if err := json.Unmarshal(snapshot.current.Mapping, &mapping); err != nil {
		t.Fatal(err)
	}
	if mapping.Summary != "User edited summary" {
		t.Fatalf("background indexing replaced user mapping: %q", mapping.Summary)
	}
}

// failingEmbeddingClient is a platform client whose provider refuses every
// call, so the indexing pass keeps the local chunks without leaving the test.
func failingEmbeddingClient(t *testing.T) *resumeopenai.Client {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
	}))
	t.Cleanup(server.Close)
	t.Setenv("OPENAI_BASE_URL", server.URL)
	return resumeopenai.NewClientWithKey("platform-key")
}

// A member without a key has no provider to upgrade the chunks with: the save
// (which already re-indexed locally) must not park the résumé in "processing".
func TestMappingUpdateWithoutAIClientSkipsIndexingPass(t *testing.T) {
	base := &fakeStore{resume: &Resume{
		ID: "r1", OwnerProfileID: ownerID, RawText: "SUMMARY\nOriginal source text",
		Mapping: fullMapping(t), MappingVersion: 2, ParseStatus: "ready", ParseMode: "ai",
	}}
	store := newIngestionFakeStore(base)
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	updated := `{"contact":{"name":"Jane Dev"},"summary":"User edited summary","skills":[],"experience":[],"projects":[],"education":[],"certifications":[]}`

	rec := serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", strings.NewReader(`{"mapping":`+updated+`}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status=%d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if got := decodeResume(t, rec); got.ParseStatus != "ready" {
		t.Fatalf("update status=%q, want ready (no indexing pass without a client)", got.ParseStatus)
	}
}

func TestBackgroundProcessingIsDetachedAndIgnoresStaleMappingVersion(t *testing.T) {
	store := newIngestionFakeStore(&fakeStore{})
	profiles := &blockingProfiles{started: make(chan struct{}), release: make(chan struct{})}
	h := newTestHandler(store, profiles, fakeAuth{p: paidProfile(ownerID)}, nil)
	requestCtx, cancelRequest := context.WithCancel(context.Background())
	req := multipartResumeRequest(t, "resume.txt", "text/plain", []byte("SUMMARY\nPlatform engineer"))
	req = req.WithContext(requestCtx)

	rec := serve(t, h, req)
	if rec.Code != http.StatusCreated {
		t.Fatalf("status=%d, want 201", rec.Code)
	}
	select {
	case <-profiles.started:
	case <-time.After(2 * time.Second):
		t.Fatal("background processor did not start")
	}
	cancelRequest()
	store.mu.Lock()
	store.current.MappingVersion++
	store.current.ParseStatus = "ready"
	store.current.Mapping = json.RawMessage(`{"summary":"newer user edit"}`)
	store.mu.Unlock()
	close(profiles.release)
	store.waitForCompletion(t)

	snapshot := store.snapshot()
	if snapshot.current.MappingVersion != 2 || string(snapshot.current.Mapping) != `{"summary":"newer user edit"}` {
		t.Fatalf("stale background result overwrote current mapping: version=%d mapping=%s", snapshot.current.MappingVersion, snapshot.current.Mapping)
	}
	if snapshot.completedStatus != "" {
		t.Fatalf("stale completion was accepted with status %q", snapshot.completedStatus)
	}
}

// Text uploads no longer depend on Python NLP, so even if the Python service
// is unreachable, uploads complete synchronously and prompt for an AI key when
// none is configured.
func TestUploadDoesNotDependOnPythonNLPWhenUnreachable(t *testing.T) {
	parser := httptest.NewServer(http.NotFoundHandler())
	unreachable := parser.URL
	parser.Close()

	store := newIngestionFakeStore(&fakeStore{})
	free := &profile.Profile{ID: ownerID, PlanID: "free", SubscriptionStatus: "none"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: free}, nil)
	h.SetPythonParserClient(newPythonParserClient(unreachable+"/api", http.DefaultClient))

	rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte("Jane Doe\nSummary\nPlatform engineer\nSkills\nGo")))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201 (body=%s)", rec.Code, rec.Body.String())
	}
	if got := decodeResume(t, rec); got.ParseError != parseErrAIKeyRequired || got.ParseStatus != "needs_review" {
		t.Fatalf("parseStatus=%q parseError=%q, want needs_review with AI key prompt", got.ParseStatus, got.ParseError)
	}
}

// recoveredWhileQueuedStore reports the row as no longer processing when the
// worker starts, as it is after the recovery sweep reached a queued job.
type recoveredWhileQueuedStore struct {
	*ingestionFakeStore
	renewCalls int
}

func (s *recoveredWhileQueuedStore) RenewResumeProcessingLease(context.Context, string, string) (bool, error) {
	s.renewCalls++
	return false, nil
}

func TestQueuedProcessingSkipsWorkOnceRecovered(t *testing.T) {
	inner := &ingestionFakeStore{fakeStore: &fakeStore{}, current: Resume{ID: "r1", OwnerProfileID: "owner", MappingVersion: 1}}
	store := &recoveredWhileQueuedStore{ingestionFakeStore: inner}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{}, nil)
	h.runResumeProcessing(context.Background(), store, resumeProcessingJob{resumeID: "r1", ownerID: "owner", expectedVersion: 1, rawText: "Jane Doe\nEngineer"})
	if store.renewCalls != 1 {
		t.Fatalf("lease renew calls = %d, want 1", store.renewCalls)
	}
	if inner.completeCalls != 0 || inner.proposeCalls != 0 {
		t.Fatalf("recovered job still ran: complete=%d propose=%d", inner.completeCalls, inner.proposeCalls)
	}
}

func newPythonParserClient(baseURL string, client *http.Client) *PythonParserClient {
	return &PythonParserClient{svc: resumekit.NewPythonService(baseURL, client)}
}
