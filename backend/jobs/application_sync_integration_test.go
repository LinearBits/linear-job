//go:build integration

package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func syncTestProfile(t *testing.T, repo *Repository) string {
	t.Helper()
	if repo.profileLookup == nil {
		repo.SetProfileLookup(dbProfileLookup{repo: repo})
	}
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := repo.db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, repo.db.Pool(), profileID)
		_, _ = repo.db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, profileID)
	})
	return profileID
}

func syncTestCall(t *testing.T, h *Handler, method, path, token string, body any) (int, map[string]any) {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(method, path, bytes.NewReader(raw))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	var out map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

// A browser keeps updatedAt to the millisecond; the row keeps microseconds.
// The version check compares both at millisecond precision, in the write's
// transaction, and the 409 carries the current row.
func TestApplicationPatchVersionMillisecondsPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	applicationID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_applications
(id, profile_id, status, job_title, notes, updated_at) values ($1::uuid, $2::uuid, 'applied', 'Role', 'Original', date_trunc('milliseconds', now()) - interval '1 minute' + interval '123 microseconds')`, applicationID, profileID); err != nil {
		t.Fatal(err)
	}
	original, err := repo.GetApplication(ctx, applicationID, profileID)
	if err != nil || original == nil || original.UpdatedAt.Nanosecond()%int(time.Millisecond) == 0 {
		t.Fatalf("seeded row: %+v, %v", original, err)
	}
	seen := original.UpdatedAt.Truncate(time.Millisecond)

	h := newTestHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID, Email: "sync@example.test", PlanID: "pro", SubscriptionStatus: "active"}}, nil, nil, nil, nil)
	path := "/api/jobs/applications/" + applicationID
	code, body := syncTestCall(t, h, http.MethodPatch, path, "", map[string]any{"notes": "Web edit", "expectedUpdatedAt": seen.Format(time.RFC3339Nano)})
	if code != http.StatusOK {
		t.Fatalf("PATCH with the millisecond version: %d %v", code, body)
	}

	code, body = syncTestCall(t, h, http.MethodPatch, path, "", map[string]any{"notes": "Stale edit", "expectedUpdatedAt": seen.Format(time.RFC3339Nano)})
	if code != http.StatusConflict || body["code"] != "conflict" || body["error"] != applicationConflictMessage {
		t.Fatalf("stale PATCH: %d %v", code, body)
	}
	fields, _ := body["fields"].(map[string]any)
	current, _ := fields["application"].(map[string]any)
	if current["notes"] != "Web edit" || current["id"] != applicationID {
		t.Fatalf("conflict application = %v (body = %v)", current, body)
	}
	stored, _ := repo.GetApplication(ctx, applicationID, profileID)
	if stored.Notes != "Web edit" {
		t.Fatalf("stale PATCH wrote notes %q", stored.Notes)
	}

	code, body = syncTestCall(t, h, http.MethodPatch, path, "", map[string]any{"notes": "No version"})
	if code != http.StatusOK {
		t.Fatalf("PATCH without a version: %d %v", code, body)
	}
}

// R3: a queued capture replays notes and lead fields the extension read
// before a web edit, or repeats an event already applied. Neither may
// overwrite what the server has now; the response names what it kept.
func TestExtensionCaptureKeepsNewerServerEditsPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	token := "ljx_sync-" + uuid.NewString()
	if _, err := repo.CreateExtensionDevice(ctx, profileID, "Sync test", extensionTokenHash(token), token[:12], legacyExtensionScopes, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	h := newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	capture := func(fields map[string]any) (int, map[string]any) {
		t.Helper()
		body := map[string]any{"url": "https://jobs.example.com/roles/sync-" + profileID[:8], "title": "Platform Engineer", "company": "Acme"}
		for k, v := range fields {
			body[k] = v
		}
		return syncTestCall(t, h, http.MethodPut, "/api/extension/v1/applications/by-url", token, body)
	}
	application := func(body map[string]any) map[string]any {
		app, _ := body["application"].(map[string]any)
		return app
	}

	code, first := capture(map[string]any{"clientEventId": "evt-1", "notes": "Popup v1", "tags": []string{"first"}})
	if code != http.StatusOK || first["conflicts"] != nil {
		t.Fatalf("first capture: %d %v", code, first)
	}
	appID, _ := application(first)["id"].(string)
	observed, _ := application(first)["updatedAt"].(string)

	webNotes := "Edited on the web"
	if _, err := repo.UpdateApplication(ctx, appID, profileID, ApplicationUpdate{Notes: &webNotes}); err != nil {
		t.Fatal(err)
	}

	code, stale := capture(map[string]any{"clientEventId": "evt-2", "observedUpdatedAt": observed, "notes": "Popup v2", "tags": []string{"second"}, "priority": "high"})
	if code != http.StatusOK {
		t.Fatalf("stale capture: %d %v", code, stale)
	}
	if got, _ := json.Marshal(stale["conflicts"]); string(got) != `["notes","tags","priority"]` {
		t.Fatalf("stale capture conflicts = %s", got)
	}
	if app := application(stale); app["notes"] != webNotes || app["tags"].([]any)[0] != "first" || app["priority"] == "high" {
		t.Fatalf("stale capture overwrote the server: %v", app)
	}

	code, repeat := capture(map[string]any{"clientEventId": "evt-2", "notes": "Popup v2"})
	if code != http.StatusOK || application(repeat)["notes"] != webNotes {
		t.Fatalf("repeated event: %d %v", code, repeat)
	}
	if got, _ := json.Marshal(repeat["conflicts"]); string(got) != `["notes"]` {
		t.Fatalf("repeated event conflicts = %s", got)
	}

	current, _ := application(repeat)["updatedAt"].(string)
	code, fresh := capture(map[string]any{"clientEventId": "evt-3", "observedUpdatedAt": current, "notes": "Popup v3"})
	if code != http.StatusOK || fresh["conflicts"] != nil || application(fresh)["notes"] != "Popup v3" {
		t.Fatalf("current capture: %d %v", code, fresh)
	}
}

// B18: a save that read the profile before another save landed writes only
// its own field, and a save that waits on the row lock reads what the other
// committed.
func TestProfilePatchKeepsConcurrentFieldWritesPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	if _, err := repo.UpsertApplicantProfile(ctx, profileID, ApplicantProfile{FullName: "Ada", Phone: "1", Extra: json.RawMessage(`{"activeResumeId":"r1","note":"keep"}`)}); err != nil {
		t.Fatal(err)
	}

	stale, err := repo.GetApplicantProfile(ctx, profileID)
	if err != nil || stale == nil {
		t.Fatal(err)
	}
	if _, err := repo.PatchApplicantProfile(ctx, profileID, ApplicantProfile{City: "Berlin"}, []string{"city"}); err != nil {
		t.Fatal(err)
	}
	if err := repo.SetApplicantProfileExtra(ctx, profileID, map[string]string{"activeResumeId": "r2"}, nil); err != nil {
		t.Fatal(err)
	}
	stale.Phone = "2"
	stale.Extra = json.RawMessage(`{"activeResumeId":"r1","note":"edited"}`)
	if _, err := repo.PatchApplicantProfile(ctx, profileID, *stale, []string{"phone", "extra"}); err != nil {
		t.Fatal(err)
	}
	got, _ := repo.GetApplicantProfile(ctx, profileID)
	var extra map[string]any
	_ = json.Unmarshal(got.Extra, &extra)
	if got.Phone != "2" || got.City != "Berlin" || got.FullName != "Ada" || extra["activeResumeId"] != "r2" || extra["note"] != "edited" {
		t.Fatalf("stale save lost a field: %+v extra=%v", got, extra)
	}

	tx, err := db.Pool().Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, `select 1 from jobs.jobtrace_applicant_profile where profile_id = $1::uuid for update`, profileID); err != nil {
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, err := repo.PatchApplicantProfile(ctx, profileID, ApplicantProfile{Phone: "3"}, []string{"phone"})
		done <- err
	}()
	select {
	case err := <-done:
		t.Fatalf("patch did not wait for the row lock: %v", err)
	case <-time.After(150 * time.Millisecond):
	}
	if _, err := tx.Exec(ctx, `update jobs.jobtrace_applicant_profile set city = 'Paris' where profile_id = $1::uuid`, profileID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	got, _ = repo.GetApplicantProfile(ctx, profileID)
	if got.Phone != "3" || got.City != "Paris" {
		t.Fatalf("locked patch lost the other write: phone=%q city=%q", got.Phone, got.City)
	}
}

func TestPreferencePatchesOnDifferentFieldsBothLandPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	profileID := syncTestProfile(t, repo)
	if _, err := repo.UpsertApplyPreferences(ctx, profileID, ApplyPreferences{Titles: []string{"SRE"}, RemotePref: "remote", MatchFloor: 70, DailyCap: 5, WeeklyGoal: 10}); err != nil {
		t.Fatal(err)
	}
	for round := 1; round <= 12; round++ {
		goal, running := 10+round, round%2 == 0
		var wg sync.WaitGroup
		errs := make(chan error, 2)
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, err := repo.PatchApplyPreferences(ctx, profileID, ApplyPreferences{WeeklyGoal: goal}, []string{"weeklyGoal"})
			errs <- err
		}()
		go func() {
			defer wg.Done()
			_, err := repo.PatchApplyPreferences(ctx, profileID, ApplyPreferences{AutopilotEnabled: running}, []string{"autopilotEnabled"})
			errs <- err
		}()
		wg.Wait()
		close(errs)
		for err := range errs {
			if err != nil {
				t.Fatal(err)
			}
		}
		got, err := repo.GetApplyPreferences(ctx, profileID)
		if err != nil {
			t.Fatal(err)
		}
		if got.WeeklyGoal != goal || got.AutopilotEnabled != running || got.RemotePref != "remote" || got.MatchFloor != 70 || len(got.Titles) != 1 {
			t.Fatalf("round %d: %+v", round, got)
		}
	}

	fresh := syncTestProfile(t, repo)
	saved, err := repo.PatchApplyPreferences(ctx, fresh, ApplyPreferences{WeeklyGoal: 7}, []string{"weeklyGoal"})
	if err != nil || saved.WeeklyGoal != 7 || saved.DailyCap != 5 || saved.MatchFloor != 60 {
		t.Fatalf("first patch on a new profile: %+v, %v", saved, err)
	}
}
