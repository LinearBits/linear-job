package jobs

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// --- by-url résumé selection keeps the response version current ---

type resumeSelectionStore struct {
	extensionTestStore
	updates int
}

func (s *resumeSelectionStore) GetApplication(context.Context, string, string) (*Application, error) {
	app := *s.application
	return &app, nil
}

func (s *resumeSelectionStore) UpdateApplication(_ context.Context, _, _ string, upd ApplicationUpdate) (*Application, error) {
	s.updates++
	app := *s.application
	if upd.SetResume {
		app.ResumeID = upd.ResumeID
	}
	if upd.SetResumeVariant {
		app.ResumeVariantID = upd.ResumeVariantID
	}
	app.UpdatedAt = app.UpdatedAt.Add(time.Second)
	s.application = &app
	return &app, nil
}

type anyOwnedResumes struct{ ResumeSource }

func (anyOwnedResumes) ResumeFileForOwner(context.Context, string, string) (string, string, []byte, bool, error) {
	return "resume.pdf", "application/pdf", []byte("test resume"), true, nil
}

func (anyOwnedResumes) ResumeMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return json.RawMessage(`{}`), true, nil
}

func (anyOwnedResumes) ResumeVariantOwnedBy(context.Context, string, string) (bool, error) {
	return true, nil
}

func TestByURLResumeSelectionReportsTheRowsVersion(t *testing.T) {
	t.Parallel()
	const (
		resumeA  = "aaaaaaaa-0000-4000-8000-00000000000a"
		resumeB  = "bbbbbbbb-0000-4000-8000-00000000000b"
		variantA = "cccccccc-0000-4000-8000-00000000000c"
	)
	seen := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name, body  string
		wantUpdates int
	}{
		{"same résumé", `"resumeId":"` + resumeA + `"`, 0},
		{"same résumé and variant", `"resumeId":"` + resumeA + `","resumeVariantId":"` + variantA + `"`, 0},
		{"other résumé", `"resumeId":"` + resumeB + `"`, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			resume, variant := resumeA, variantA
			store := &resumeSelectionStore{extensionTestStore: extensionTestStore{application: &Application{
				ID: "33333333-3333-3333-3333-333333333333", Status: "saved", ResumeID: &resume, ResumeVariantID: &variant, UpdatedAt: seen,
			}}}
			h := newTestHandler(store, fakeAuth{p: proProfile()}, anyOwnedResumes{}, nil, nil, nil)
			mux := http.NewServeMux()
			h.Register(mux)
			res := serve(mux, httptest.NewRequest(http.MethodPut, "/api/jobs/applications/by-url",
				strings.NewReader(`{"url":"https://boards.example.com/acme/jobs/7",`+tc.body+`}`)))
			if res.Code != http.StatusOK {
				t.Fatalf("status = %d: %s", res.Code, res.Body.String())
			}
			body := decodeJSONAs[struct {
				Application Application `json:"application"`
			}](t, res)
			if store.updates != tc.wantUpdates {
				t.Fatalf("résumé writes = %d, want %d", store.updates, tc.wantUpdates)
			}
			if !body.Application.UpdatedAt.Equal(store.application.UpdatedAt) {
				t.Fatalf("response updatedAt %s, row %s", body.Application.UpdatedAt, store.application.UpdatedAt)
			}
		})
	}
}

// --- B18: background and multi-step writes touch only their own fields ---

func TestFillBlankJSONFieldsKeepsSavedValues(t *testing.T) {
	t.Parallel()
	gpa, scale := 3.9, 4.0
	dst := ApplicantProfile{FullName: "Typed by the member"}
	src := ApplicantProfile{FullName: "From the résumé", Phone: "555", GPA: &gpa, GPAScale: &scale, City: " "}
	filled := fillBlankJSONFields(&dst, src, [][]string{{"fullName"}, {"phone"}, {"city"}, {"gpa", "gpaScale"}})
	if !slices.Equal(filled, []string{"phone", "gpa"}) {
		t.Fatalf("filled = %v", filled)
	}
	if dst.FullName != "Typed by the member" || dst.Phone != "555" || dst.GPAScale == nil || *dst.GPAScale != 4 {
		t.Fatalf("dst = %+v", dst)
	}
	prefs := ApplyPreferences{Titles: []string{"Kept"}}
	if got := fillBlankJSONFields(&prefs, ApplyPreferences{Titles: []string{"New"}, RemotePref: "remote"}, [][]string{{"titles"}, {"remotePref"}}); !slices.Equal(got, []string{"remotePref"}) || prefs.Titles[0] != "Kept" {
		t.Fatalf("prefs filled %v: %+v", got, prefs)
	}
}

// racingEnrichmentStore lets the member save while enrichment runs: the save
// lands right after enrichment first reads the profile.
type racingEnrichmentStore struct {
	enrichmentFakeStore
	reads, fullWrites int
	race              func(*racingEnrichmentStore)
}

func (s *racingEnrichmentStore) GetApplicantProfile(ctx context.Context, id string) (*ApplicantProfile, error) {
	out, err := s.enrichmentFakeStore.GetApplicantProfile(ctx, id)
	if s.reads++; s.reads == 1 && s.race != nil {
		s.race(s)
	}
	return out, err
}

func (s *racingEnrichmentStore) UpsertApplicantProfile(ctx context.Context, id string, in ApplicantProfile) (ApplicantProfile, error) {
	s.fullWrites++
	return s.enrichmentFakeStore.UpsertApplicantProfile(ctx, id, in)
}

func (s *racingEnrichmentStore) UpsertApplyPreferences(ctx context.Context, id string, in ApplyPreferences) (ApplyPreferences, error) {
	s.fullWrites++
	return s.enrichmentFakeStore.UpsertApplyPreferences(ctx, id, in)
}

func (s *racingEnrichmentStore) FillApplicantProfile(_ context.Context, _ string, in ApplicantProfile, groups [][]string) ([]string, error) {
	return fillBlankJSONFields(s.profile, in, groups), nil
}

func (s *racingEnrichmentStore) FillApplyPreferences(_ context.Context, _ string, in ApplyPreferences, groups [][]string) ([]string, error) {
	return fillBlankJSONFields(&s.prefs, in, groups), nil
}

func (s *racingEnrichmentStore) MergeApplicantProfileExtra(_ context.Context, _ string, values map[string]json.RawMessage) error {
	extra := map[string]json.RawMessage{}
	_ = json.Unmarshal(s.profile.Extra, &extra)
	for k, v := range values {
		extra[k] = v
	}
	s.profile.Extra, _ = json.Marshal(extra)
	return nil
}

func TestResumeEnrichmentKeepsWritesMadeWhileItRuns(t *testing.T) {
	t.Parallel()
	store := &racingEnrichmentStore{enrichmentFakeStore: enrichmentFakeStore{profile: &ApplicantProfile{}}}
	store.race = func(s *racingEnrichmentStore) {
		s.profile.FullName = "Typed meanwhile"
		s.profile.Extra = json.RawMessage(`{"activeResumeId":"picked-meanwhile"}`)
		s.prefs.Titles = []string{"Saved meanwhile"}
	}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	saved, res, err := h.EnrichFromResumeMapping(context.Background(), proProfile().ID, "resume-1", sampleEnrichmentMapping, ResumeEnrichmentOptions{IncludePreferences: true})
	if err != nil {
		t.Fatal(err)
	}
	if store.fullWrites != 0 {
		t.Fatalf("enrichment rewrote whole rows %d times", store.fullWrites)
	}
	if saved.FullName != "Typed meanwhile" || slices.Contains(res.ProfileFieldsFilled, "fullName") || saved.Email != "ada@example.com" {
		t.Fatalf("profile = %+v filled %v", saved, res.ProfileFieldsFilled)
	}
	var extra map[string]json.RawMessage
	_ = json.Unmarshal(saved.Extra, &extra)
	if string(extra["activeResumeId"]) != `"picked-meanwhile"` || extra[resumeEnrichmentExtraKey] == nil {
		t.Fatalf("extra = %s", saved.Extra)
	}
	if !slices.Equal(store.prefs.Titles, []string{"Saved meanwhile"}) || slices.Contains(res.PreferencesFilled, "titles") || !slices.Contains(res.PreferencesFilled, "locations") {
		t.Fatalf("prefs = %+v filled %v", store.prefs, res.PreferencesFilled)
	}
}

// preferencePatchRecorder fails any full preferences write and records the
// fields each targeted write names.
type preferencePatchRecorder struct {
	t       *testing.T
	patched [][]string
}

func (r *preferencePatchRecorder) PatchApplicantProfile(_ context.Context, _ string, in ApplicantProfile, _ []string) (ApplicantProfile, error) {
	return in, nil
}

func (r *preferencePatchRecorder) SetApplicantProfileExtra(context.Context, string, map[string]string, []string) error {
	return nil
}

func (r *preferencePatchRecorder) record(fields []string) {
	r.patched = append(r.patched, slices.Clone(fields))
}

type offerPatchStore struct {
	*batchWithdrawStore
	rec *preferencePatchRecorder
}

func (s *offerPatchStore) GetApplyPreferences(context.Context, string) (ApplyPreferences, error) {
	return ApplyPreferences{AutopilotEnabled: true, Titles: []string{"Stale read"}}, nil
}

func (s *offerPatchStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	s.rec.t.Error("accept-offer rewrote the whole preferences row")
	return in, nil
}

func (s *offerPatchStore) PatchApplyPreferences(_ context.Context, _ string, in ApplyPreferences, fields []string) (ApplyPreferences, error) {
	s.rec.record(fields)
	if in.AutopilotEnabled {
		s.rec.t.Error("accept-offer left autopilot on")
	}
	return in, nil
}

func (s *offerPatchStore) PatchApplicantProfile(ctx context.Context, id string, in ApplicantProfile, fields []string) (ApplicantProfile, error) {
	return s.rec.PatchApplicantProfile(ctx, id, in, fields)
}

func (s *offerPatchStore) SetApplicantProfileExtra(ctx context.Context, id string, set map[string]string, remove []string) error {
	return s.rec.SetApplicantProfileExtra(ctx, id, set, remove)
}

func TestAcceptOfferPausesAutopilotWithATargetedWrite(t *testing.T) {
	t.Parallel()
	const appID = "99999999-9999-4999-8999-999999999991"
	store := &offerPatchStore{
		batchWithdrawStore: &batchWithdrawStore{fakeFeatureStore: &fakeFeatureStore{appByID: &Application{ID: appID, Status: "offer"}}},
		rec:                &preferencePatchRecorder{t: t},
	}
	rec := doJSONReq(t, muxFor(store, proProfile()), http.MethodPost, "/api/jobs/applications/"+appID+"/accept-offer", `{"pauseAIApply":true}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("accept-offer = %d: %s", rec.Code, rec.Body.String())
	}
	if len(store.rec.patched) != 1 || !slices.Equal(store.rec.patched[0], []string{"autopilotEnabled"}) {
		t.Fatalf("patches = %v", store.rec.patched)
	}
}

// Companion versions without the resumeChosen marker send the default résumé
// with every capture.
func TestExtensionCaptureKeepsTheLinkedResumeUnlessChosen(t *testing.T) {
	t.Parallel()
	const (
		token    = "ljx_resume_choice" //nolint:gosec // G101: a made-up test token
		resumeA  = "aaaaaaaa-0000-4000-8000-00000000000a"
		resumeB  = "bbbbbbbb-0000-4000-8000-00000000000b"
		variantB = "cccccccc-0000-4000-8000-00000000000c"
	)
	for _, tc := range []struct {
		name, linked, variant, body string
		wantResume, wantVariant     string
	}{
		{"default over a tailored version", resumeB, variantB, `"resumeId":"` + resumeA + `"`, resumeB, variantB},
		{"default version over a base résumé", resumeA, "", `"resumeId":"` + resumeB + `","resumeVariantId":"` + variantB + `"`, resumeA, ""},
		{"default on an empty one", "", "", `"resumeId":"` + resumeA + `"`, resumeA, ""},
		{"chosen", resumeB, "", `"resumeId":"` + resumeA + `","resumeChosen":true`, resumeA, ""},
		{"chosen base over its tailored version", resumeB, variantB, `"resumeId":"` + resumeB + `","resumeChosen":true`, resumeB, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "applied"}
			if tc.linked != "" {
				app.ResumeID = &tc.linked
			}
			if tc.variant != "" {
				app.ResumeVariantID = &tc.variant
			}
			store := &resumeSelectionStore{extensionTestStore: extensionTestStore{authTokenHash: extensionTokenHash(token), application: app}}
			h := newTestHandler(store, fakeAuth{p: proProfile()}, anyOwnedResumes{}, nil, nil, nil)
			mux := http.NewServeMux()
			h.Register(mux)
			req := httptest.NewRequest(http.MethodPut, "/api/extension/v1/applications/by-url",
				strings.NewReader(`{"url":"https://boards.example.com/acme/jobs/7",`+tc.body+`}`))
			req.Header.Set("Authorization", "Bearer "+token)
			if res := serve(mux, req); res.Code != http.StatusOK {
				t.Fatalf("status = %d: %s", res.Code, res.Body.String())
			}
			if resume, variant := derefOr(store.application.ResumeID, ""), derefOr(store.application.ResumeVariantID, ""); resume != tc.wantResume || variant != tc.wantVariant {
				t.Fatalf("résumé = %q version %q, want %q and %q", resume, variant, tc.wantResume, tc.wantVariant)
			}
		})
	}
}

func TestImportAndQueueKeepsTheLinkedResumeUnlessChosen(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	const (
		token   = "ljx_resume_import" //nolint:gosec // G101: a made-up test token
		appID   = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1"
		jobURL  = "https://jobs.lever.co/acme/abc"
		resumeA = "aaaaaaaa-0000-4000-8000-00000000000a"
		resumeB = "bbbbbbbb-0000-4000-8000-00000000000b"
	)
	for _, tc := range []struct{ name, marker, want string }{
		{"default", "", resumeB},
		{"chosen", `,"resumeChosen":true`, resumeA},
	} {
		t.Run(tc.name, func(t *testing.T) {
			p := proProfile()
			store := &importQueueStore{e2ePipelineStore: newE2EPipelineStore(p.ID, token)}
			linked := resumeB
			store.apps[appID] = &Application{ID: appID, Status: "saved", ResumeID: &linked, Job: &JobSummary{ApplyURL: jobURL}}
			store.captures[jobURL] = &ExtensionCaptureRecord{ApplicationID: appID, CanonicalURL: jobURL, ATSProvider: "lever", MatchedBy: "url"}
			h := newTestHandler(store, fakeAuth{p: p}, anyOwnedResumes{}, personalAIStore{p: p}, nil, nil)
			mux := http.NewServeMux()
			h.Register(mux)
			req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/import-and-queue",
				strings.NewReader(`{"url":"`+jobURL+`","ats":"lever","title":"Engineer","company":"Acme","resumeId":"`+resumeA+`"`+tc.marker+`}`))
			req.Header.Set("Authorization", "Bearer "+token)
			if res := serve(mux, req); res.Code != http.StatusOK {
				t.Fatalf("status = %d: %s", res.Code, res.Body.String())
			}
			if got := derefOr(store.apps[appID].ResumeID, ""); got != tc.want {
				t.Fatalf("résumé = %q, want %q", got, tc.want)
			}
		})
	}
}
