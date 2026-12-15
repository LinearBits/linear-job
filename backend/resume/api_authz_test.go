package resume

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"unicode/utf8"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// These tests exercise the résumé REST handlers with in-memory fakes so they run
// in CI without a database or network. They lock in the M27 security hardening:
// public-résumé PII redaction, ownership gating on customize, mapping-shape
// validation on update, and title sanitization.

const (
	ownerID = "owner-1"
	otherID = "other-1"
)

// fakeStore is an in-memory Store that records whether the persist methods were
// called. Only the methods the handlers under test touch carry behavior; the
// rest satisfy the interface and are unused here.
type fakeStore struct {
	resume    *Resume // returned (as a copy) by GetResume/GetResumeForOwner
	getErr    error
	summaries []ResumeSummary

	updateCalls    int
	updatedTitle   string
	updatedTitleOK bool
	updatedMapping json.RawMessage

	variantCalls   int
	variantMapping json.RawMessage

	directory []ResumeDirectoryEntry
}

func (s *fakeStore) GetResume(_ context.Context, id string) (*Resume, error) {
	if s.getErr != nil {
		return nil, s.getErr
	}
	if s.resume == nil || s.resume.ID != id {
		return nil, nil
	}
	cp := *s.resume // hand back a copy so handler mutations don't leak across calls
	return &cp, nil
}

func (s *fakeStore) UpdateResume(_ context.Context, id, _ string, title *string, mapping json.RawMessage, _ *bool, expectedVersion *int) (*Resume, bool, error) {
	if expectedVersion != nil && s.resume != nil && *expectedVersion != s.resume.MappingVersion {
		return nil, false, ErrResumeVersionConflict
	}
	s.updateCalls++
	if title != nil {
		s.updatedTitle = *title
		s.updatedTitleOK = true
	}
	s.updatedMapping = mapping
	cp := Resume{ID: id}
	if s.resume != nil {
		cp = *s.resume
	}
	if title != nil {
		cp.Title = *title
	}
	if mapping != nil {
		cp.Mapping = mapping
	}
	return &cp, true, nil
}

func (s *fakeStore) CreateResumeVariant(_ context.Context, resumeID, variantOwnerID, label, focus, targetRole, mode string, mapping json.RawMessage, _ VariantJob) (*ResumeVariant, error) {
	s.variantCalls++
	s.variantMapping = mapping
	return &ResumeVariant{
		ID:             "v1",
		ResumeID:       resumeID,
		OwnerProfileID: variantOwnerID,
		Label:          label,
		Focus:          focus,
		TargetRole:     targetRole,
		Mode:           mode,
		Mapping:        mapping,
	}, nil
}

// Remaining Store methods are unused by the handlers under test.
func (s *fakeStore) ListResumes(context.Context, string) ([]ResumeSummary, error) {
	return s.summaries, nil
}
func (s *fakeStore) ListResumeDirectory(context.Context) ([]ResumeDirectoryEntry, error) {
	return append([]ResumeDirectoryEntry(nil), s.directory...), nil
}
func (s *fakeStore) CreateResume(context.Context, string, string, string, string, []byte, string, json.RawMessage, bool) (*Resume, error) {
	return nil, nil
}
func (s *fakeStore) GetResumeForOwner(_ context.Context, id, ownerID string) (*Resume, error) {
	resume, err := s.GetResume(context.Background(), id)
	if err != nil || resume == nil || resume.OwnerProfileID != ownerID {
		return nil, err
	}
	return resume, nil
}
func (s *fakeStore) DeleteResume(context.Context, string, string) (bool, error) { return false, nil }
func (s *fakeStore) ListResumeVariants(context.Context, string, string) ([]ResumeVariant, error) {
	return nil, nil
}
func (s *fakeStore) DeleteResumeVariant(context.Context, string, string, string) (bool, error) {
	return false, nil
}
func (s *fakeStore) GetResumeVariantExport(context.Context, string, string) (*ResumeVariantExport, error) {
	return nil, nil
}

// fakeProfiles never supplies a per-profile OpenAI key, so with a nil Handler.ai
// the AI path resolves to "not configured" and no network call can occur.
type fakeProfiles struct{}

func (fakeProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

// IsAIPlatformEligible treats the caller as staff, so handler tests that wire a
// platform client exercise it; the staff rule itself is tested in profile and
// ai_route_test.
func (fakeProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return true, nil
}

// fakeAuth returns a fixed profile as the caller of every request.
type fakeAuth struct {
	p *profile.Profile
}

func (a fakeAuth) ProfileFromRequest(context.Context, *http.Request) (*profile.Profile, int, string) {
	return a.p, 0, ""
}

func (a fakeAuth) SessionsEnabled() bool { return true }

func paidProfile(id string) *profile.Profile {
	return &profile.Profile{ID: id, PlanID: "pro", SubscriptionStatus: "active"}
}

func anonProfile(id string) *profile.Profile {
	return &profile.Profile{ID: id, IsAnonymous: true}
}

func fullMapping(t *testing.T) json.RawMessage {
	t.Helper()
	m := Mapping{
		Contact: Contact{
			Name:     "Jane Dev",
			Email:    "jane@example.com",
			Phone:    "+1-555-0100",
			Location: "New York, NY",
			Links:    []string{"https://github.com/jane"},
		},
		Summary:    "Senior backend engineer.",
		Skills:     []Skill{{Name: "Go", Tags: []string{"go"}, Weight: 1}},
		Experience: []Experience{{Company: "Acme", Role: "Engineer"}},
		Presentation: &ResumePresentation{
			AccentColor:       "#2563eb",
			TextColor:         "#111827",
			HeaderAlignment:   "center",
			SectionOrder:      []string{"summary", "experience", "skills"},
			SectionAlignments: map[string]string{"summary": "center", "skills": "left"},
		},
	}
	raw, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("marshal mapping: %v", err)
	}
	return raw
}

func newPublicResume(mapping json.RawMessage) *Resume {
	return &Resume{
		ID:             "r1",
		OwnerProfileID: ownerID,
		Title:          "Jane Resume",
		RawText:        "Jane Dev — 555-0100 — jane@example.com — raw extracted text",
		Mapping:        mapping,
		IsPublic:       true,
		FileSHA256:     "private-source-fingerprint",
		ParseDiagnostics: &ResumeParseDiagnostics{
			ParserID: "unified-v1", Engine: engineLanePython,
			Diagnostics: ParseDiagnostics{MissingFields: []string{"education"}},
			Extraction:  &ExtractionInfo{Source: "python", FormatID: "pdf", SizeBytes: 4096},
		},
	}
}

func serve(t *testing.T, h *Handler, req *http.Request) *httptest.ResponseRecorder {
	t.Helper()
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	return rec
}

func decodeResume(t *testing.T, rec *httptest.ResponseRecorder) Resume {
	t.Helper()
	var r Resume
	if err := json.Unmarshal(rec.Body.Bytes(), &r); err != nil {
		t.Fatalf("decode resume: %v (body=%s)", err, rec.Body.String())
	}
	return r
}

func TestRedactContactPreservesAdvancedPresentationMetadata(t *testing.T) {
	source := json.RawMessage(`{
		"contact":{"name":"Jane","email":"jane@example.com","phone":"555","location":"Remote","links":["jane.dev"]},
		"summary":"Platform engineer",
		"presentation":{
			"fontFamily":"serif",
			"fontScale":1.15,
			"lineHeight":"relaxed",
			"pageMargin":"wide",
			"sectionSpacing":"airy",
			"headingStyle":"accent",
			"hiddenSections":["projects"],
			"sectionTitles":{"experience":"Career"},
			"lockedTargets":["section:experience"],
			"futureLayout":{"columns":2,"grid":{"gap":12}}
		}
	}`)
	redacted := redactContactForPublic(source)

	var before, after map[string]any
	if err := json.Unmarshal(source, &before); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(redacted, &after); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(after["presentation"], before["presentation"]) {
		t.Fatalf("presentation metadata changed during redaction:\n before=%+v\n after=%+v", before["presentation"], after["presentation"])
	}
	contact := after["contact"].(map[string]any)
	if contact["email"] != "" || contact["phone"] != "" || contact["location"] != "" || contact["links"] != nil {
		t.Fatalf("contact PII was not redacted: %+v", contact)
	}
}

func TestRedactContactForPublic_FailsClosedOnMalformed(t *testing.T) {
	// Invalid JSON must not return the original bytes (which could contain PII).
	malformed := json.RawMessage(`{"contact":{"email":"leak@example.com"`)
	redacted := redactContactForPublic(malformed)
	if string(redacted) == string(malformed) {
		t.Fatal("malformed mapping must not be returned unchanged")
	}
	if strings.Contains(string(redacted), "leak@example.com") {
		t.Fatalf("PII leaked on fail-closed path: %s", redacted)
	}
	var after map[string]any
	if err := json.Unmarshal(redacted, &after); err != nil {
		t.Fatalf("fail-closed payload must be valid JSON: %v", err)
	}
	contact, _ := after["contact"].(map[string]any)
	if contact == nil {
		t.Fatal("expected contact object on fail-closed path")
	}
	if contact["email"] != "" || contact["phone"] != "" || contact["location"] != "" || contact["links"] != nil {
		t.Fatalf("contact not stripped: %+v", contact)
	}

	// Malformed contact object: keep body, replace contact.
	badContact := json.RawMessage(`{"contact":["not-an-object"],"summary":"keep me","email":"top@example.com"}`)
	redacted = redactContactForPublic(badContact)
	if strings.Contains(string(redacted), "not-an-object") {
		t.Fatalf("bad contact leaked: %s", redacted)
	}
	if err := json.Unmarshal(redacted, &after); err != nil {
		t.Fatal(err)
	}
	if after["summary"] != "keep me" {
		t.Fatalf("summary should be preserved when only contact is bad: %+v", after)
	}
}

// H3: a non-owner (signed-in or anonymous) fetching a PUBLIC résumé gets the body
// but with Contact PII (email/phone/location/links) blanked and RawText emptied.
func TestPublicResumeRedactsPIIForNonOwner(t *testing.T) {
	mapping := fullMapping(t)

	for _, tc := range []struct {
		name string
		p    *profile.Profile
	}{
		{"signed-in non-owner", paidProfile(otherID)},
		{"anonymous session", anonProfile("anon-1")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &fakeStore{resume: newPublicResume(mapping)}
			h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: tc.p}, nil)

			rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/r1", nil))
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
			}

			got := decodeResume(t, rec)
			if got.RawText != "" {
				t.Errorf("RawText = %q, want blanked", got.RawText)
			}
			if got.FileSHA256 != "" {
				t.Errorf("FileSHA256 = %q, want owner-only", got.FileSHA256)
			}
			if got.ParseDiagnostics != nil {
				t.Errorf("ParseDiagnostics leaked to non-owner: %+v", got.ParseDiagnostics)
			}
			var m Mapping
			if err := json.Unmarshal(got.Mapping, &m); err != nil {
				t.Fatalf("decode mapping: %v", err)
			}
			if m.Contact.Email != "" || m.Contact.Phone != "" || m.Contact.Location != "" || m.Contact.Links != nil {
				t.Errorf("Contact PII not redacted: %+v", m.Contact)
			}
			if m.Contact.Name != "Jane Dev" {
				t.Errorf("Contact.Name = %q, want kept", m.Contact.Name)
			}
			// Public showcase body must survive redaction.
			if m.Summary == "" || len(m.Skills) == 0 || len(m.Experience) == 0 {
				t.Errorf("body stripped: summary=%q skills=%d experience=%d", m.Summary, len(m.Skills), len(m.Experience))
			}
			if m.Presentation == nil ||
				m.Presentation.AccentColor != "#2563eb" ||
				m.Presentation.TextColor != "#111827" ||
				m.Presentation.HeaderAlignment != "center" ||
				len(m.Presentation.SectionOrder) != 3 ||
				m.Presentation.SectionAlignments["summary"] != "center" ||
				m.Presentation.SectionAlignments["skills"] != "left" {
				t.Errorf("presentation metadata stripped: %+v", m)
			}
		})
	}
}

// The OWNER fetching the same public résumé receives full Contact + RawText.
func TestOwnerReceivesFullContactAndRawText(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/r1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
	got := decodeResume(t, rec)
	if got.RawText == "" {
		t.Errorf("owner RawText was blanked")
	}
	if got.FileSHA256 != "private-source-fingerprint" {
		t.Errorf("owner FileSHA256 = %q, want retained", got.FileSHA256)
	}
	if got.ParseDiagnostics == nil || got.ParseDiagnostics.ParserID != "unified-v1" {
		t.Errorf("owner ParseDiagnostics = %+v, want retained", got.ParseDiagnostics)
	}
	var m Mapping
	if err := json.Unmarshal(got.Mapping, &m); err != nil {
		t.Fatalf("decode mapping: %v", err)
	}
	if m.Contact.Email == "" || m.Contact.Phone == "" || m.Contact.Location == "" || len(m.Contact.Links) == 0 {
		t.Errorf("owner Contact was redacted: %+v", m.Contact)
	}
}

// A non-owner fetching a PRIVATE résumé is denied (404, not leaked).
func TestNonOwnerPrivateResumeNotFound(t *testing.T) {
	priv := newPublicResume(fullMapping(t))
	priv.IsPublic = false
	store := &fakeStore{resume: priv}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)

	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/r1", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want 404", rec.Code)
	}
}

// L23: a signed-in non-owner running mode:"ai" against another user's public
// résumé is rejected 403, no variant is persisted, and no billable AI call is
// possible (Handler.ai is nil / no per-profile key).
func TestCustomizeAIRejectedForNonOwner(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)

	body := strings.NewReader(`{"focus":"go","mode":"ai"}`)
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", body))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.variantCalls != 0 {
		t.Errorf("CreateResumeVariant called %d times, want 0", store.variantCalls)
	}
}

// L29: a signed-in non-owner using save:true against a non-owned résumé is
// rejected 403 and no variant is persisted.
func TestCustomizeSaveRejectedForNonOwner(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)

	body := strings.NewReader(`{"focus":"go","mode":"rules","save":true}`)
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", body))
	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.variantCalls != 0 {
		t.Errorf("CreateResumeVariant called %d times, want 0", store.variantCalls)
	}
}

// The OWNER is allowed: a rule-based save persists a variant, and an AI request
// clears the ownership gate (reaching the not-configured 503, not a 403).
func TestCustomizeAllowedForOwner(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	saveBody := strings.NewReader(`{"focus":"go","mode":"rules","save":true}`)
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", saveBody))
	if rec.Code != http.StatusOK {
		t.Fatalf("owner rules-save status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.variantCalls != 1 {
		t.Errorf("CreateResumeVariant called %d times, want 1", store.variantCalls)
	}

	aiBody := strings.NewReader(`{"focus":"go","mode":"ai"}`)
	aiRec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", aiBody))
	if aiRec.Code == http.StatusForbidden {
		t.Fatalf("owner AI customize was forbidden; ownership gate should pass")
	}
	if aiRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("owner AI status = %d, want 503 not-configured (body=%s)", aiRec.Code, aiRec.Body.String())
	}
}

func TestCustomizeSaveMappingOverridePersistsExactDraft(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	override := `{"contact":{"name":"Jane Edited"},"summary":"Directly edited draft","skills":[{"name":"Exact order","category":"","tags":[],"weight":0}],"experience":[],"projects":[],"education":[],"certifications":[],"presentation":{"accentColor":"#7c3aed","textColor":"","headerAlignment":"right","sectionOrder":["skills","summary"],"sectionAlignments":{"skills":"right","summary":"left"},"fontFamily":"serif","fontScale":1.2,"lineHeight":"relaxed","pageMargin":"wide","sectionSpacing":"airy","headingStyle":"accent","hiddenSections":["projects"],"sectionTitles":{"experience":"Career"},"lockedTargets":["section:experience"],"futureLayout":{"columns":2}}}`
	body := strings.NewReader(`{"focus":"go","mode":"ai","save":true,"label":"Edited draft","mapping":` + override + `}`)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", body))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.variantCalls != 1 {
		t.Fatalf("CreateResumeVariant called %d times, want 1", store.variantCalls)
	}
	if string(store.variantMapping) != override {
		t.Fatalf("saved mapping changed:\n got: %s\nwant: %s", store.variantMapping, override)
	}
}

func TestCustomizeMappingOverrideBypassesAIFeatureGate(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	starter := &profile.Profile{ID: ownerID, PlanID: "starter", SubscriptionStatus: "active"}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: starter}, nil)
	body := strings.NewReader(`{"focus":"go","mode":"ai","save":true,"mapping":{"contact":{"name":"Jane Edited"},"summary":"Manual edit"}}`)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", body))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.variantCalls != 1 {
		t.Fatalf("CreateResumeVariant called %d times, want 1", store.variantCalls)
	}
}

func TestCustomizeSaveMappingOverrideAllowsPresentationReset(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	body := strings.NewReader(`{"focus":"go","mode":"rules","save":true,"mapping":{"contact":{"name":"Jane Edited"},"summary":"Directly edited draft","presentation":{"accentColor":"#000000"}}}`)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", body))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	var saved Mapping
	if err := json.Unmarshal(store.variantMapping, &saved); err != nil {
		t.Fatalf("decode saved mapping: %v", err)
	}
	if saved.Summary != "Directly edited draft" || saved.Presentation == nil || saved.Presentation.AccentColor != "#000000" {
		t.Fatalf("saved mapping did not preserve the exact override: %+v", saved)
	}
	if saved.TemplateID != "" ||
		saved.Presentation.TextColor != "" ||
		saved.Presentation.HeaderAlignment != "" ||
		len(saved.Presentation.SectionOrder) != 0 ||
		len(saved.Presentation.SectionAlignments) != 0 ||
		len(saved.Presentation.HiddenSections) != 0 ||
		len(saved.Presentation.SectionTitles) != 0 {
		t.Fatalf("reset presentation metadata was merged back into exact override: %+v", saved)
	}
}

func TestCustomizeMappingOverrideValidation(t *testing.T) {
	for _, tc := range []struct {
		name string
		body string
	}{
		{
			name: "requires save",
			body: `{"focus":"go","mode":"rules","mapping":{"summary":"edited"}}`,
		},
		{
			name: "rejects array",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":[1,2,3]}`,
		},
		{
			name: "rejects null",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":null}`,
		},
		{
			name: "rejects out of range font scale",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":{"summary":"edited","presentation":{"fontScale":1.21}}}`,
		},
		{
			name: "rejects unknown presentation enum",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":{"summary":"edited","presentation":{"fontFamily":"comic"}}}`,
		},
		{
			name: "rejects invalid accent color",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":{"summary":"edited","presentation":{"accentColor":"blue"}}}`,
		},
		{
			name: "rejects invalid text color",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":{"summary":"edited","presentation":{"textColor":"#12345G"}}}`,
		},
		{
			name: "rejects invalid header alignment",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":{"summary":"edited","presentation":{"headerAlignment":"justify"}}}`,
		},
		{
			name: "rejects invalid section alignment",
			body: `{"focus":"go","mode":"rules","save":true,"mapping":{"summary":"edited","presentation":{"sectionAlignments":{"summary":"justify"}}}}`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &fakeStore{resume: newPublicResume(fullMapping(t))}
			h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
			rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/customize", strings.NewReader(tc.body)))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400 (body=%s)", rec.Code, rec.Body.String())
			}
			if store.variantCalls != 0 {
				t.Fatalf("CreateResumeVariant called %d times, want 0", store.variantCalls)
			}
		})
	}
}

// L17: a PUT whose mapping is not a Mapping-shaped object is rejected 400 and
// never persisted.
func TestUpdateMappingValidationGate(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	bad := strings.NewReader(`{"mapping":[1,2,3]}`)
	rec := serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", bad))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("invalid-mapping status = %d, want 400 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.updateCalls != 0 {
		t.Errorf("UpdateResume called %d times on invalid mapping, want 0", store.updateCalls)
	}

	good := strings.NewReader(`{"mapping":{"contact":{"name":"X"},"summary":"s","skills":[],"experience":[],"projects":[],"education":[],"certifications":[]}}`)
	rec2 := serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", good))
	if rec2.Code != http.StatusOK {
		t.Fatalf("valid-mapping status = %d, want 200 (body=%s)", rec2.Code, rec2.Body.String())
	}
	if store.updateCalls != 1 {
		t.Errorf("UpdateResume called %d times on valid mapping, want 1", store.updateCalls)
	}
}

// A save from an editor holding an older mappingVersion is refused with 409
// and never written; the current version saves.
func TestUpdateRefusesAStaleVersion(t *testing.T) {
	res := newPublicResume(fullMapping(t))
	res.MappingVersion = 4
	store := &fakeStore{resume: res}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	body := `{"expectedVersion":%d,"mapping":{"contact":{"name":"X"},"summary":"s","skills":[],"experience":[],"projects":[],"education":[],"certifications":[]}}`
	rec := serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", strings.NewReader(fmt.Sprintf(body, 3))))
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "resume_version_conflict") || store.updateCalls != 0 {
		t.Fatalf("stale save = %d %s, %d writes", rec.Code, rec.Body.String(), store.updateCalls)
	}
	rec = serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", strings.NewReader(fmt.Sprintf(body, 4))))
	if rec.Code != http.StatusOK || store.updateCalls != 1 {
		t.Fatalf("current save = %d %s, %d writes", rec.Code, rec.Body.String(), store.updateCalls)
	}
}

// L9: an over-length multibyte title is truncated on a rune boundary and stored
// as valid UTF-8.
func TestUpdateTitleSanitizationGate(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	long := strings.Repeat("😀", 500) // 500 runes, 2000 bytes; cap is maxResumeTitle
	payload, err := json.Marshal(map[string]string{"title": long})
	if err != nil {
		t.Fatalf("marshal payload: %v", err)
	}
	rec := serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", strings.NewReader(string(payload))))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	if store.updateCalls != 1 || !store.updatedTitleOK {
		t.Fatalf("UpdateResume not called with a title (calls=%d, titleSet=%v)", store.updateCalls, store.updatedTitleOK)
	}
	if !utf8.ValidString(store.updatedTitle) {
		t.Errorf("stored title is not valid UTF-8: %q", store.updatedTitle)
	}
	if got := utf8.RuneCountInString(store.updatedTitle); got != maxResumeTitle {
		t.Errorf("stored title rune count = %d, want %d", got, maxResumeTitle)
	}
	if store.updatedTitle != strings.Repeat("😀", maxResumeTitle) {
		t.Errorf("title truncated off a rune boundary: %q", store.updatedTitle)
	}
}

// A NUL or half an emoji pasted into the editor reaches the save as an escape
// jsonb refuses; the stored mapping and title must be free of both.
func TestUpdateStoresPostgresSafeMappingAndTitle(t *testing.T) {
	store := &fakeStore{resume: newPublicResume(fullMapping(t))}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)

	body := `{"title":"Res\u0000ume","mapping":{"contact":{"name":"A\u0000da"},"summary":"half \ud83d emoji","skills":[],"experience":[],"projects":[],"education":[],"certifications":[]}}`
	rec := serve(t, h, httptest.NewRequest(http.MethodPut, "/api/resumes/r1", strings.NewReader(body)))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body=%s)", rec.Code, rec.Body.String())
	}
	stored := string(store.updatedMapping)
	if strings.Contains(stored, `\u0000`) || strings.Contains(stored, `\ud83d`) || strings.ContainsRune(stored, 0) {
		t.Fatalf("stored mapping keeps a Postgres-hostile escape: %s", stored)
	}
	if !strings.Contains(stored, `"Ada"`) {
		t.Fatalf("stored mapping lost the contact name: %s", stored)
	}
	if store.updatedTitle != "Resume" {
		t.Fatalf("stored title = %q, want the NUL dropped", store.updatedTitle)
	}
}

// The public directory marks the viewer's own entries and never lists the
// account ids behind the others.
func TestResumeDirectorySaysWhichEntriesAreMineWithoutOwnerIDs(t *testing.T) {
	store := &fakeStore{directory: []ResumeDirectoryEntry{
		{ID: "r1", OwnerProfileID: ownerID, OwnerDisplayName: "Me"},
		{ID: "r2", OwnerProfileID: otherID, OwnerDisplayName: "Someone"},
	}}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	rec := serve(t, h, httptest.NewRequest(http.MethodGet, "/api/resumes/directory", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d body=%s", rec.Code, rec.Body.String())
	}
	if strings.Contains(rec.Body.String(), otherID) || strings.Contains(rec.Body.String(), "ownerProfileId") {
		t.Fatalf("directory leaks owner ids: %s", rec.Body.String())
	}
	var got []struct {
		ID     string `json:"id"`
		IsMine bool   `json:"isMine"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || !got[0].IsMine || got[1].IsMine {
		t.Fatalf("directory = %+v, want only r1 marked mine", got)
	}
}
