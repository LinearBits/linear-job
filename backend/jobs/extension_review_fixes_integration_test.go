//go:build integration

package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"
)

// A role the member already tracks under one application keeps its job
// identity there when "Apply with Companion" opens another application for it.
func TestCompanionCaptureLeavesAnotherApplicationsJobIdentityPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	token, _ := mintTestConnection(t, repo, profileID, "Handoff")
	h := newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	const role = "https://boards.greenhouse.io/acme/jobs/4012345"
	code, body := syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, map[string]any{
		"url": role, "ats": "greenhouse", "externalJobId": "4012345", "title": "Platform Engineer", "company": "Acme", "status": "applied",
	})
	if code != http.StatusOK {
		t.Fatalf("first capture: %d %v", code, body)
	}
	var holderID, provider, tenant, jobID string
	if err := db.Pool().QueryRow(ctx, `select id::text, ats_provider, ats_tenant, external_job_id from linear_job.jobtrace_applications
		where profile_id = $1::uuid`, profileID).Scan(&holderID, &provider, &tenant, &jobID); err != nil || tenant == "" || jobID == "" {
		t.Fatalf("holder identity %q/%q/%q: %v", provider, tenant, jobID, err)
	}
	opened := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into linear_job.jobtrace_applications (id, profile_id, status, job_title, job_company, source_url)
		values ($1::uuid, $2::uuid, 'saved', 'Platform Engineer', 'Acme', '')`, opened, profileID); err != nil {
		t.Fatal(err)
	}
	code, body = syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, map[string]any{
		"url": role, "ats": "greenhouse", "externalJobId": "4012345", "title": "Platform Engineer", "company": "Acme", "status": "applied",
		"applicationId": opened, "clientEventId": "handoff-identity",
	})
	if code != http.StatusOK || body["matchedBy"] != "applicationId" {
		t.Fatalf("handoff capture: %d %v", code, body)
	}
	app, _ := repo.GetApplication(ctx, opened, profileID)
	if app == nil || app.Status != "applied" {
		t.Fatalf("opened application = %+v", app)
	}
	var openedTenant, holderTenant string
	_ = db.Pool().QueryRow(ctx, `select ats_tenant from linear_job.jobtrace_applications where id = $1::uuid`, opened).Scan(&openedTenant)
	_ = db.Pool().QueryRow(ctx, `select ats_tenant from linear_job.jobtrace_applications where id = $1::uuid`, holderID).Scan(&holderTenant)
	if openedTenant != "" || holderTenant != tenant {
		t.Fatalf("identity moved: opened %q holder %q", openedTenant, holderTenant)
	}
}

func TestDisconnectDuringRotationGraceEndsBothTokensPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	h := newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	h.RegisterExtensionConnection(mux, mux)
	for _, disconnectWithOld := range []bool{true, false} {
		profileID := syncTestProfile(t, repo)
		oldToken, old := mintTestConnection(t, repo, profileID, "Rotating")
		newToken, prefix, _ := newExtensionToken()
		if _, err := repo.RotateExtensionToken(ctx, profileID, old.ID, extensionTokenHash(newToken), prefix, time.Now().Add(extensionTokenLifetime), extensionRotationGrace); err != nil {
			t.Fatal(err)
		}
		caller := newToken
		if disconnectWithOld {
			caller = oldToken
		}
		req := httptest.NewRequest(http.MethodDelete, "/api/extension/v1/tokens/current", nil)
		req.Header.Set("Authorization", "Bearer "+caller)
		if res := serve(mux, req); res.Code != http.StatusNoContent {
			t.Fatalf("disconnect (old=%v) = %d: %s", disconnectWithOld, res.Code, res.Body.String())
		}
		for name, token := range map[string]string{"old": oldToken, "new": newToken} {
			if _, state, err := repo.InspectExtensionToken(ctx, extensionTokenHash(token), extensionClient{}); err != nil || state != extensionTokenRevoked {
				t.Fatalf("disconnect with old=%v left the %s token %v (%v)", disconnectWithOld, name, state, err)
			}
		}
	}
}

func TestExtensionAttributionKeysAreValidatedAndIndexedPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	for _, name := range []string{"jobtrace_applications_last_extension_token_id_fkey", "jobtrace_application_events_extension_token_id_fkey"} {
		var validated bool
		if err := db.Pool().QueryRow(ctx, `select convalidated from pg_constraint where conname = $1`, name).Scan(&validated); err != nil || !validated {
			t.Fatalf("%s validated=%v: %v", name, validated, err)
		}
	}
	for _, name := range []string{"jobtrace_applications_last_extension_token_id_idx", "jobtrace_application_events_extension_token_id_idx"} {
		var found bool
		if err := db.Pool().QueryRow(ctx, `select exists (select 1 from pg_indexes where schemaname = 'linear_job' and indexname = $1)`, name).Scan(&found); err != nil || !found {
			t.Fatalf("%s missing: %v", name, err)
		}
	}
}

// A rotate response lost on the way leaves the browser with only the old
// secret: rotating again within the grace issues another replacement.
func TestRotatingAgainWithinGraceReissuesTheReplacementPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	h := newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	h.RegisterExtensionConnection(mux, mux)
	rotate := func(token string) (int, string, string) {
		req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/tokens/rotate", nil)
		req.Header.Set("Authorization", "Bearer "+token)
		res := serve(mux, req)
		body := decodeJSONAs[map[string]any](t, res)
		issued, _ := body["token"].(string)
		code, _ := body["code"].(string)
		return res.Code, issued, code
	}
	state := func(token string) extensionTokenState {
		_, st, err := repo.InspectExtensionToken(ctx, extensionTokenHash(token), extensionClient{})
		if err != nil {
			t.Fatal(err)
		}
		return st
	}
	graceEnd := func(id string) (end time.Time, replacedBy string) {
		if err := db.Pool().QueryRow(ctx, `select expires_at, replaced_by::text from linear_job.jobtrace_extension_tokens where id = $1::uuid`, id).Scan(&end, &replacedBy); err != nil {
			t.Fatal(err)
		}
		return end, replacedBy
	}

	profileID := syncTestProfile(t, repo)
	oldToken, old := mintTestConnection(t, repo, profileID, "Rotating")
	lostToken, prefix, _ := newExtensionToken()
	lost, err := repo.RotateExtensionToken(ctx, profileID, old.ID, extensionTokenHash(lostToken), prefix, time.Now().Add(extensionTokenLifetime), extensionRotationGrace)
	if err != nil {
		t.Fatal(err)
	}
	firstEnd, _ := graceEnd(old.ID)

	status, retried, _ := rotate(oldToken)
	if status != http.StatusCreated || retried == "" || retried == lostToken {
		t.Fatalf("rotate again in grace = %d", status)
	}
	end, replacedBy := graceEnd(old.ID)
	if !end.Equal(firstEnd) || replacedBy == lost.ID {
		t.Fatalf("grace end %s (first %s), replaced_by %s (lost %s)", end, firstEnd, replacedBy, lost.ID)
	}
	if state(lostToken) != extensionTokenRevoked || state(oldToken) != extensionTokenActive {
		t.Fatal("the lost replacement survived or the old token lost its grace")
	}
	if state(retried) != extensionTokenActive {
		t.Fatal("the reissued replacement does not work")
	}

	if status, _, code := rotate(oldToken); status != http.StatusConflict || code != "already_rotated" {
		t.Fatalf("rotate after the replacement was used = %d %s", status, code)
	}
	if state(retried) != extensionTokenActive {
		t.Fatal("a replacement in use was revoked")
	}

	if _, err := db.Pool().Exec(ctx, `update linear_job.jobtrace_extension_tokens set expires_at = now() - interval '1 second' where id = $1::uuid`, old.ID); err != nil {
		t.Fatal(err)
	}
	if status, _, code := rotate(oldToken); status != http.StatusUnauthorized || code != "connection_expired" {
		t.Fatalf("rotate after the grace = %d %s", status, code)
	}
}
