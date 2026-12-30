package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/aispend"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"

	"github.com/LinearBits/linear-job/access/accesstest"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestHostedDraftPilotReservesAndDeduplicatesJobDrafts(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	var ownerID string
	if err := pool.QueryRow(ctx, `
insert into identity.users (display_name, is_anonymous) values ('Hosted draft test', false) returning id::text`).Scan(&ownerID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = database.CleanProfileJobsData(context.Background(), pool, ownerID)
		_, _ = pool.Exec(ctx, `delete from identity.users where id = $1::uuid`, ownerID)
	})
	db := database.NewDB(pool)
	repo := NewRepository(db)
	seedMapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[{"name":"Go"}]}`)
	myResume, err := repo.CreateResume(ctx, ownerID, "Hosted draft", "draft.txt", "text/plain", []byte("source"), "raw", seedMapping, true)
	if err != nil || myResume == nil {
		t.Fatalf("create résumé: %v", err)
	}

	var providerCalls atomic.Int32
	var providerFails atomic.Bool
	started := make(chan struct{})
	reply := make(chan struct{})
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if n := providerCalls.Add(1); n == 1 {
			close(started)
			select {
			case <-reply:
			case <-r.Context().Done():
				return
			}
		}
		if providerFails.Load() {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		var req struct {
			ResponseFormat json.RawMessage `json:"response_format"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		content := `{"summary":"Go backend engineer.","skills":[],"experiencePatches":[],"projectPatches":[],"design":{"templateId":"","accentColor":"","fontFamily":"","lineHeight":"","pageMargin":"","sectionSpacing":"","headingStyle":"","skillLayout":"","sectionOrder":[],"rationale":""}}`
		if len(req.ResponseFormat) == 0 {
			content = "I would bring experience building Go backend services to this role."
		}
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []any{map[string]any{"message": map[string]string{"content": content}}},
			"usage":   map[string]int{"prompt_tokens": 120, "completion_tokens": 20},
		})
	}))
	t.Cleanup(provider.Close)
	t.Setenv("OPENAI_BASE_URL", provider.URL)
	t.Setenv("OPENAI_MODEL", "gpt-4o-mini")
	ledger := aispend.NewPostgresLedger(pool)
	client := resumeopenai.NewClientWithKey("fixture-key").SetSpendGuard(aispend.NewGuard(aispend.GuardOptions{Ledger: ledger, CeilingCents: 500}))
	account := &jobcontract.Profile{ID: ownerID, PlanID: "pro", SubscriptionStatus: "active"}
	h := NewHandler(repo, &routeProfiles{}, fakeAuth{p: account}, client)
	eng := accesstest.Engine()
	eng.SetHostedResumeDraftsLimit("pro", 20)
	h.SetEntitlementEngine(eng)
	request := func(path, posting string) *httptest.ResponseRecorder {
		method := http.MethodPost
		var body string
		if posting == "" {
			method = http.MethodGet
		} else {
			data, _ := json.Marshal(map[string]any{"focus": "Go", "targetRole": "Engineer", "jobDescription": posting, "mode": "ai", "hosted": true})
			body = string(data)
		}
		return serve(t, h, httptest.NewRequest(method, path, strings.NewReader(body)))
	}
	url := "/api/resumes/" + myResume.ID + "/customize"
	posting := "Maintain production Go services and contribute to the backend team."
	if rec := request(url, posting); rec.Code != http.StatusNotFound {
		t.Fatalf("pilot off: status=%d body=%s", rec.Code, rec.Body)
	}
	if rec := request("/api/resumes/ai-route", ""); strings.Contains(rec.Body.String(), "hostedDrafts") {
		t.Fatalf("pilot advertised before opt-in: %s", rec.Body)
	}
	h.SetHostedDraftPilot(aispend.NewAccountGuard(aispend.AccountGuardOptions{Ledger: ledger, CeilingCents: 50}))
	account.PlanID = "free"
	if rec := request(url, posting); rec.Code != http.StatusNotFound {
		t.Fatalf("free pilot: status=%d body=%s", rec.Code, rec.Body)
	}
	account.PlanID = "pro"
	if rec := request("/api/resumes/ai-route", ""); !strings.Contains(rec.Body.String(), `"remaining":20`) {
		t.Fatalf("pilot cap missing: %s", rec.Body)
	}
	for _, body := range []string{
		`{"focus":"Go","mode":"ai","hosted":true}`,
		`{"focus":"Go","mode":"ai","hosted":true,"save":true,"jobDescription":"Backend role"}`,
	} {
		if rec := serve(t, h, httptest.NewRequest(http.MethodPost, url, strings.NewReader(body))); rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid hosted request: status=%d body=%s", rec.Code, rec.Body)
		}
	}
	account.ID = "30000000-0000-4000-8000-000000000465"
	if rec := request(url, posting); rec.Code != http.StatusForbidden || providerCalls.Load() != 0 {
		t.Fatalf("hosted draft on another account's public résumé: status=%d body=%s providerCalls=%d", rec.Code, rec.Body, providerCalls.Load())
	}
	account.ID = ownerID

	first := make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- request(url, posting) }()
	select {
	case <-started:
	case rec := <-first:
		t.Fatalf("draft never reached provider: status=%d body=%s", rec.Code, rec.Body)
	case <-time.After(5 * time.Second):
		t.Fatal("draft did not reach provider")
	}
	duplicate := request(url, posting)
	close(reply)
	if duplicate.Code != http.StatusConflict {
		t.Fatalf("overlapping draft: status=%d body=%s", duplicate.Code, duplicate.Body)
	}
	select {
	case rec := <-first:
		if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"remaining":19`) {
			t.Fatalf("first draft: status=%d body=%s", rec.Code, rec.Body)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("draft did not finish")
	}
	if rec := request(url, posting); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"cached":true`) || providerCalls.Load() != 1 {
		t.Fatalf("cached draft: status=%d body=%s providerCalls=%d", rec.Code, rec.Body, providerCalls.Load())
	}
	cover := HostedCoverLetterInput{
		ResumeID: myResume.ID, Title: "Engineer", Company: "Acme", Description: posting, Tone: "professional",
	}
	for i := 0; i < 2; i++ {
		letter, allowance, err := h.GenerateHostedCoverLetter(ctx, account, cover)
		if err != nil || allowance == nil || allowance.Remaining != 18 || !strings.Contains(letter, "building Go backend services") || providerCalls.Load() != 2 {
			t.Fatalf("cover draft: letter=%q allowance=%#v providerCalls=%d err=%v", letter, allowance, providerCalls.Load(), err)
		}
	}
	if spent, err := ledger.AccountDayCents(ctx, ownerID, time.Now()); err != nil || spent <= 0 {
		t.Fatalf("account day cost=%v err=%v", spent, err)
	}
	providerFails.Store(true)
	if rec := request(url, posting+" Unavailable example."); rec.Code != http.StatusBadGateway {
		t.Fatalf("provider error: status=%d body=%s", rec.Code, rec.Body)
	}
	failedCover := cover
	failedCover.Notes = "Explain my interest in the team."
	if _, _, err := h.GenerateHostedCoverLetter(ctx, account, failedCover); err == nil {
		t.Fatal("a failed provider call returned a cover draft")
	}
	allowance, err := h.hostedDraftAllowance(ctx, account)
	if err != nil || allowance.Remaining != 18 {
		t.Fatalf("failed draft should return one credit: allowance=%#v err=%v", allowance, err)
	}
	if err := ledger.AddAccountDay(ctx, ownerID, time.Now(), 50); err != nil {
		t.Fatalf("fill account day cap: %v", err)
	}
	if rec := request(url, "Another role after the account has reached its daily budget."); rec.Code != http.StatusTooManyRequests || providerCalls.Load() != 4 {
		t.Fatalf("account cap contacted provider: status=%d body=%s providerCalls=%d", rec.Code, rec.Body, providerCalls.Load())
	}
	_, allowed, known, err := h.engine.SpendAllowance(ctx, hostedDraftOptions(account), jobcontract.MeterHostedResumeDrafts, 18, "test", "use-remaining", time.Now())
	if err != nil || !allowed || !known {
		t.Fatalf("drain test allowance: allowed=%v known=%v err=%v", allowed, known, err)
	}
	if rec := request(url, "Different job description for a new draft."); rec.Code != http.StatusPaymentRequired || providerCalls.Load() != 4 {
		t.Fatalf("dry allowance contacted provider: status=%d body=%s providerCalls=%d", rec.Code, rec.Body, providerCalls.Load())
	}
	if rec := request(url, posting); rec.Code != http.StatusOK || providerCalls.Load() != 4 {
		t.Fatalf("cache inaccessible at cap: status=%d body=%s providerCalls=%d", rec.Code, rec.Body, providerCalls.Load())
	}
}
