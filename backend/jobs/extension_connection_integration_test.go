//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func mintTestConnection(t *testing.T, repo *Repository, profileID, name string) (string, ExtensionDevice) {
	t.Helper()
	token, prefix, err := newExtensionToken()
	if err != nil {
		t.Fatal(err)
	}
	device, err := repo.CreateExtensionDevice(context.Background(), profileID, name, extensionTokenHash(token), prefix, legacyExtensionScopes, time.Now().Add(extensionTokenLifetime))
	if err != nil {
		t.Fatal(err)
	}
	return token, device
}

func pairingTestRequest(method, path, body string) *http.Request {
	return httptest.NewRequest(method, path, strings.NewReader(body))
}

func TestExtensionConnectionMigrationPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	for _, col := range []struct{ table, column string }{
		{"jobtrace_extension_tokens", "client_version"},
		{"jobtrace_extension_tokens", "client_build"},
		{"jobtrace_extension_tokens", "rotated_at"},
		{"jobtrace_extension_tokens", "replaced_by"},
		{"jobtrace_extension_pairing_codes", "code_hash"},
		{"jobtrace_applications", "last_extension_token_id"},
		{"jobtrace_application_events", "extension_token_id"},
	} {
		var found bool
		if err := db.Pool().QueryRow(ctx, `select exists (select 1 from information_schema.columns
			where table_schema = 'linear_job' and table_name = $1 and column_name = $2)`, col.table, col.column).Scan(&found); err != nil || !found {
			t.Fatalf("%s.%s missing: %v", col.table, col.column, err)
		}
	}
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	_, device := mintTestConnection(t, repo, profileID, "Check")
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_extension_tokens set client_build = 'nightly' where id = $1::uuid`, device.ID); err == nil {
		t.Fatal("client_build accepted an unknown build")
	}
}

func TestInspectExtensionTokenStatesPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	token, device := mintTestConnection(t, repo, profileID, "Laptop")

	conn, state, err := repo.InspectExtensionToken(ctx, extensionTokenHash(token), extensionClient{Version: "0.9.0", Build: "store"})
	if err != nil || state != extensionTokenActive || conn.ID != device.ID || conn.ProfileID != profileID || conn.Name != "Laptop" || conn.Rotated {
		t.Fatalf("active: %+v %v %v", conn, state, err)
	}
	devices, err := repo.ListExtensionDevices(ctx, profileID)
	if err != nil || len(devices) != 1 || devices[0].ClientVersion != "0.9.0" || devices[0].ClientBuild != "store" || devices[0].LastUsedAt == nil {
		t.Fatalf("devices after use: %+v %v", devices, err)
	}
	if _, _, err := repo.InspectExtensionToken(ctx, extensionTokenHash(token), extensionClient{Version: "0.9.1"}); err != nil {
		t.Fatal(err)
	}
	if devices, _ = repo.ListExtensionDevices(ctx, profileID); devices[0].ClientVersion != "0.9.1" || devices[0].ClientBuild != "store" {
		t.Fatalf("a version change was not recorded: %+v", devices[0])
	}

	if _, state, _ := repo.InspectExtensionToken(ctx, extensionTokenHash("ljx_unknown"), extensionClient{}); state != extensionTokenUnknown {
		t.Fatalf("unknown token state = %v", state)
	}
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_extension_tokens set expires_at = now() - interval '1 second' where id = $1::uuid`, device.ID); err != nil {
		t.Fatal(err)
	}
	if _, state, _ := repo.InspectExtensionToken(ctx, extensionTokenHash(token), extensionClient{}); state != extensionTokenExpired {
		t.Fatalf("expired token state = %v", state)
	}
	if _, err := repo.RevokeExtensionDevice(ctx, profileID, device.ID); err != nil {
		t.Fatal(err)
	}
	if _, state, _ := repo.InspectExtensionToken(ctx, extensionTokenHash(token), extensionClient{}); state != extensionTokenRevoked {
		t.Fatalf("revoked token state = %v", state)
	}
	other, _ := mintTestConnection(t, repo, profileID, "Other")
	if _, err := db.Pool().Exec(ctx, `update public.profiles set account_status = 'suspended' where id = $1::uuid`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, state, _ := repo.InspectExtensionToken(ctx, extensionTokenHash(other), extensionClient{}); state != extensionTokenRevoked {
		t.Fatalf("suspended account token state = %v", state)
	}
}

func TestExtensionTokenCapRevokesTheLeastRecentlyUsedPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	var ids []string
	for i := range maxLiveExtensionTokens {
		_, device := mintTestConnection(t, repo, profileID, fmt.Sprintf("Browser %d", i))
		ids = append(ids, device.ID)
	}
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_extension_tokens
		set last_used_at = now() - make_interval(hours => (100 - position)::int) from (
			select id, row_number() over (order by created_at) as position from linear_job.jobtrace_extension_tokens where profile_id = $1::uuid
		) ordered where ordered.id = jobtrace_extension_tokens.id`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_extension_tokens set last_used_at = now() where id = $1::uuid`, ids[0]); err != nil {
		t.Fatal(err)
	}
	_, newest := mintTestConnection(t, repo, profileID, "Browser 11")
	devices, err := repo.ListExtensionDevices(ctx, profileID)
	if err != nil || len(devices) != maxLiveExtensionTokens {
		t.Fatalf("live devices = %d, %v", len(devices), err)
	}
	live := make([]string, 0, len(devices))
	for _, d := range devices {
		live = append(live, d.ID)
	}
	if slices.Contains(live, ids[1]) || !slices.Contains(live, ids[0]) || !slices.Contains(live, newest.ID) {
		t.Fatalf("evicted the wrong token: live %v, oldest-used %s", live, ids[1])
	}

	var wg sync.WaitGroup
	for i := range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			token, prefix, _ := newExtensionToken()
			if _, err := repo.CreateExtensionDevice(ctx, profileID, fmt.Sprintf("Race %d", i), extensionTokenHash(token), prefix, legacyExtensionScopes, time.Now().Add(time.Hour)); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	var count int
	if err := db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_extension_tokens
		where profile_id = $1::uuid and revoked_at is null and rotated_at is null and expires_at > now()`, profileID).Scan(&count); err != nil || count != maxLiveExtensionTokens {
		t.Fatalf("live tokens after concurrent mints = %d, %v", count, err)
	}
}

func TestExtensionTokenRotationGracePostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	oldToken, old := mintTestConnection(t, repo, profileID, "Rotating")
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_extension_tokens set scopes = $2, client_build = 'store' where id = $1::uuid`, old.ID, []string{scopeApplicationsRead, scopeVaultRead}); err != nil {
		t.Fatal(err)
	}
	newToken, prefix, _ := newExtensionToken()
	rotated, err := repo.RotateExtensionToken(ctx, profileID, old.ID, extensionTokenHash(newToken), prefix, time.Now().Add(extensionTokenLifetime), extensionRotationGrace)
	if err != nil {
		t.Fatal(err)
	}
	if rotated.ID == old.ID || rotated.Name != "Rotating" || !slices.Equal(rotated.Scopes, []string{scopeApplicationsRead, scopeVaultRead}) || rotated.ClientBuild != "store" {
		t.Fatalf("rotated = %+v", rotated)
	}
	conn, state, err := repo.InspectExtensionToken(ctx, extensionTokenHash(oldToken), extensionClient{})
	if err != nil || state != extensionTokenActive || !conn.Rotated {
		t.Fatalf("old token in grace: %+v %v %v", conn, state, err)
	}
	var graceSeconds float64
	var replacedBy string
	if err := db.Pool().QueryRow(ctx, `select extract(epoch from expires_at - now())::float8, replaced_by::text
		from linear_job.jobtrace_extension_tokens where id = $1::uuid`, old.ID).Scan(&graceSeconds, &replacedBy); err != nil {
		t.Fatal(err)
	}
	if graceLeft := time.Duration(graceSeconds * float64(time.Second)); graceLeft <= 9*time.Minute || graceLeft > 10*time.Minute || replacedBy != rotated.ID {
		t.Fatalf("grace = %s replaced_by = %s", graceLeft, replacedBy)
	}
	devices, _ := repo.ListExtensionDevices(ctx, profileID)
	if len(devices) != 1 || devices[0].ID != rotated.ID {
		t.Fatalf("device list shows the rotated token: %+v", devices)
	}
	if _, _, err := repo.InspectExtensionToken(ctx, extensionTokenHash(newToken), extensionClient{}); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.RotateExtensionToken(ctx, profileID, old.ID, extensionTokenHash("ljx_x"), "ljx_x", time.Now().Add(time.Hour), extensionRotationGrace); !errors.Is(err, errExtensionTokenRotated) {
		t.Fatalf("second rotation of the old token once its replacement is in use: %v", err)
	}
	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_extension_tokens set expires_at = now() - interval '1 second' where id = $1::uuid`, old.ID); err != nil {
		t.Fatal(err)
	}
	if _, state, _ := repo.InspectExtensionToken(ctx, extensionTokenHash(oldToken), extensionClient{}); state != extensionTokenExpired {
		t.Fatalf("old token after grace = %v", state)
	}

	again, prefix2, _ := newExtensionToken()
	second, err := repo.RotateExtensionToken(ctx, profileID, rotated.ID, extensionTokenHash(again), prefix2, time.Now().Add(time.Hour), extensionRotationGrace)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := repo.RevokeExtensionDevice(ctx, profileID, second.ID); err != nil || !ok {
		t.Fatalf("revoke: %v %v", ok, err)
	}
	if _, state, _ := repo.InspectExtensionToken(ctx, extensionTokenHash(newToken), extensionClient{}); state != extensionTokenRevoked {
		t.Fatalf("revoking a token left its predecessor in grace: %v", state)
	}
	if _, err := repo.RotateExtensionToken(ctx, profileID, second.ID, extensionTokenHash("ljx_y"), "ljx_y", time.Now().Add(time.Hour), extensionRotationGrace); !errors.Is(err, errExtensionTokenGone) {
		t.Fatalf("rotating a revoked token: %v", err)
	}
}

func TestRevokeOtherExtensionDevicesPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	otherProfile := syncTestProfile(t, repo)
	_, keep := mintTestConnection(t, repo, profileID, "Keep")
	mintTestConnection(t, repo, profileID, "Drop 1")
	_, drop2 := mintTestConnection(t, repo, profileID, "Drop 2")
	newToken, prefix, _ := newExtensionToken()
	if _, err := repo.RotateExtensionToken(ctx, profileID, drop2.ID, extensionTokenHash(newToken), prefix, time.Now().Add(time.Hour), extensionRotationGrace); err != nil {
		t.Fatal(err)
	}
	_, foreign := mintTestConnection(t, repo, otherProfile, "Foreign")

	if n, found, err := repo.RevokeOtherExtensionDevices(ctx, profileID, foreign.ID); err != nil || found || n != 0 {
		t.Fatalf("foreign keepId: %d %v %v", n, found, err)
	}
	n, found, err := repo.RevokeOtherExtensionDevices(ctx, profileID, keep.ID)
	if err != nil || !found || n != 2 {
		t.Fatalf("revoked %d found %v err %v", n, found, err)
	}
	devices, _ := repo.ListExtensionDevices(ctx, profileID)
	if len(devices) != 1 || devices[0].ID != keep.ID {
		t.Fatalf("devices = %+v", devices)
	}
	var live int
	_ = db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_extension_tokens where profile_id = $1::uuid and revoked_at is null`, profileID).Scan(&live)
	if live != 1 {
		t.Fatalf("%d unrevoked rows, want 1 (the rotated predecessor too)", live)
	}
	if others, _ := repo.ListExtensionDevices(ctx, otherProfile); len(others) != 1 {
		t.Fatalf("another account lost its connection: %+v", others)
	}
}

func TestExtensionPairingCodeIsSingleUsePostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	if _, err := db.Pool().Exec(ctx, `update public.profiles set is_anonymous = false where id = $1::uuid`, profileID); err != nil {
		t.Fatal(err)
	}
	code, _ := newPairingCode()
	scopes := []string{scopeApplicationsRead, scopeApplicationsWrite}
	if err := repo.CreateExtensionPairingCode(ctx, profileID, pairingCodeHash(code), "Pair test", scopes, time.Now().Add(pairingCodeTTL)); err != nil {
		t.Fatal(err)
	}
	var stored int
	_ = db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_extension_pairing_codes where code_hash = $1 or code_hash = $2`, code, pairingCodeHash(code)).Scan(&stored)
	if stored != 1 {
		t.Fatalf("pairing rows = %d", stored)
	}
	var plain int
	_ = db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_extension_pairing_codes where code_hash = $1`, code).Scan(&plain)
	if plain != 0 {
		t.Fatal("the code was stored in plain text")
	}

	type result struct {
		device ExtensionDevice
		owner  string
		ok     bool
		err    error
	}
	results := make(chan result, 5)
	var wg sync.WaitGroup
	for range 5 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			token, prefix, _ := newExtensionToken()
			d, owner, ok, err := repo.RedeemExtensionPairingCode(ctx, pairingCodeHash(code), "", extensionTokenHash(token), prefix, extensionClient{Version: "0.9.0", Build: "dev"}, time.Now().Add(time.Hour))
			results <- result{d, owner, ok, err}
		}()
	}
	wg.Wait()
	close(results)
	winners := 0
	for r := range results {
		if r.err != nil {
			t.Fatal(r.err)
		}
		if r.ok {
			winners++
			if r.owner != profileID || r.device.Name != "Pair test" || !slices.Equal(r.device.Scopes, scopes) || r.device.ClientBuild != "dev" {
				t.Fatalf("redeemed = %+v owner %s", r.device, r.owner)
			}
		}
	}
	if winners != 1 {
		t.Fatalf("%d redeems succeeded", winners)
	}

	expired, _ := newPairingCode()
	if err := repo.CreateExtensionPairingCode(ctx, profileID, pairingCodeHash(expired), "", scopes, time.Now().Add(-time.Second)); err != nil {
		t.Fatal(err)
	}
	if _, _, ok, err := repo.RedeemExtensionPairingCode(ctx, pairingCodeHash(expired), "Named", extensionTokenHash("ljx_e"), "ljx_e", extensionClient{}, time.Now().Add(time.Hour)); ok || err != nil {
		t.Fatalf("expired code redeemed: %v %v", ok, err)
	}
	named, _ := newPairingCode()
	_ = repo.CreateExtensionPairingCode(ctx, profileID, pairingCodeHash(named), "", scopes, time.Now().Add(pairingCodeTTL))
	if d, _, ok, err := repo.RedeemExtensionPairingCode(ctx, pairingCodeHash(named), "", extensionTokenHash("ljx_n"), "ljx_n", extensionClient{}, time.Now().Add(time.Hour)); !ok || err != nil || d.Name != defaultExtensionDeviceName {
		t.Fatalf("unnamed code: %+v %v %v", d, ok, err)
	}
	if _, err := db.Pool().Exec(ctx, `update public.profiles set account_status = 'suspended' where id = $1::uuid`, profileID); err != nil {
		t.Fatal(err)
	}
	suspended, _ := newPairingCode()
	_ = repo.CreateExtensionPairingCode(ctx, profileID, pairingCodeHash(suspended), "", scopes, time.Now().Add(pairingCodeTTL))
	if _, _, ok, _ := repo.RedeemExtensionPairingCode(ctx, pairingCodeHash(suspended), "", extensionTokenHash("ljx_s"), "ljx_s", extensionClient{}, time.Now().Add(time.Hour)); ok {
		t.Fatal("a suspended account's code was redeemed")
	}
}

func TestPairingCodeRedeemEndToEndPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	if _, err := db.Pool().Exec(context.Background(), `update public.profiles set is_anonymous = false where id = $1::uuid`, profileID); err != nil {
		t.Fatal(err)
	}
	h := newTestHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID, Email: "pair@example.test", PlanID: "pro", SubscriptionStatus: "active"}}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	h.RegisterExtensionConnection(mux, mux)
	res := serve(mux, pairingTestRequest(http.MethodPost, "/api/extension/v1/pairing-codes", `{"name":"E2E"}`))
	minted := decodeJSONAs[map[string]string](t, res)
	if res.Code != http.StatusCreated {
		t.Fatalf("mint: %d %v", res.Code, minted)
	}
	res = serve(mux, pairingTestRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", `{"code":"`+strings.ToLower(minted["code"])+`"}`))
	redeemed := decodeJSONAs[map[string]any](t, res)
	token, _ := redeemed["token"].(string)
	if res.Code != http.StatusCreated || !strings.HasPrefix(token, "ljx_") {
		t.Fatalf("redeem: %d %v", res.Code, redeemed)
	}
	req := pairingTestRequest(http.MethodGet, "/api/extension/v1/bootstrap", "")
	req.Header.Set("Authorization", "Bearer "+token)
	if res := serve(mux, req); res.Code != http.StatusOK {
		t.Fatalf("bootstrap with the redeemed token: %d %s", res.Code, res.Body.String())
	}
	res = serve(mux, pairingTestRequest(http.MethodPost, "/api/extension/v1/tokens/redeem", `{"code":"`+minted["code"]+`"}`))
	if body := decodeJSONAs[map[string]string](t, res); res.Code != http.StatusBadRequest || body["code"] != "pairing_code_invalid" {
		t.Fatalf("second redeem: %d %v", res.Code, body)
	}
}

func TestExtensionCaptureAttachesToTheOpenedApplicationPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	otherProfile := syncTestProfile(t, repo)
	token, device := mintTestConnection(t, repo, profileID, "Handoff")
	appID, foreignID := uuid.NewString(), uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_applications (id, profile_id, status, job_title, job_company, source_url)
		values ($1::uuid, $2::uuid, 'saved', 'Platform Engineer', 'Acme', 'https://linear.example/jobs/1'),
		       ($3::uuid, $4::uuid, 'saved', 'Foreign', 'Other', '')`, appID, profileID, foreignID, otherProfile); err != nil {
		t.Fatal(err)
	}
	h := newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	ats := "https://boards.greenhouse.io/acme/jobs/" + appID[:8]
	code, body := syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, map[string]any{
		"url": ats, "title": "Platform Engineer", "company": "Acme", "status": "applied", "applicationId": appID, "clientEventId": "handoff-1",
	})
	if code != http.StatusOK || body["matchedBy"] != "applicationId" || body["created"] != false {
		t.Fatalf("attach: %d %v", code, body)
	}
	app, _ := repo.GetApplication(ctx, appID, profileID)
	if app == nil || app.Status != "applied" || !strings.HasPrefix(app.CanonicalURL, "https://boards.greenhouse.io/acme/jobs/") ||
		app.SourceURL != "https://linear.example/jobs/1" || len(app.SeenOn) != 1 || app.SeenOn[0].Site != "boards.greenhouse.io" {
		t.Fatalf("attached application = %+v", app)
	}
	var count int
	_ = db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_applications where profile_id = $1::uuid`, profileID).Scan(&count)
	if count != 1 {
		t.Fatalf("attach created a new application: %d rows", count)
	}
	var writer, eventToken *string
	_ = db.Pool().QueryRow(ctx, `select last_extension_token_id::text from linear_job.jobtrace_applications where id = $1::uuid`, appID).Scan(&writer)
	_ = db.Pool().QueryRow(ctx, `select extension_token_id::text from linear_job.jobtrace_application_events
		where application_id = $1::uuid and kind = 'stage_change' and to_status = 'applied'`, appID).Scan(&eventToken)
	if writer == nil || *writer != device.ID || eventToken == nil || *eventToken != device.ID {
		t.Fatalf("attribution: writer %v event %v, want %s", writer, eventToken, device.ID)
	}

	code, body = syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, map[string]any{
		"url": ats, "applicationId": appID, "clientEventId": "handoff-1",
	})
	if code != http.StatusOK || body["matchedBy"] != "clientEventId" {
		t.Fatalf("repeated handoff event: %d %v", code, body)
	}

	foreignURL := "https://jobs.lever.co/other/" + foreignID[:8]
	code, body = syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, map[string]any{
		"url": foreignURL, "title": "Other role", "company": "Other", "applicationId": foreignID,
	})
	if code != http.StatusOK || body["created"] != true {
		t.Fatalf("foreign applicationId: %d %v", code, body)
	}
	foreign, _ := repo.GetApplication(ctx, foreignID, otherProfile)
	if foreign == nil || foreign.SourceURL != "" || foreign.Status != "saved" {
		t.Fatalf("foreign application changed: %+v", foreign)
	}
}

func TestApplicantVaultFieldsPatchPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	if err := repo.SetApplicantProfileExtra(ctx, profileID, map[string]string{"activeResumeId": "keep"}, nil); err != nil {
		t.Fatal(err)
	}
	h := newTestHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID, Email: "vault@example.test", PlanID: "pro", SubscriptionStatus: "active"}}, nil, nil, nil, nil)
	code, body := syncTestCall(t, h, http.MethodPut, "/api/jobs/applicant-profile", "", map[string]any{
		"fullName": "Ada Lovelace", "firstName": "Ada", "lastName": "Lovelace", "noticePeriod": "2 weeks",
		"languages":      []map[string]string{{"language": "French", "proficiency": "Fluent"}},
		"certifications": []map[string]any{{"name": "CKA", "issuer": "CNCF", "year": 2023}},
	})
	if code != http.StatusOK {
		t.Fatalf("vault PUT: %d %v", code, body)
	}
	code, body = syncTestCall(t, h, http.MethodPut, "/api/jobs/applicant-profile", "", map[string]any{
		"preferredName": "Countess", "extra": map[string]any{"firstName": "Stale", "custom": true},
	})
	if code != http.StatusOK {
		t.Fatalf("second PUT: %d %v", code, body)
	}
	stored, err := repo.GetApplicantProfile(ctx, profileID)
	if err != nil || stored == nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(stored)
	var out map[string]json.RawMessage
	_ = json.Unmarshal(encoded, &out)
	for key, want := range map[string]string{
		"firstName": `"Ada"`, "lastName": `"Lovelace"`, "preferredName": `"Countess"`, "noticePeriod": `"2 weeks"`,
		"languages":      `[{"language":"French","proficiency":"Fluent"}]`,
		"certifications": `[{"name":"CKA","issuer":"CNCF","year":"2023"}]`,
		"fullName":       `"Ada Lovelace"`,
	} {
		if string(out[key]) != want {
			t.Errorf("%s = %s, want %s", key, out[key], want)
		}
	}
	var extra map[string]any
	_ = json.Unmarshal(stored.Extra, &extra)
	if extra["activeResumeId"] != "keep" || extra["custom"] != true || extra["firstName"] != "Ada" {
		t.Fatalf("stored extra = %s", stored.Extra)
	}
}

// racingProfileRepo saves the member's own edits right after enrichment first
// reads the profile, as a PUT racing the detached enrichment job would.
type racingProfileRepo struct {
	*Repository
	once sync.Once
	race func()
}

func (r *racingProfileRepo) GetApplicantProfile(ctx context.Context, profileID string) (*ApplicantProfile, error) {
	out, err := r.Repository.GetApplicantProfile(ctx, profileID)
	r.once.Do(r.race)
	return out, err
}

func TestResumeEnrichmentKeepsConcurrentWritesPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	if _, err := repo.PatchApplyPreferences(ctx, profileID, ApplyPreferences{JobTypes: []string{"contract"}}, []string{"jobTypes"}); err != nil {
		t.Fatal(err)
	}
	racing := &racingProfileRepo{Repository: repo}
	racing.race = func() {
		if _, err := repo.PatchApplicantProfile(ctx, profileID, ApplicantProfile{FullName: "Typed meanwhile", FirstName: "Typed"}, []string{"fullName", "firstName"}); err != nil {
			t.Error(err)
		}
		if err := repo.SetApplicantProfileExtra(ctx, profileID, map[string]string{"activeResumeId": "picked-meanwhile"}, nil); err != nil {
			t.Error(err)
		}
		if _, err := repo.PatchApplyPreferences(ctx, profileID, ApplyPreferences{Titles: []string{"Saved meanwhile"}}, []string{"titles"}); err != nil {
			t.Error(err)
		}
	}
	h := newTestHandler(racing, fakeAuth{p: &profile.Profile{ID: profileID, PlanID: "pro", SubscriptionStatus: "active"}}, nil, nil, nil, nil)
	saved, res, err := h.EnrichFromResumeMapping(ctx, profileID, uuid.NewString(), sampleEnrichmentMapping, ResumeEnrichmentOptions{IncludePreferences: true})
	if err != nil {
		t.Fatal(err)
	}
	if saved.FullName != "Typed meanwhile" || saved.Email != "ada@example.com" || slices.Contains(res.ProfileFieldsFilled, "fullName") {
		t.Fatalf("profile = %+v filled %v", saved, res.ProfileFieldsFilled)
	}
	var extra map[string]json.RawMessage
	_ = json.Unmarshal(saved.Extra, &extra)
	if string(extra["firstName"]) != `"Typed"` || string(extra["activeResumeId"]) != `"picked-meanwhile"` || extra[resumeEnrichmentExtraKey] == nil {
		t.Fatalf("extra = %s", saved.Extra)
	}
	prefs, err := repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(prefs.Titles, []string{"Saved meanwhile"}) || !slices.Equal(prefs.JobTypes, []string{"contract"}) || len(prefs.Locations) != 1 {
		t.Fatalf("prefs = %+v filled %v", prefs, res.PreferencesFilled)
	}
}
