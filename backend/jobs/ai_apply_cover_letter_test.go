package jobs

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

const testLetterID = "55555555-5555-5555-5555-555555555555"

// letterReviewStore is reviewStore with a cover letter on the application.
type letterReviewStore struct {
	*reviewStore
	letter *CoverLetter
}

func (s *letterReviewStore) GetApplication(context.Context, string, string) (*Application, error) {
	id := testLetterID
	return &Application{ID: testAppID, Status: "saved", JobTitle: "Staff Engineer", JobCompany: "Acme", CoverLetterID: &id}, nil
}

func (s *letterReviewStore) GetCoverLetter(context.Context, string, string) (*CoverLetter, error) {
	return s.letter, nil
}

func newLetterReviewStore(token string, reviewOn bool, source, body string) *letterReviewStore {
	return &letterReviewStore{reviewStore: newReviewStore(token, reviewOn), letter: &CoverLetter{ID: testLetterID, Source: source, Body: body}}
}

func approveLetter(run *AIApplyRun, text string) {
	run.Approved, run.ApprovedAnswers = true, []ReviewedAnswer{{Question: "Cover letter", Answer: text}}
}

func postRunnerJSON(t *testing.T, store Store, token, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply"+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	possibleSubmitMux(t, store).ServeHTTP(rec, req)
	return rec
}

func TestRunnerAnswersLabelADraftCoverLetterAsAI(t *testing.T) {
	const token = "ljx_letter_source"
	long := strings.Repeat("Dear team. ", 400)
	for _, tc := range []struct {
		name, source, want string
		approved           bool
	}{
		{name: "written by AI", source: "ai", want: "ai"},
		{name: "written by the member", source: "manual", want: "profile"},
		{name: "approved on this run", source: "ai", approved: true, want: aiAnswerSourceApproved},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newLetterReviewStore(token, true, tc.source, long)
			store.applicantProfile = &ApplicantProfile{FullName: "Ada Lovelace"}
			if tc.approved {
				approveLetter(store.run, long)
			}
			rec := postRunnerJSON(t, store, token, "/runs/"+store.run.ID+"/answers",
				`{"runnerId":"runner-1","questions":[{"key":"q1","label":"Cover letter","type":"textarea"}]}`)
			var out struct {
				Answers []aiAnswer `json:"answers"`
			}
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil || len(out.Answers) != 1 {
				t.Fatalf("answers = %d (%s)", rec.Code, rec.Body.String())
			}
			if out.Answers[0].Source != tc.want || out.Answers[0].Answer != long {
				t.Fatalf("source = %q with %d characters, want %q with the whole letter", out.Answers[0].Source, len(out.Answers[0].Answer), tc.want)
			}
			if tc.want == "ai" && (len(store.recordedRuns) != 1 || store.recordedRuns[0][0].Source != "ai" || store.recordedRuns[0][0].Answer != long) {
				t.Fatal("the hold at Submit would not see the whole letter")
			}
		})
	}
}

func TestClaimPacketWithholdsADraftCoverLetterUntilApproved(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	const token = "ljx_letter_packet"
	for _, tc := range []struct {
		name, source, want       string
		reviewOn, approved, held bool
	}{
		{name: "written by AI", source: "ai", reviewOn: true, held: true},
		{name: "approved", source: "ai", reviewOn: true, approved: true, want: "My letter."},
		{name: "written or edited by the member", source: "manual", reviewOn: true, want: "Draft letter."},
		{name: "review off", source: "ai", want: "Draft letter."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			id := testLetterID
			run := &AIApplyRun{ID: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaae1", ApplicationID: testAppID, Status: aiRunRunning,
				ApplyURL: "https://boards.greenhouse.io/acme/jobs/1", ATSProvider: "greenhouse", SiteKey: "greenhouse:boards.greenhouse.io/acme"}
			if tc.approved {
				approveLetter(run, "My letter.")
			}
			store := &letterClaimStore{
				letter: &CoverLetter{ID: id, Source: tc.source, Body: "Draft letter."},
				claimPriorStore: &claimPriorStore{jobBoardClaimStore: &jobBoardClaimStore{
					commercialTestStore: &commercialTestStore{
						fakeFeatureStore: &fakeFeatureStore{appByID: &Application{ID: testAppID, Status: "saved", JobTitle: "Engineer", JobCompany: "Acme", CoverLetterID: &id}},
						extTokenHash:     extensionTokenHash(token),
						aiSettings:       AIApplySettings{Enabled: true, Mode: "manual", ReviewBeforeSubmit: tc.reviewOn},
					},
					claims: []*AIApplyRun{run},
				}},
			}
			p := proProfile()
			h := newTestHandler(store, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
			configureHealthyApplyInbox(h)
			mux := http.NewServeMux()
			h.Register(mux)
			req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/claim", strings.NewReader(`{"runnerId":"runner-1"}`))
			req.Header.Set("Authorization", "Bearer "+token)
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, req)
			var out struct {
				Packet struct {
					CoverLetter string         `json:"coverLetter"`
					Policy      map[string]any `json:"policy"`
				} `json:"packet"`
			}
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
				t.Fatalf("claim = %d (%s)", rec.Code, rec.Body.String())
			}
			if held, _ := out.Packet.Policy["coverLetterHeld"].(bool); out.Packet.CoverLetter != tc.want || held != tc.held {
				t.Fatalf("letter = %q held = %v, want %q held %v", out.Packet.CoverLetter, held, tc.want, tc.held)
			}
		})
	}
}

type letterClaimStore struct {
	*claimPriorStore
	letter *CoverLetter
}

func (s *letterClaimStore) GetCoverLetter(context.Context, string, string) (*CoverLetter, error) {
	return s.letter, nil
}

func TestSubmitEventHoldsAWithheldCoverLetter(t *testing.T) {
	const token = "ljx_letter_submit"
	for _, tc := range []struct {
		name, source, body string
		reviewOn, approved bool
		wantHeld           bool
	}{
		{name: "older runner", source: "ai", reviewOn: true, body: `{"runnerId":"runner-1","step":"submit"}`, wantHeld: true},
		{name: "the form had a field for it", source: "ai", reviewOn: true, body: `{"runnerId":"runner-1","step":"submit","coverLetterField":true}`, wantHeld: true},
		{name: "no field for it", source: "ai", reviewOn: true, body: `{"runnerId":"runner-1","step":"submit","coverLetterField":false}`},
		{name: "approved", source: "ai", reviewOn: true, approved: true, body: `{"runnerId":"runner-1","step":"submit"}`},
		{name: "the member's own", source: "manual", reviewOn: true, body: `{"runnerId":"runner-1","step":"submit"}`},
		{name: "review off", source: "ai", body: `{"runnerId":"runner-1","step":"submit"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := newLetterReviewStore(token, tc.reviewOn, tc.source, "Draft letter.")
			if tc.approved {
				approveLetter(store.run, "My letter.")
			}
			rec := postRunnerJSON(t, store, token, "/runs/"+store.run.ID+"/events", tc.body)
			if !tc.wantHeld {
				if rec.Code != http.StatusOK || len(store.finished) != 0 {
					t.Fatalf("event = %d (%s) finished=%v, want the submit logged", rec.Code, rec.Body.String(), store.finished)
				}
				return
			}
			want := ReviewedAnswer{Question: aiApplyCoverLetterQuestion, Answer: "Draft letter."}
			if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), `"review_required"`) ||
				len(store.reviewSet) != 1 || store.reviewSet[0] != want ||
				strings.Join(store.finished, ",") != aiRunNeedsUser+" "+aiApplyReviewReason {
				t.Fatalf("event = %d (%s) review=%+v finished=%v, want the letter held", rec.Code, rec.Body.String(), store.reviewSet, store.finished)
			}
		})
	}
}

func TestRunnerMissingAWithheldCoverLetterWaitsForApproval(t *testing.T) {
	const token = "ljx_letter_missing"
	body := `{"runnerId":"runner-1","outcome":"needs_user","reason":"unknown-field:Cover Letter (PDF, DOC)"}`
	store := newLetterReviewStore(token, true, "ai", "Draft letter.")
	rec := postRunnerFinish(t, store, token, store.run.ID, body)
	if rec.Code != http.StatusOK || strings.Join(store.finished, ",") != aiRunNeedsUser+" "+aiApplyReviewReason || len(store.reviewSet) != 1 {
		t.Fatalf("finish = %d (%s) finished=%v review=%+v", rec.Code, rec.Body.String(), store.finished, store.reviewSet)
	}

	own := newLetterReviewStore(token, true, "manual", "My letter.")
	if rec := postRunnerFinish(t, own, token, own.run.ID, body); rec.Code != http.StatusOK || !strings.HasPrefix(own.finished[0], aiRunNeedsUser+" unknown-field:") {
		t.Fatalf("finish = %d finished=%v, want the runner's own reason", rec.Code, own.finished)
	}
}

func TestApproveAcceptsAWholeCoverLetter(t *testing.T) {
	long := strings.Repeat("Très motivé. ", 700)
	if _, _, problem := approvedAnswers([]ReviewedAnswer{{Question: "Cover letter", Answer: long}}, nil); problem != "" {
		t.Fatalf("cover letter refused: %s", problem)
	}
	if _, _, problem := approvedAnswers([]ReviewedAnswer{{Question: "Why us?", Answer: long}}, nil); problem == "" {
		t.Fatal("an ordinary answer may not be that long")
	}
}

// emailLetterStore sends through fakeStore and holds runs through reviewStore.
type emailLetterStore struct {
	*fakeStore
	*reviewStore
	letter *CoverLetter
}

func (s *emailLetterStore) GetCoverLetter(context.Context, string, string) (*CoverLetter, error) {
	return s.letter, nil
}

func TestDeferredEmailRunHoldsADraftCoverLetterUntilApproved(t *testing.T) {
	for _, tc := range []struct {
		name, source, want string
		reviewOn, approved bool
	}{
		{name: "written by AI", source: "ai", reviewOn: true},
		{name: "approved", source: "ai", reviewOn: true, approved: true, want: "My letter."},
		{name: "the member's own", source: "manual", reviewOn: true, want: "Draft letter."},
		{name: "review off", source: "ai", want: "Draft letter."},
	} {
		t.Run(tc.name, func(t *testing.T) {
			store := &emailLetterStore{
				fakeStore:   &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 5, employerStored: "jobs@employer.com"},
				reviewStore: newReviewStore("ljx_email_letter", tc.reviewOn),
				letter:      &CoverLetter{ID: testLetterID, Source: tc.source, Body: "Draft letter."},
			}
			store.fakeStore.answers = []Answer{{ID: "answer-1", IsDefault: true}}
			store.run.Channel = "email"
			if tc.approved {
				approveLetter(store.run, "My letter.")
			}
			sender := &fakeDeliverer{}
			h := emailHandler(store, sender)
			h.profiles = aiApplyProfiles{p: proProfile()}
			h.sendDeferredEmailRun(context.Background(), nil, store, dueEmailRun{
				ID: store.run.ID, ProfileID: testProfileID, ApplicationID: testAppID, Origin: "manual",
				SiteKey: "email:jobs@employer.com", ApplyURL: "mailto:jobs@employer.com",
			})
			if tc.want == "" {
				if sender.sendCalls != 0 || strings.Join(store.finished, ",") != aiRunNeedsUser+" "+aiApplyReviewReason ||
					len(store.reviewSet) != 1 || store.reviewSet[0].Answer != "Draft letter." {
					t.Fatalf("sends=%d finished=%v review=%+v, want the letter held", sender.sendCalls, store.finished, store.reviewSet)
				}
				return
			}
			if sender.sendCalls != 1 || store.emailOp == nil || !strings.Contains(store.emailOp.BodyText, tc.want) {
				t.Fatalf("sends=%d finished=%v, want the email with %q", sender.sendCalls, store.finished, tc.want)
			}
		})
	}
}

// queueEmailStore lets every send go now and records a deferred one.
type queueEmailStore struct {
	*emailLetterStore
	reserved *AIApplyRunInput
	hold     *AIApplyHold
}

func (s *queueEmailStore) TakeAIApplySlot(context.Context, string, string, string, *aiApplyClaimPacing) (*AIApplyHold, error) {
	return nil, nil
}

func (s *queueEmailStore) ReleaseAIApplyStart(context.Context, string, string) error { return nil }

func (s *queueEmailStore) SetAIApplyRunHold(_ context.Context, _, _ string, hold AIApplyHold) error {
	s.hold = &hold
	return nil
}

func (s *queueEmailStore) ClaimDueAIApplyEmailRuns(context.Context, int) ([]dueEmailRun, error) {
	return nil, nil
}

func (s *queueEmailStore) CountAIApplyRuns(context.Context, string) (map[string]int, error) {
	return map[string]int{}, nil
}

func (s *queueEmailStore) CountAIApplyCreditHolds(context.Context, string) (int, error) {
	return 0, nil
}

func (s *queueEmailStore) GetOpenAIApplyRunForApplication(context.Context, string, string) (*AIApplyRun, error) {
	return nil, nil
}

func (s *queueEmailStore) ListAIApplyRunsForApplication(context.Context, string, string, int) ([]AIApplyRun, error) {
	return nil, nil
}

func (s *queueEmailStore) ReserveAIApplyRun(_ context.Context, in AIApplyRunInput, _, _ int) (AIApplyRun, bool, error) {
	s.reserved = &in
	return *s.run, true, nil
}

func TestQueuedEmailApplicationWithADraftLetterGoesToReviewNotOut(t *testing.T) {
	store := &queueEmailStore{emailLetterStore: &emailLetterStore{
		fakeStore:   &fakeStore{app: savedKitApp(), vault: enabledVault(), balance: 5, employerStored: "jobs@employer.com"},
		reviewStore: newReviewStore("ljx_email_queue", true),
		letter:      &CoverLetter{ID: testLetterID, Source: "ai", Body: "Draft letter."},
	}}
	store.fakeStore.answers = []Answer{{ID: "answer-1", IsDefault: true}}
	sender := &fakeDeliverer{}
	h := emailHandler(store, sender)
	run, created, skip, err := h.queueAIApplyForApplicationWithOptions(context.Background(), store, proProfile(), testAppID, "manual", nil, aiApplyQueueOptions{ForceReapply: true})
	if err != nil || skip != nil || !created || run.ID == "" {
		t.Fatalf("queue = %+v created=%v skip=%+v err=%v", run, created, skip, err)
	}
	if sender.sendCalls != 0 || store.reserved == nil || store.reserved.Channel != "email" || store.hold == nil || store.hold.Until.After(time.Now()) {
		t.Fatalf("sends=%d reserved=%+v hold=%+v, want an email run due now", sender.sendCalls, store.reserved, store.hold)
	}
}
