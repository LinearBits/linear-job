package jobs

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
)

func TestSharedPasswordPolicy(t *testing.T) {
	weak := []string{
		"short", "Passw0rd!", "Password2024!", "P@ssw0rd2024!", "Pa$$word2025!!", "qwertyuiop12", "123456789012",
		"1q2w3e4r5t6y", "aaaaaaaaaaaa", "abcabcabcabc", "LinkedIn2025!!", "Welcome2024!", "passwordpassword",
		"MyPassword123", "iloveyou1234", "!!Summer2026!!", "zxcvbnm12345", "Indeed-2024-!", "abcdefghijklmn",
		strings.Repeat("x9", 101),
	}
	for _, pw := range weak {
		if sharedPasswordProblem(pw) == "" {
			t.Errorf("sharedPasswordProblem(%q) accepted a weak password", pw)
		}
	}
	strong := []string{
		"Example-Portal-Pass-1", "tR8#vL2!pQ9z", "correct horse battery staple", "Bluebird+Kettle+Orbit7",
		"8392!a#kq19x", strings.Repeat("ab3", 66) + "Z!",
	}
	for _, pw := range strong {
		if problem := sharedPasswordProblem(pw); problem != "" {
			t.Errorf("sharedPasswordProblem(%q) = %q, want accepted", pw, problem)
		}
	}
}

func encryptedSharedPassword(t *testing.T, profileID, plain string) []byte {
	t.Helper()
	enc, err := sharedcrypto.EncryptSecretScoped(plain, AIApplySitePasswordScope(profileID))
	if err != nil {
		t.Fatal(err)
	}
	return enc
}

func TestWeakSavedSharedPasswordIsFlaggedAndNotUsedForSignUps(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	p := proProfile()
	store := newE2EPipelineStore(p.ID, "ljx_weak_shared")
	store.credRec = AIApplyCredentialsRecord{PasswordEnc: encryptedSharedPassword(t, p.ID, "hunter22")}
	h := newTestHandler(store, fakeAuth{p: p}, nil, personalAIStore{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	identity := func() aiApplyIdentity {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("overview = %d: %s", rec.Code, rec.Body.String())
		}
		var out struct {
			Identity aiApplyIdentity `json:"identity"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		return out.Identity
	}
	if got := identity(); !got.HasCustomPassword || !got.SharedPasswordWeak {
		t.Fatalf("identity = %+v, want a flagged weak shared password", got)
	}
	run := &AIApplyRun{ID: "22222222-2222-4222-8222-222222222222", SiteKey: "workday:acme.wd5.myworkdayjobs.com", ATSProvider: "workday"}
	account, err := h.runnerAccount(context.Background(), store, p.ID, run, "ada@careers.linearbits.com", "ada", "Acme")
	if err != nil {
		t.Fatal(err)
	}
	if account.Password == "" || account.Password == "hunter22" || account.FallbackPassword != "" || account.PasswordRef == "" {
		t.Fatalf("sign-up used the weak shared password: %+v", account)
	}

	for _, pw := range []string{"hunter22", "Password2024!"} {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/ai-apply/credentials", strings.NewReader(`{"password":"`+pw+`"}`)))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("PUT weak %q = %d: %s", pw, rec.Code, rec.Body.String())
		}
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/ai-apply/credentials", strings.NewReader(`{"password":"Bluebird+Kettle+Orbit7"}`)))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"sharedPasswordWeak":false`) {
		t.Fatalf("PUT strong = %d: %s", rec.Code, rec.Body.String())
	}
	if got := identity(); got.SharedPasswordWeak {
		t.Fatalf("identity after a strong password = %+v", got)
	}
}

func TestPasswordRevealsAreAuditedAndRateLimited(t *testing.T) {
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(make([]byte, 32)))
	p := proProfile()
	p.ID = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1"
	passwordReveals.Lock()
	delete(passwordReveals.seen, p.ID)
	passwordReveals.Unlock()
	t.Cleanup(func() {
		passwordReveals.Lock()
		delete(passwordReveals.seen, p.ID)
		passwordReveals.Unlock()
	})
	const shared, site = "Bluebird+Kettle+Orbit7", "Workday-Site-Pass-9"
	store := newE2EPipelineStore(p.ID, "ljx_reveal_limit")
	store.credRec = AIApplyCredentialsRecord{PasswordEnc: encryptedSharedPassword(t, p.ID, shared)}
	h := newTestHandler(store, fakeAuth{p: p}, nil, personalAIStore{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	siteKey := "workday:acme.wd5.myworkdayjobs.com"
	siteEnc, err := sharedcrypto.EncryptSecretScoped(site, AIApplySiteAccountScope(p.ID, siteKey))
	if err != nil {
		t.Fatal(err)
	}
	account, err := store.UpsertSiteAccount(context.Background(), p.ID, SiteAccountInput{SiteKey: siteKey, Username: "ada", PasswordEnc: siteEnc, Status: "verified"})
	if err != nil {
		t.Fatal(err)
	}
	logs := captureSlog(t)

	reveal := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec
	}
	if rec := reveal("/api/jobs/ai-apply/accounts/" + account.ID + "/password"); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), site) {
		t.Fatalf("site reveal = %d: %s", rec.Code, rec.Body.String())
	}
	for i := 1; i < aiApplyRevealLimit; i++ {
		if rec := reveal("/api/jobs/ai-apply/credentials/password"); rec.Code != http.StatusOK {
			t.Fatalf("reveal %d = %d: %s", i+1, rec.Code, rec.Body.String())
		}
	}
	for _, path := range []string{"/api/jobs/ai-apply/credentials/password", "/api/jobs/ai-apply/accounts/" + account.ID + "/password"} {
		rec := reveal(path)
		if rec.Code != http.StatusTooManyRequests || rec.Header().Get("Retry-After") == "" || strings.Contains(rec.Body.String(), "Pass") {
			t.Fatalf("reveal past the limit on %s = %d (%q): %s", path, rec.Code, rec.Header().Get("Retry-After"), rec.Body.String())
		}
	}

	logged := logs.String()
	if strings.Contains(logged, shared) || strings.Contains(logged, site) {
		t.Fatal("reveal audit logged a password")
	}
	var granted, refused, siteAudited int
	for _, line := range strings.Split(strings.TrimSpace(logged), "\n") {
		var event struct {
			Event     string `json:"event"`
			ProfileID string `json:"profileId"`
			SiteKey   string `json:"siteKey"`
			OK        bool   `json:"ok"`
			Reason    string `json:"reason"`
		}
		if json.Unmarshal([]byte(line), &event) != nil || event.Event != "ai_apply.password.reveal" || event.ProfileID != p.ID {
			continue
		}
		switch {
		case event.OK && event.SiteKey == siteKey:
			siteAudited++
			granted++
		case event.OK && event.SiteKey == aiApplySharedPasswordSiteKey:
			granted++
		case !event.OK && event.Reason == "rate-limited":
			refused++
		}
	}
	if granted != aiApplyRevealLimit || refused != 2 || siteAudited != 1 {
		t.Fatalf("audited granted=%d refused=%d site=%d; logs: %s", granted, refused, siteAudited, logged)
	}
}
