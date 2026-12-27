package jobs

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/csv"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/google/uuid"
)

func newConnectedAppsMux(t *testing.T) (*http.ServeMux, *Handler, string, func()) {
	t.Helper()
	db := openJobsIntegrationDatabase(t)
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id, email, is_anonymous) values ($1::uuid, $2, false)`, profileID, profileID+"@example.test"); err != nil {
		t.Fatal(err)
	}
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, profileID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1::uuid`, profileID)
		db.Close()
	}
	p := &profile.Profile{ID: profileID, IsAdmin: true, Email: profileID + "@example.test"}
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})
	h := NewHandler(repo, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	return mux, h, profileID, cleanup
}

func pkcePair(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func TestConnectedAppsOAuthAndMCP(t *testing.T) {
	mux, h, profileID, cleanup := newConnectedAppsMux(t)
	defer cleanup()
	do := func(req *http.Request) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}
	jsonReq := func(method, path, body string) *http.Request {
		return httptest.NewRequest(method, path, bytes.NewBufferString(body))
	}
	form := func(path string, v url.Values) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(v.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		return do(req)
	}
	const redirect = "http://127.0.0.1:33418/callback"

	// Discovery points MCP clients at the consent page and token endpoint.
	rec := do(jsonReq(http.MethodGet, "/.well-known/oauth-authorization-server", ""))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "/jobs/connect") || !strings.Contains(rec.Body.String(), "S256") {
		t.Fatalf("metadata = %d %s", rec.Code, rec.Body)
	}

	// Dynamic registration keeps redirect addresses to safe ones.
	if rec = do(jsonReq(http.MethodPost, "/api/oauth/register", `{"client_name":"Evil","redirect_uris":["http://evil.example/cb"]}`)); rec.Code != http.StatusBadRequest {
		t.Fatalf("plain http redirect = %d", rec.Code)
	}
	rec = do(jsonReq(http.MethodPost, "/api/oauth/register", `{"client_name":"Test Assistant","redirect_uris":["`+redirect+`"]}`))
	var client struct {
		ClientID string `json:"client_id"`
	}
	if rec.Code != http.StatusCreated || json.Unmarshal(rec.Body.Bytes(), &client) != nil || !strings.HasPrefix(client.ClientID, "lbc_") {
		t.Fatalf("register = %d %s", rec.Code, rec.Body)
	}
	if rec = do(jsonReq(http.MethodGet, "/api/jobs/oauth/clients/"+client.ClientID, "")); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Test Assistant") {
		t.Fatalf("client info = %d %s", rec.Code, rec.Body)
	}

	authorize := func(verifier, scope, redirectURI, method string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]string{
			"clientId": client.ClientID, "redirectUri": redirectURI, "codeChallenge": pkcePair(verifier),
			"codeChallengeMethod": method, "scope": scope, "state": "xyz",
		})
		return do(jsonReq(http.MethodPost, "/api/jobs/oauth/authorize", string(body)))
	}
	codeFrom := func(rec *httptest.ResponseRecorder) string {
		t.Helper()
		var out struct {
			Redirect string `json:"redirect"`
		}
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &out) != nil {
			t.Fatalf("authorize = %d %s", rec.Code, rec.Body)
		}
		u, err := url.Parse(out.Redirect)
		if err != nil || !strings.HasPrefix(out.Redirect, redirect+"?") || u.Query().Get("state") != "xyz" {
			t.Fatalf("redirect = %s", out.Redirect)
		}
		return u.Query().Get("code")
	}
	verifier := strings.Repeat("v", 50)
	if rec = authorize(verifier, "", "http://127.0.0.1:9999/other", "S256"); rec.Code != http.StatusBadRequest {
		t.Fatalf("unregistered redirect = %d", rec.Code)
	}
	if rec = authorize(verifier, "", redirect, "plain"); rec.Code != http.StatusBadRequest {
		t.Fatalf("plain PKCE = %d", rec.Code)
	}

	// A wrong verifier burns the code.
	code := codeFrom(authorize(verifier, "", redirect, "S256"))
	exchange := func(code, verifier string) *httptest.ResponseRecorder {
		return form("/api/oauth/token", url.Values{"grant_type": {"authorization_code"}, "code": {code},
			"client_id": {client.ClientID}, "redirect_uri": {redirect}, "code_verifier": {verifier}})
	}
	if rec = exchange(code, strings.Repeat("w", 50)); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_grant") {
		t.Fatalf("wrong verifier = %d %s", rec.Code, rec.Body)
	}
	if rec = exchange(code, verifier); rec.Code != http.StatusBadRequest {
		t.Fatalf("reused code = %d", rec.Code)
	}

	// A read-only connection.
	rec = exchange(codeFrom(authorize(verifier, "", redirect, "S256")), verifier)
	var tokens issuedTokens
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &tokens) != nil || tokens.Scope != scopeRead ||
		!strings.HasPrefix(tokens.AccessToken, "lbj_") {
		t.Fatalf("token = %d %s", rec.Code, rec.Body)
	}

	mcp := func(token, body string) *httptest.ResponseRecorder {
		req := jsonReq(http.MethodPost, "/api/mcp", body)
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		return do(req)
	}
	if rec = mcp("", `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}`); rec.Code != http.StatusUnauthorized ||
		!strings.Contains(rec.Header().Get("WWW-Authenticate"), "/.well-known/oauth-protected-resource") {
		t.Fatalf("no token = %d %q", rec.Code, rec.Header().Get("WWW-Authenticate"))
	}
	if rec = mcp(tokens.AccessToken, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}`); !strings.Contains(rec.Body.String(), `"protocolVersion":"2025-03-26"`) {
		t.Fatalf("initialize = %s", rec.Body)
	}
	if rec = mcp(tokens.AccessToken, `{"jsonrpc":"2.0","method":"notifications/initialized"}`); rec.Code != http.StatusAccepted {
		t.Fatalf("notification = %d", rec.Code)
	}
	rec = mcp(tokens.AccessToken, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	if !strings.Contains(rec.Body.String(), "get_preferences") || strings.Contains(rec.Body.String(), "save_job") {
		t.Fatalf("read-only tools = %s", rec.Body)
	}
	rec = mcp(tokens.AccessToken, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"update_application_note","arguments":{"applicationId":"00000000-0000-0000-0000-000000000000","note":"hi"}}}`)
	if !strings.Contains(rec.Body.String(), `"isError":true`) || !strings.Contains(rec.Body.String(), "can only read") {
		t.Fatalf("write with read scope = %s", rec.Body)
	}
	rec = mcp(tokens.AccessToken, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"get_preferences","arguments":{}}}`)
	if !strings.Contains(rec.Body.String(), `"isError":false`) || !strings.Contains(rec.Body.String(), "structuredContent") {
		t.Fatalf("get_preferences = %s", rec.Body)
	}

	// A connection that may act sees the write tools.
	rec = exchange(codeFrom(authorize(verifier, "jobs:write", redirect, "S256")), verifier)
	var writer issuedTokens
	if json.Unmarshal(rec.Body.Bytes(), &writer) != nil || writer.Scope != "jobs:read jobs:write" {
		t.Fatalf("write token = %s", rec.Body)
	}
	if rec = mcp(writer.AccessToken, `{"jsonrpc":"2.0","id":5,"method":"tools/list"}`); !strings.Contains(rec.Body.String(), "save_job") {
		t.Fatalf("write tools = %s", rec.Body)
	}
	rec = mcp(writer.AccessToken, `{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"update_application_note","arguments":{"applicationId":"00000000-0000-0000-0000-000000000000","note":"hi"}}}`)
	if strings.Contains(rec.Body.String(), "can only read") {
		t.Fatalf("write scope rejected update_application_note = %s", rec.Body)
	}

	// Refresh rotates; replaying the old refresh token revokes the app.
	refresh := func(token string) *httptest.ResponseRecorder {
		return form("/api/oauth/token", url.Values{"grant_type": {"refresh_token"}, "refresh_token": {token}, "client_id": {client.ClientID}})
	}
	rec = refresh(writer.RefreshToken)
	var rotated issuedTokens
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &rotated) != nil || rotated.RefreshToken == writer.RefreshToken {
		t.Fatalf("refresh = %d %s", rec.Code, rec.Body)
	}
	if rec = mcp(rotated.AccessToken, `{"jsonrpc":"2.0","id":7,"method":"ping"}`); rec.Code != http.StatusOK {
		t.Fatalf("rotated token = %d", rec.Code)
	}
	if rec = refresh(writer.RefreshToken); rec.Code != http.StatusBadRequest {
		t.Fatalf("replayed refresh = %d", rec.Code)
	}
	if rec = mcp(rotated.AccessToken, `{"jsonrpc":"2.0","id":8,"method":"ping"}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("token after replay = %d", rec.Code)
	}

	// Concurrent refresh before the newly minted access token is used returns
	// invalid_grant without revoking the fresh sibling session.
	concurrent := exchange(codeFrom(authorize(verifier, "jobs:read", redirect, "S256")), verifier)
	var baseConcurrent, rotatedConcurrent issuedTokens
	_ = json.Unmarshal(concurrent.Body.Bytes(), &baseConcurrent)
	if rec = refresh(baseConcurrent.RefreshToken); rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &rotatedConcurrent) != nil {
		t.Fatalf("concurrent base refresh = %d %s", rec.Code, rec.Body)
	}
	if rec = refresh(baseConcurrent.RefreshToken); rec.Code != http.StatusBadRequest {
		t.Fatalf("concurrent race retry = %d, want 400", rec.Code)
	}
	if rec = mcp(rotatedConcurrent.AccessToken, `{"jsonrpc":"2.0","id":81,"method":"ping"}`); rec.Code != http.StatusOK {
		t.Fatalf("fresh sibling after concurrent retry = %d, want 200", rec.Code)
	}

	// The settings page lists and disconnects the app.
	fresh := exchange(codeFrom(authorize(verifier, "", redirect, "S256")), verifier)
	var again issuedTokens
	_ = json.Unmarshal(fresh.Body.Bytes(), &again)
	rec = do(jsonReq(http.MethodGet, "/api/jobs/connected-apps", ""))
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Test Assistant") || !strings.Contains(rec.Body.String(), "/api/mcp") {
		t.Fatalf("connected apps = %d %s", rec.Code, rec.Body)
	}
	if rec = do(jsonReq(http.MethodDelete, "/api/jobs/connected-apps/"+client.ClientID, "")); rec.Code != http.StatusNoContent && rec.Code != http.StatusOK {
		t.Fatalf("disconnect = %d %s", rec.Code, rec.Body)
	}
	if rec = mcp(again.AccessToken, `{"jsonrpc":"2.0","id":9,"method":"ping"}`); rec.Code != http.StatusUnauthorized {
		t.Fatalf("token after disconnect = %d", rec.Code)
	}
	for _, state := range []struct {
		name      string
		status    string
		anonymous bool
	}{
		{"anonymous", "active", true},
		{"suspended", "suspended", false},
	} {
		t.Run(state.name, func(t *testing.T) {
			rec := exchange(codeFrom(authorize(verifier, "", redirect, "S256")), verifier)
			var issued issuedTokens
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &issued) != nil || issued.AccessToken == "" || issued.RefreshToken == "" {
				t.Fatalf("active member token exchange failed with status %d", rec.Code)
			}
			pending := codeFrom(authorize(verifier, "", redirect, "S256"))
			setProfile := func(status string, anonymous bool) {
				t.Helper()
				_, err := h.repo.(*Repository).db.Pool().Exec(context.Background(),
					`update identity.users set account_status = $2, is_anonymous = $3 where id = $1::uuid`, profileID, status, anonymous)
				if err != nil {
					t.Fatal(err)
				}
			}
			setProfile(state.status, state.anonymous)
			defer setProfile("active", false)
			if rec := exchange(pending, verifier); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_grant") {
				t.Errorf("pending code exchange returned %d", rec.Code)
			}
			if rec := mcp(issued.AccessToken, `{"jsonrpc":"2.0","id":10,"method":"ping"}`); rec.Code != http.StatusUnauthorized {
				t.Errorf("MCP access returned %d", rec.Code)
			}
			if rec := refresh(issued.RefreshToken); rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "invalid_grant") {
				t.Errorf("refresh returned %d", rec.Code)
			}
		})
	}
}

type fakeTelegram struct {
	mu   sync.Mutex
	sent []map[string]any
}

func (f *fakeTelegram) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	_ = json.NewDecoder(r.Body).Decode(&body)
	body["_method"] = r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
	f.mu.Lock()
	f.sent = append(f.sent, body)
	f.mu.Unlock()
	_, _ = io.WriteString(w, `{"ok":true,"result":{}}`)
}

func (f *fakeTelegram) last() map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.sent) == 0 {
		return nil
	}
	return f.sent[len(f.sent)-1]
}

func TestTelegramLinkSummaryAndButtons(t *testing.T) {
	bot := &fakeTelegram{}
	srv := httptest.NewServer(bot)
	defer srv.Close()
	t.Setenv("TELEGRAM_BOT_TOKEN", "123:abc")
	t.Setenv("TELEGRAM_BOT_USERNAME", "LinearBitsJobsBot")
	t.Setenv("TELEGRAM_WEBHOOK_SECRET", "s3cret")
	t.Setenv("TELEGRAM_API_BASE", srv.URL)

	mux, h, profileID, cleanup := newConnectedAppsMux(t)
	defer cleanup()
	call := func(method, path, body string, header map[string]string) *httptest.ResponseRecorder {
		t.Helper()
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		for k, v := range header {
			req.Header.Set(k, v)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}
	secret := map[string]string{"X-Telegram-Bot-Api-Secret-Token": "s3cret"}
	const chatID = 987654321

	rec := call(http.MethodGet, "/api/jobs/telegram", "", nil)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"configured":true`) || !strings.Contains(rec.Body.String(), `"linked":false`) {
		t.Fatalf("status = %d %s", rec.Code, rec.Body)
	}
	rec = call(http.MethodPost, "/api/jobs/telegram/link-code", "", nil)
	var link struct {
		Code     string `json:"code"`
		DeepLink string `json:"deepLink"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &link) != nil || len(link.Code) != 8 ||
		link.DeepLink != "https://t.me/LinearBitsJobsBot?start="+link.Code {
		t.Fatalf("link code = %d %s", rec.Code, rec.Body)
	}

	start := `{"message":{"chat":{"id":987654321,"type":"private"},"text":"/start ` + strings.ToLower(link.Code) + `"}}`
	if rec = call(http.MethodPost, "/api/telegram/webhook", start, map[string]string{"X-Telegram-Bot-Api-Secret-Token": "wrong"}); rec.Code != http.StatusUnauthorized {
		t.Fatalf("bad secret = %d", rec.Code)
	}
	if rec = call(http.MethodPost, "/api/telegram/webhook", start, secret); rec.Code != http.StatusOK {
		t.Fatalf("start = %d", rec.Code)
	}
	if msg := bot.last(); msg == nil || !strings.Contains(msg["text"].(string), "Linked") || msg["chat_id"].(float64) != chatID {
		t.Fatalf("link reply = %+v", msg)
	}
	if rec = call(http.MethodGet, "/api/jobs/telegram", "", nil); !strings.Contains(rec.Body.String(), `"linked":true`) {
		t.Fatalf("after link = %s", rec.Body)
	}
	// The code is single use.
	_ = call(http.MethodPost, "/api/telegram/webhook", strings.Replace(start, "987654321", "111", 1), secret)
	if msg := bot.last(); !strings.Contains(msg["text"].(string), "unknown or expired") {
		t.Fatalf("reused code = %+v", msg)
	}

	// Decline from a button removes the match; someone else's chat cannot.
	// A match is a saved board job AI Apply never ran for, so the seed tracks one.
	var appID string
	pool := h.repo.(*Repository).db.Pool()
	companyID, jobID := uuid.NewString(), uuid.NewString()
	if _, err := pool.Exec(context.Background(), `
insert into jobs.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Globex', $2, 'manual', '')`, companyID, "globex-"+companyID[:8]); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from jobs.jobtrace_jobs where company_id = $1::uuid`, companyID)
		_, _ = pool.Exec(bg, `delete from jobs.jobtrace_companies where id = $1::uuid`, companyID)
	}()
	if _, err := pool.Exec(context.Background(), `
insert into jobs.jobtrace_jobs (id, company_id, external_id, title, role_category)
values ($1::uuid, $2::uuid, 'telegram-match', 'Platform Engineer', 'backend')`, jobID, companyID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(context.Background(), `insert into jobs.jobtrace_applications (profile_id, job_id, status, job_title, job_company)
		values ($1::uuid, $2::uuid, 'saved', 'Platform Engineer', 'Globex') returning id::text`, profileID, jobID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	callback := func(chat, data string) string {
		body := `{"callback_query":{"id":"cb1","data":"` + data + `","message":{"chat":{"id":` + chat + `}}}}`
		if rec := call(http.MethodPost, "/api/telegram/webhook", body, secret); rec.Code != http.StatusOK {
			t.Fatalf("callback = %d", rec.Code)
		}
		msg := bot.last()
		if msg["_method"] != "answerCallbackQuery" {
			t.Fatalf("callback answer = %+v", msg)
		}
		return msg["text"].(string)
	}
	if text := callback("555", "d:"+appID); !strings.Contains(text, "isn't linked") {
		t.Fatalf("stranger = %q", text)
	}
	if text := callback("987654321", "d:"+appID); !strings.HasPrefix(text, "Declined") {
		t.Fatalf("decline = %q", text)
	}
	var left int
	_ = pool.QueryRow(context.Background(), `select count(*) from jobs.jobtrace_applications where id = $1::uuid`, appID).Scan(&left)
	if left != 0 {
		t.Fatal("declined match still listed")
	}

	// The summary runs once a day at the chosen hour.
	if rec = call(http.MethodPatch, "/api/jobs/telegram", `{"summaryHour":24}`, nil); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad hour = %d", rec.Code)
	}
	if rec = call(http.MethodPatch, "/api/jobs/telegram", `{"summaryHour":6}`, nil); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"summaryHour":6`) {
		t.Fatalf("hour = %d %s", rec.Code, rec.Body)
	}
	before := len(bot.sent)
	now := time.Date(2026, 11, 15, 6, 20, 0, 0, time.UTC)
	RunTelegramSummaries(context.Background(), h, telegramFromEnv(), h.repo.(telegramStore), now)
	RunTelegramSummaries(context.Background(), h, telegramFromEnv(), h.repo.(telegramStore), now)
	if len(bot.sent) != before+1 || !strings.Contains(bot.last()["text"].(string), "summary") {
		t.Fatalf("summaries sent = %d, last %+v", len(bot.sent)-before, bot.last())
	}

	// /stop unlinks the chat.
	_ = call(http.MethodPost, "/api/telegram/webhook", `{"message":{"chat":{"id":987654321,"type":"private"},"text":"/stop"}}`, secret)
	if rec = call(http.MethodGet, "/api/jobs/telegram", "", nil); !strings.Contains(rec.Body.String(), `"linked":false`) {
		t.Fatalf("after stop = %s", rec.Body)
	}
}

func TestMailExportEscapesFormulas(t *testing.T) {
	mux, h, profileID, cleanup := newConnectedAppsMux(t)
	defer cleanup()
	pool := h.repo.(*Repository).db.Pool()
	ctx := context.Background()
	var threadID string
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_email_threads (profile_id, subject, counterpart)
		values ($1::uuid, 'Interview', 'hr@globex.test') returning id::text`, profileID).Scan(&threadID); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into jobs.jobtrace_email_messages (thread_id, profile_id, direction, from_address, to_addresses, subject, body_text)
		values ($1::uuid, $2::uuid, 'inbound', 'hr@globex.test', '{me@careers.test}', '=HYPERLINK("x")', 'See you Tuesday')`, threadID, profileID); err != nil {
		t.Fatal(err)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/mail/export", nil))
	if rec.Code != http.StatusOK || !strings.HasPrefix(rec.Header().Get("Content-Type"), "text/csv") {
		t.Fatalf("export = %d %s", rec.Code, rec.Body)
	}
	rows, err := csv.NewReader(rec.Body).ReadAll()
	if err != nil || len(rows) != 2 {
		t.Fatalf("rows = %v %v", rows, err)
	}
	if rows[1][2] != "hr@globex.test" || rows[1][4] != `'=HYPERLINK("x")` || rows[1][9] != "See you Tuesday" {
		t.Fatalf("row = %q", rows[1])
	}
}
