package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"maps"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/notify"
)

// settingsConsentStore records the consent and the targeted preference write.
type settingsConsentStore struct {
	*commercialTestStore
	consents    []string
	patched     [][]string
	prefUpserts int
}

func (s *settingsConsentStore) RecordAIApplyConsent(_ context.Context, _, version, actor string) (*AIApplyConsent, error) {
	s.consents = append(s.consents, version+"/"+actor)
	s.aiSettings.Consent = &AIApplyConsent{At: time.Now().UTC(), Version: version, Actor: actor}
	return s.aiSettings.Consent, nil
}
func (s *settingsConsentStore) PatchApplicantProfile(_ context.Context, _ string, in ApplicantProfile, _ []string) (ApplicantProfile, error) {
	return in, nil
}
func (s *settingsConsentStore) PatchApplyPreferences(_ context.Context, _ string, in ApplyPreferences, fields []string) (ApplyPreferences, error) {
	s.patched = append(s.patched, fields)
	return in, nil
}
func (s *settingsConsentStore) SetApplicantProfileExtra(context.Context, string, map[string]string, []string) error {
	return nil
}
func (s *settingsConsentStore) UpsertApplyPreferences(_ context.Context, _ string, in ApplyPreferences) (ApplyPreferences, error) {
	s.prefUpserts++
	return in, nil
}

func putAIApplySettings(t *testing.T, store Store, body string) (int, AIApplySettings) {
	t.Helper()
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/ai-apply/settings", strings.NewReader(body)))
	var out struct {
		Settings AIApplySettings `json:"settings"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out.Settings
}

func TestTurningAIApplyOnRecordsConsentOnce(t *testing.T) {
	store := &settingsConsentStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{},
		aiSettings: AIApplySettings{Mode: "manual", ReviewBeforeSubmit: true}}}
	code, saved := putAIApplySettings(t, store, `{"enabled":true}`)
	if code != http.StatusOK || saved.Consent == nil || saved.Consent.Version != aiApplyTermsVersion || saved.Consent.Actor != aiApplyConsentSelf {
		t.Fatalf("turn on = %d %+v, want consent recorded", code, saved.Consent)
	}
	if code, _ := putAIApplySettings(t, store, `{"enabled":true,"autoTailor":true}`); code != http.StatusOK || len(store.consents) != 1 {
		t.Fatalf("save while on = %d consents=%v, want the one record", code, store.consents)
	}
	store.aiSettings.Consent.Version = "ai-apply-terms-2026-01"
	if code, _ := putAIApplySettings(t, store, `{"autoTailor":false}`); code != http.StatusOK || len(store.consents) != 2 {
		t.Fatalf("save under older terms = %d consents=%v, want the current terms recorded", code, store.consents)
	}
	store.aiSettings.Enabled, store.aiSettings.Consent = false, nil
	if code, _ := putAIApplySettings(t, store, `{"autoTailor":true}`); code != http.StatusOK || len(store.consents) != 2 {
		t.Fatalf("save while off = %d consents=%v, want none", code, store.consents)
	}
}

// AI Apply is on by default, so a default account's first apply action
// (queue, review-deck approve, retry) is where its member's consent is
// recorded.
func TestApplyActionsRecordConsentWhenAIApplyIsOnByDefault(t *testing.T) {
	ctx := context.Background()
	store := &settingsConsentStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{},
		aiSettings: defaultAIApplySettings()}}
	for range 2 {
		if err := ensureAIApplyEnabled(ctx, store, "profile-1"); err != nil {
			t.Fatal(err)
		}
	}
	if len(store.consents) != 1 || store.consents[0] != aiApplyTermsVersion+"/"+aiApplyConsentSelf {
		t.Fatalf("consents = %v, want one record by the member", store.consents)
	}
	store.aiSettings.Consent.Version = "ai-apply-terms-2026-01"
	if err := ensureAIApplyEnabled(ctx, store, "profile-1"); err != nil || len(store.consents) != 2 {
		t.Fatalf("under older terms: err=%v consents=%v", err, store.consents)
	}
	store.aiSettings = AIApplySettings{Mode: "manual", ReviewBeforeSubmit: true}
	if err := ensureAIApplyEnabled(ctx, store, "profile-1"); err != nil || len(store.consents) != 3 || !store.aiSettings.Enabled || store.aiSettings.Consent == nil {
		t.Fatalf("turning on: err=%v consents=%v settings=%+v", err, store.consents, store.aiSettings)
	}
}

type reviewDeckConsentStore struct{ *settingsConsentStore }

func (s *reviewDeckConsentStore) RecordReviewDecision(context.Context, string, string, string, string) error {
	return nil
}

func TestReviewDeckApprovalIntoAIApplyRecordsConsentWhenOnByDefault(t *testing.T) {
	store := &reviewDeckConsentStore{&settingsConsentStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{},
		aiSettings: defaultAIApplySettings(), jobMatchData: []JobMatchData{{ID: "11111111-1111-4111-8111-111111111111", Title: "Engineer"}}}}}
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	rec := httptest.NewRecorder()
	h.handleReviewDecision(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/review/decision",
		strings.NewReader(`{"jobId":"11111111-1111-4111-8111-111111111111","decision":"apply","queueAiApply":true}`)))
	if rec.Code != http.StatusOK || len(store.consents) != 1 || store.consents[0] != aiApplyTermsVersion+"/"+aiApplyConsentSelf {
		t.Fatalf("approve = %d (%s) consents=%v, want the member's consent", rec.Code, rec.Body.String(), store.consents)
	}
}

func TestReviewBeforeSubmitIsOnByDefaultAndCanBeTurnedOff(t *testing.T) {
	if !defaultAIApplySettings().ReviewBeforeSubmit {
		t.Fatal("review before submit is off by default")
	}
	store := &settingsConsentStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{},
		aiSettings: AIApplySettings{Mode: "manual", ReviewBeforeSubmit: true}}}
	if code, saved := putAIApplySettings(t, store, `{"reviewBeforeSubmit":false}`); code != http.StatusOK || saved.ReviewBeforeSubmit {
		t.Fatalf("turn off = %d %+v", code, saved)
	}
	if code, saved := putAIApplySettings(t, store, `{"mode":"hybrid"}`); code != http.StatusOK || saved.ReviewBeforeSubmit {
		t.Fatalf("a save without the field changed it: %d %+v", code, saved)
	}
}

// B18: switching to auto writes only autopilotEnabled, so a preferences save
// in flight is not overwritten with a stale copy.
func TestAutoModeTurnsRecommendationsOnWithATargetedWrite(t *testing.T) {
	store := &settingsConsentStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{},
		aiSettings: AIApplySettings{Enabled: true, Mode: "manual"}}}
	if code, _ := putAIApplySettings(t, store, `{"mode":"auto"}`); code != http.StatusOK {
		t.Fatalf("auto = %d", code)
	}
	if len(store.patched) != 1 || strings.Join(store.patched[0], ",") != "autopilotEnabled" || store.prefUpserts != 0 {
		t.Fatalf("patched=%v upserts=%d, want one autopilotEnabled patch", store.patched, store.prefUpserts)
	}
}

// needsYouStore claims digests and captures the email and Telegram sends.
type needsYouStore struct {
	*commercialTestStore
	due    []needsYouRun
	emails []notify.Params
	links  map[string]*TelegramLink
}

func (s *needsYouStore) ClaimNeedsYouDigests(context.Context, int) ([]needsYouRun, error) {
	due := s.due
	s.due = nil
	return due, nil
}
func (s *needsYouStore) EnqueueNotificationEmail(_ context.Context, p notify.Params) (bool, error) {
	s.emails = append(s.emails, p)
	return true, nil
}
func (s *needsYouStore) GetTelegramLink(_ context.Context, profileID string) (*TelegramLink, error) {
	return s.links[profileID], nil
}

func TestNeedsYouDigestIsOnePerAccountByEmailAndTelegram(t *testing.T) {
	var mu sync.Mutex
	var sent []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		sent = append(sent, string(body))
		mu.Unlock()
		_, _ = w.Write([]byte(`{"ok":true,"result":{}}`))
	}))
	defer srv.Close()
	t.Setenv("TELEGRAM_BOT_TOKEN", "123:abc")
	t.Setenv("TELEGRAM_API_BASE", srv.URL)

	store := &needsYouStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}},
		due: []needsYouRun{
			{ProfileID: "p1", RunID: "r1", JobTitle: "Engineer", JobCompany: "Acme", Reason: aiApplyReviewReason},
			{ProfileID: "p1", RunID: "r2", JobTitle: "Designer", Reason: "captcha"},
			{ProfileID: "p2", RunID: "r3", JobTitle: "Analyst", JobCompany: "Initech", Reason: "uncertain-submit"},
		},
		links: map[string]*TelegramLink{"p1": {Linked: true, chatID: 42}},
	}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	h.sendNeedsYouDigests(context.Background())
	if len(store.emails) != 2 || store.emails[0].ProfileID != "p1" || store.emails[1].ProfileID != "p2" {
		t.Fatalf("emails = %+v, want one per account", store.emails)
	}
	first := store.emails[0]
	if first.Event != needsYouEvent || first.Workspace != notify.WorkspaceCandidate || first.Subject != "AI Apply needs you on 2 applications" ||
		!strings.Contains(first.Body, "Engineer at Acme: answers it wrote need your approval") || !strings.Contains(first.Body, "Designer: ") {
		t.Fatalf("digest = %+v", first)
	}
	if store.emails[1].Subject != "AI Apply needs you: Analyst" {
		t.Fatalf("single-run subject = %q", store.emails[1].Subject)
	}
	if len(sent) != 1 || !strings.Contains(sent[0], `"chat_id":42`) || !strings.Contains(sent[0], "AI Apply needs you on 2 applications") {
		t.Fatalf("telegram = %v, want one message to the linked chat", sent)
	}
	h.sendNeedsYouDigests(context.Background())
	if len(store.emails) != 2 {
		t.Fatal("a second pass with nothing claimed sent again")
	}
}

func TestNeedsYouDigestListsAtMostTenRuns(t *testing.T) {
	runs := make([]needsYouRun, 13)
	for i := range runs {
		runs[i] = needsYouRun{ProfileID: "p", JobTitle: "Role", Reason: "captcha"}
	}
	_, body := needsYouDigestText(runs)
	if strings.Count(body, "- Role") != needsYouDigestLines || !strings.Contains(body, "- and 3 more") {
		t.Fatalf("body = %q", body)
	}
}

// memoryFiles is a FileStore in memory.
type memoryFiles struct {
	objects   map[string][]byte
	deleted   []string
	deleteErr error
}

func (m *memoryFiles) Upload(_ context.Context, key string, r io.Reader, _ string) (string, error) {
	data, err := io.ReadAll(r)
	m.objects[key] = data
	return key, err
}
func (m *memoryFiles) Download(_ context.Context, key string) (io.ReadCloser, error) {
	data, ok := m.objects[key]
	if !ok {
		return nil, jobcontract.ErrFileNotFound
	}
	return io.NopCloser(bytes.NewReader(data)), nil
}
func (m *memoryFiles) Delete(_ context.Context, key string) error {
	if m.deleteErr != nil {
		return m.deleteErr
	}
	m.deleted = append(m.deleted, key)
	delete(m.objects, key)
	return nil
}

// screenshotStore keeps the run's captures and the ledger of their objects
// (key to run); a run in goneRuns was deleted with its application.
type screenshotStore struct {
	*possibleSubmitFinishStore
	shots    []AIApplyScreenshot
	ledger   map[string]string
	goneRuns map[string]bool
}

func newScreenshotStore(token string) *screenshotStore {
	return &screenshotStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore(token, "open", "fill"),
		ledger: map[string]string{}, goneRuns: map[string]bool{}}
}

func (s *screenshotStore) AppendAIApplyScreenshot(_ context.Context, _, _, runnerID string, shot AIApplyScreenshot) (bool, error) {
	if runnerID != "runner-1" || len(s.shots) >= aiApplyMaxScreenshots {
		return false, nil
	}
	s.shots = append(s.shots, shot)
	return true, nil
}
func (s *screenshotStore) AIApplyScreenshot(_ context.Context, _, _, shotID string) (*AIApplyScreenshot, error) {
	for _, shot := range s.shots {
		if shot.ID == shotID {
			return &shot, nil
		}
	}
	return nil, nil
}
func (s *screenshotStore) RecordAIApplyScreenshotObject(_ context.Context, _, runID, key string) error {
	s.ledger[key] = runID
	return nil
}
func (s *screenshotStore) ForgetAIApplyScreenshotObjects(_ context.Context, _ string, keys []string) error {
	for _, key := range keys {
		delete(s.ledger, key)
	}
	return nil
}
func (s *screenshotStore) AIApplyScreenshotKeys(context.Context, string) ([]string, error) {
	return slices.Sorted(maps.Keys(s.ledger)), nil
}
func (s *screenshotStore) OrphanedAIApplyScreenshotObjects(context.Context, string) ([]string, error) {
	keys := []string{}
	for key, run := range s.ledger {
		if s.goneRuns[run] {
			keys = append(keys, key)
		}
	}
	return keys, nil
}
func (s *screenshotStore) DeleteApplication(context.Context, string, string) (bool, error) {
	s.goneRuns[s.run.ID] = true
	return true, nil
}

var pngHeader = []byte("\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR")

func proofRequest(t *testing.T, token, runID, runnerID, kind string, image []byte) *http.Request {
	t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	_ = form.WriteField("kind", kind)
	_ = form.WriteField("runnerId", runnerID)
	part, _ := form.CreateFormFile("image", "page.png")
	_, _ = part.Write(image)
	_ = form.Close()
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+runID+"/proof", &body)
	req.Header.Set("Content-Type", form.FormDataContentType())
	req.Header.Set("Authorization", "Bearer "+token)
	return req
}

func proofMux(t *testing.T, store Store, files jobcontract.FileStore) *http.ServeMux {
	t.Helper()
	invalidateAIApplyPacing()
	t.Cleanup(invalidateAIApplyPacing)
	p := proProfile()
	h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	h.SetFileStore(files)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux
}

func TestRunnerProofScreenshotIsStoredListedAndServed(t *testing.T) {
	const token = "ljx_proof"
	store := newScreenshotStore(token)
	files := &memoryFiles{objects: map[string][]byte{}}
	mux := proofMux(t, store, files)
	image := append(append([]byte{}, pngHeader...), bytes.Repeat([]byte{1}, 64)...)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, proofRequest(t, token, store.run.ID, "runner-1", "review", image))
	var out struct {
		Screenshot AIApplyScreenshot `json:"screenshot"`
	}
	if rec.Code != http.StatusCreated || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
		t.Fatalf("upload = %d (%s)", rec.Code, rec.Body.String())
	}
	shot := out.Screenshot
	key := "private/ai-apply/" + testProfileID + "/" + store.run.ID + "/" + shot.ID + ".png"
	if shot.Kind != "review" || shot.ContentType != "image/png" || !bytes.Equal(files.objects[key], image) ||
		shot.URL != "/api/jobs/ai-apply/runs/"+store.run.ID+"/screenshots/"+shot.ID {
		t.Fatalf("shot = %+v objects=%v", shot, len(files.objects))
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, proofRequest(t, token, store.run.ID, "runner-1", "review", image))
	if rec.Code != http.StatusOK || len(store.shots) != 1 {
		t.Fatalf("same image again = %d, shots=%d, want idempotent", rec.Code, len(store.shots))
	}

	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, shot.URL, nil))
	if rec.Code != http.StatusOK || !bytes.Equal(rec.Body.Bytes(), image) || rec.Header().Get("Content-Type") != "image/png" ||
		rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("view = %d %v", rec.Code, rec.Header())
	}

	h := newTestHandler(store, nil, nil, nil, nil, nil)
	h.SetFileStore(files)
	h.PurgeAIApplyScreenshots(context.Background(), testProfileID)
	if len(files.objects) != 0 || len(files.deleted) != 1 || len(store.ledger) != 0 {
		t.Fatalf("purge left %d objects, ledger %v", len(files.objects), store.ledger)
	}
}

// A deleted application takes its runs, and with them the list of their
// captures; the ledger still finds the objects, right after the delete or,
// when that fails, on erasure.
func TestDeletingAnApplicationDeletesItsRunCaptures(t *testing.T) {
	const token = "ljx_proof_delete"
	ctx := context.Background()
	for _, failFirst := range []bool{false, true} {
		store := newScreenshotStore(token)
		files := &memoryFiles{objects: map[string][]byte{}}
		mux := proofMux(t, store, files)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, proofRequest(t, token, store.run.ID, "runner-1", "review", pngHeader))
		if rec.Code != http.StatusCreated || len(files.objects) != 1 || len(store.ledger) != 1 {
			t.Fatalf("upload = %d (%s) objects=%d ledger=%v", rec.Code, rec.Body.String(), len(files.objects), store.ledger)
		}
		live := "private/ai-apply/" + testProfileID + "/live-run/review-1.png"
		store.ledger[live], files.objects[live] = "live-run", pngHeader
		if failFirst {
			files.deleteErr = errors.New("storage down")
		}
		rec = httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodDelete, "/api/jobs/applications/"+testAppID, nil))
		if rec.Code != http.StatusNoContent {
			t.Fatalf("delete = %d (%s)", rec.Code, rec.Body.String())
		}
		if failFirst {
			if len(files.objects) != 2 || len(store.ledger) != 2 {
				t.Fatalf("a failed object delete was forgotten: objects=%d ledger=%v", len(files.objects), store.ledger)
			}
			files.deleteErr = nil
			h := newTestHandler(store, nil, nil, nil, nil, nil)
			h.SetFileStore(files)
			h.PurgeAIApplyScreenshots(ctx, testProfileID)
			if len(files.objects) != 0 || len(store.ledger) != 0 {
				t.Fatalf("erasure left objects=%v ledger=%v", files.objects, store.ledger)
			}
			continue
		}
		if _, ok := files.objects[live]; !ok || len(files.objects) != 1 || len(store.ledger) != 1 || store.ledger[live] == "" {
			t.Fatalf("after delete objects=%v ledger=%v, want only the live run's capture", files.objects, store.ledger)
		}
	}
}

func TestRunnerProofScreenshotRefusals(t *testing.T) {
	const token = "ljx_proof_refused"
	gif := []byte("GIF89a\x01\x00\x01\x00\x00\x00\x00;")
	big := append(append([]byte{}, pngHeader...), bytes.Repeat([]byte{0}, aiApplyScreenshotMaxBytes)...)
	cases := []struct {
		name, runner, kind string
		image              []byte
		status             string
		updated            time.Duration
		want               int
	}{
		{name: "not an image", runner: "runner-1", kind: "review", image: gif, want: http.StatusUnsupportedMediaType},
		{name: "too large", runner: "runner-1", kind: "review", image: big, want: http.StatusRequestEntityTooLarge},
		{name: "unknown kind", runner: "runner-1", kind: "selfie", image: pngHeader, want: http.StatusBadRequest},
		{name: "another runner", runner: "runner-2", kind: "review", image: pngHeader, want: http.StatusConflict},
		{name: "run stopped long ago", runner: "runner-1", kind: "confirmation", image: pngHeader, status: aiRunSubmitted, updated: time.Hour, want: http.StatusConflict},
		{name: "run just submitted", runner: "runner-1", kind: "confirmation", image: pngHeader, status: aiRunSubmitted, updated: time.Minute, want: http.StatusCreated},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := newScreenshotStore(token)
			if tc.status != "" {
				store.run.Status, store.run.UpdatedAt, store.run.LeaseExpiresAt = tc.status, time.Now().Add(-tc.updated), nil
			}
			files := &memoryFiles{objects: map[string][]byte{}}
			rec := httptest.NewRecorder()
			proofMux(t, store, files).ServeHTTP(rec, proofRequest(t, token, store.run.ID, tc.runner, tc.kind, tc.image))
			if rec.Code != tc.want {
				t.Fatalf("upload = %d (%s), want %d", rec.Code, rec.Body.String(), tc.want)
			}
			if tc.want != http.StatusCreated && len(files.objects) != 0 {
				t.Fatalf("a refused upload left %d objects", len(files.objects))
			}
		})
	}
}

func TestRunnerProofScreenshotNeedsStorage(t *testing.T) {
	const token = "ljx_proof_nostore"
	store := newScreenshotStore(token)
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, proofRequest(t, token, store.run.ID, "runner-1", "review", pngHeader))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("upload without storage = %d", rec.Code)
	}
}

// releaseNotifyStore returns the runs a per-profile release moved.
type releaseNotifyStore struct {
	*possibleSubmitFinishStore
	swept []aiApplySweptRun
	err   error
}

func (s *releaseNotifyStore) ReleaseProfileExpiredAIApplyRuns(context.Context, string) ([]aiApplySweptRun, error) {
	return s.swept, s.err
}

// Phase 1 review fix 4: a lapsed run moved by the candidate's own request is
// announced the same way as one the sweep moved.
func TestPerProfileReleaseNotifiesLikeTheSweep(t *testing.T) {
	store := &releaseNotifyStore{possibleSubmitFinishStore: newPossibleSubmitFinishStore("ljx_release"),
		swept: []aiApplySweptRun{
			{ProfileID: testProfileID, RunID: "r1", Status: aiRunNeedsUser, Reason: "uncertain-submit", JobTitle: "Engineer"},
			{ProfileID: testProfileID, RunID: "r2", Status: aiRunFailed, Reason: "timeout", JobTitle: "Designer"},
			{ProfileID: testProfileID, RunID: "r3", Status: aiRunQueued, JobTitle: "Analyst"},
		},
		err: errors.New("partial"),
	}
	h := newTestHandler(store, nil, nil, nil, nil, nil)
	if err := h.releaseExpiredAIApplyRuns(context.Background(), store, testProfileID); err == nil {
		t.Fatal("release error was dropped")
	}
	if len(store.notifications) != 2 || !strings.HasPrefix(store.notifications[0], "AI Apply needs you: Engineer") ||
		!strings.HasPrefix(store.notifications[1], "AI Apply could not apply: Designer") {
		t.Fatalf("notifications = %v", store.notifications)
	}
}
