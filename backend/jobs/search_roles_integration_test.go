package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"
)

func TestSearchRolesSplitPreferencesAndTagApplications(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_, _ = pool.Exec(context.Background(), `delete from public.profiles where id = $1::uuid`, profileID)
	}()
	repo := NewRepository(db)
	p := &profile.Profile{ID: profileID, IsAdmin: true}
	h := NewHandler(repo, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	call := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, bytes.NewBufferString(body)))
		return rec
	}

	// The main search is the shared preferences.
	if rec := call(http.MethodPut, "/api/jobs/apply-preferences", `{"titles":["Backend Engineer"],"remotePref":"any","matchFloor":70,"dailyCap":8,
		"locationPrefs":[{"name":"Austin","modes":["hybrid"]}],"minSalary":150000,"salaryCurrency":"USD","jobTypes":["full_time"]}`); rec.Code != http.StatusOK {
		t.Fatalf("main prefs = %d %s", rec.Code, rec.Body)
	}
	var listed struct {
		Roles []SearchRole `json:"roles"`
	}
	rec := call(http.MethodGet, "/api/jobs/roles", "")
	if json.Unmarshal(rec.Body.Bytes(), &listed) != nil || len(listed.Roles) != 1 || !listed.Roles[0].IsDefault ||
		listed.Roles[0].Name != "Main search" || listed.Roles[0].Targeting.MatchFloor != 70 {
		t.Fatalf("roles = %s", rec.Body)
	}
	mainID := listed.Roles[0].ID

	// A second role copies places and pay, not titles or job types.
	rec = call(http.MethodPost, "/api/jobs/roles", `{"name":"Data engineer","titles":["Data Engineer"],"copyFrom":"`+mainID+`","copy":["places","pay"]}`)
	var created struct {
		Role SearchRole `json:"role"`
	}
	if rec.Code != http.StatusCreated || json.Unmarshal(rec.Body.Bytes(), &created) != nil {
		t.Fatalf("create = %d %s", rec.Code, rec.Body)
	}
	data := created.Role
	if data.IsDefault || len(data.Targeting.Titles) != 1 || data.Targeting.Titles[0] != "Data Engineer" ||
		len(data.Targeting.LocationPrefs) != 1 || data.Targeting.MinSalary == nil || *data.Targeting.MinSalary != 150000 ||
		len(data.Targeting.JobTypes) != 0 || data.Targeting.MatchFloor != 60 {
		t.Fatalf("copied role = %+v", data.Targeting)
	}
	if rec = call(http.MethodPost, "/api/jobs/roles", `{"name":"data ENGINEER"}`); rec.Code != http.StatusConflict {
		t.Fatalf("duplicate name = %d", rec.Code)
	}

	// Saving the role's preferences keeps its targeting on the role and only
	// the shared settings on the shared row.
	rec = call(http.MethodPut, "/api/jobs/apply-preferences?roleId="+data.ID, `{"titles":["Data Engineer","Analytics Engineer"],"remotePref":"remote",
		"matchFloor":55,"dailyCap":12,"sources":[],"excludedCompanies":["Initech"],"autopilotEnabled":false}`)
	var savedRole struct {
		Preferences ApplyPreferences `json:"preferences"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &savedRole) != nil ||
		len(savedRole.Preferences.Titles) != 2 || savedRole.Preferences.RemotePref != "remote" || savedRole.Preferences.DailyCap != 12 {
		t.Fatalf("role prefs = %d %s", rec.Code, rec.Body)
	}
	shared, _ := repo.GetApplyPreferences(ctx, profileID)
	if shared.Titles[0] != "Backend Engineer" || shared.MatchFloor != 70 || shared.DailyCap != 12 || shared.ExcludedCompanies[0] != "Initech" {
		t.Fatalf("shared row = %+v", shared)
	}
	prefs, role, found, err := h.rolePreferences(ctx, profileID, data.ID)
	if err != nil || !found || role == nil || prefs.MatchFloor != 55 || prefs.ExcludedCompanies[0] != "Initech" {
		t.Fatalf("role overlay = %+v %v %v", prefs, found, err)
	}
	if rec = call(http.MethodGet, "/api/jobs/apply-preferences?roleId="+uuid.NewString(), ""); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown role = %d", rec.Code)
	}

	// Every role's titles are exempt from decline learning.
	if titles := h.allTargetTitles(ctx, profileID, shared); len(titles) != 3 {
		t.Fatalf("target titles = %v", titles)
	}

	// The autopilot pass runs the main search first, then the role; paused
	// roles sit out.
	turns := h.autopilotRoles(ctx, profileID, shared, "latest")
	if len(turns) != 2 || !turns[0].role.IsDefault || turns[1].prefs.MatchFloor != 55 {
		t.Fatalf("turns = %+v", turns)
	}
	if rec = call(http.MethodPatch, "/api/jobs/roles/"+data.ID, `{"paused":true,"name":"Data platform"}`); rec.Code != http.StatusOK {
		t.Fatalf("pause = %d %s", rec.Code, rec.Body)
	}
	if turns = h.autopilotRoles(ctx, profileID, shared, "latest"); len(turns) != 1 {
		t.Fatalf("paused role still runs: %+v", turns)
	}

	// An application found by the role is filed under it, once.
	var appID string
	if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_applications (profile_id, status, job_title, job_company)
		values ($1::uuid, 'saved', 'Data Engineer', 'Globex') returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	h.tagApplicationRole(ctx, profileID, appID, &data)
	h.tagApplicationRole(ctx, profileID, appID, &SearchRole{ID: mainID})
	var tagged string
	if err := pool.QueryRow(ctx, `select role_id::text from linear_job.jobtrace_applications where id = $1::uuid`, appID).Scan(&tagged); err != nil || tagged != data.ID {
		t.Fatalf("role tag = %q %v", tagged, err)
	}
	rec = call(http.MethodGet, "/api/jobs/roles", "")
	_ = json.Unmarshal(rec.Body.Bytes(), &listed)
	if len(listed.Roles) != 2 || listed.Roles[1].ApplicationCount != 1 || listed.Roles[1].Name != "Data platform" || !listed.Roles[1].Paused {
		t.Fatalf("roles after tag = %s", rec.Body)
	}

	// The main search cannot be deleted; another role can, and its
	// applications stay.
	if rec = call(http.MethodDelete, "/api/jobs/roles/"+mainID, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("delete main = %d", rec.Code)
	}
	if rec = call(http.MethodDelete, "/api/jobs/roles/"+data.ID, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("delete role = %d", rec.Code)
	}
	var left int
	_ = pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_applications where profile_id = $1::uuid`, profileID).Scan(&left)
	if left != 1 {
		t.Fatalf("applications after role delete = %d", left)
	}
}
