//go:build integration

package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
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
	if err := db.Pool().QueryRow(ctx, `select id::text, ats_provider, ats_tenant, external_job_id from jobs.jobtrace_applications
		where profile_id = $1::uuid`, profileID).Scan(&holderID, &provider, &tenant, &jobID); err != nil || tenant == "" || jobID == "" {
		t.Fatalf("holder identity %q/%q/%q: %v", provider, tenant, jobID, err)
	}
	opened := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications (id, profile_id, status, job_title, job_company, source_url)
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
	_ = db.Pool().QueryRow(ctx, `select ats_tenant from jobs.jobtrace_applications where id = $1::uuid`, opened).Scan(&openedTenant)
	_ = db.Pool().QueryRow(ctx, `select ats_tenant from jobs.jobtrace_applications where id = $1::uuid`, holderID).Scan(&holderTenant)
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
		if err := db.Pool().QueryRow(ctx, `select exists (select 1 from pg_indexes where schemaname = 'jobs' and indexname = $1)`, name).Scan(&found); err != nil || !found {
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
		if err := db.Pool().QueryRow(ctx, `select expires_at, replaced_by::text from jobs.jobtrace_extension_tokens where id = $1::uuid`, id).Scan(&end, &replacedBy); err != nil {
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

	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_extension_tokens set expires_at = now() - interval '1 second' where id = $1::uuid`, old.ID); err != nil {
		t.Fatal(err)
	}
	if status, _, code := rotate(oldToken); status != http.StatusUnauthorized || code != "connection_expired" {
		t.Fatalf("rotate after the grace = %d %s", status, code)
	}
}

func TestAppliedCaptureLeavesAClosedApplicationsDatePostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	token, _ := mintTestConnection(t, repo, profileID, "Closed")
	h := newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	for i, status := range []string{"rejected", "withdrawn", "interviewing", "saved"} {
		role := map[string]any{
			"url": "https://careers.closed.test/jobs/" + strconv.Itoa(i+1), "title": "Engineer", "company": "Closed " + status, "status": "saved",
		}
		_, body := syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, role)
		app, _ := body["application"].(map[string]any)
		id, _ := app["id"].(string)
		if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications set status = $2 where id = $1::uuid`, id, status); err != nil {
			t.Fatal(err)
		}
		// Once by its link, once handed over by application id.
		for _, attach := range []string{"", id} {
			role["status"], role["applicationId"] = "applied", attach
			if code, body := syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, role); code != http.StatusOK {
				t.Fatalf("%s capture: %d %v", status, code, body)
			}
		}
		got, err := repo.GetApplication(ctx, id, profileID)
		if err != nil || got == nil {
			t.Fatal(err)
		}
		if status == "saved" {
			if got.Status != "applied" || got.AppliedAt == nil {
				t.Fatalf("saved role = %s applied %v, want applied with a date", got.Status, got.AppliedAt)
			}
		} else if got.Status != status || got.AppliedAt != nil {
			t.Fatalf("%s role = %s applied %v, want it untouched", status, got.Status, got.AppliedAt)
		}
	}
}

func TestAIApplyImportKeepsNewerNotesPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	token, _ := mintTestConnection(t, repo, profileID, "Import")
	member := proProfile()
	member.ID = profileID
	h := newTestHandler(repo, fakeAuth{p: member}, nil, personalAIStore{p: member}, nil, nil)
	const role = "https://careers.notes.test/jobs/7"
	importRole := func(notes, observed string) *Application {
		t.Helper()
		code, body := syncTestCall(t, h, http.MethodPost, "/api/extension/v1/ai-apply/import-and-queue", token, map[string]any{
			"url": role, "title": "Engineer", "company": "Notes", "notes": notes, "observedUpdatedAt": observed,
		})
		var id string
		if err := db.Pool().QueryRow(ctx, `select id::text from jobs.jobtrace_applications where profile_id = $1::uuid`, profileID).Scan(&id); err != nil {
			t.Fatalf("import: %d %v: %v", code, body, err)
		}
		app, err := repo.GetApplication(ctx, id, profileID)
		if err != nil || app == nil {
			t.Fatal(err)
		}
		return app
	}
	first := importRole("Written in the panel", "")
	if first.Notes != "Written in the panel" {
		t.Fatalf("new role notes = %q", first.Notes)
	}
	seen := first.UpdatedAt.Format(time.RFC3339Nano)
	if got := importRole("Edited in the panel", seen); got.Notes != "Edited in the panel" {
		t.Fatalf("notes on the version the panel saw = %q", got.Notes)
	}
	newer := "Written on the web since"
	if _, err := repo.UpdateApplication(ctx, first.ID, profileID, ApplicationUpdate{Notes: &newer}); err != nil {
		t.Fatal(err)
	}
	if got := importRole("Old copy", seen); got.Notes != newer {
		t.Fatalf("notes = %q, want the newer web notes kept", got.Notes)
	}
}
