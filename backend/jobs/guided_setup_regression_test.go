//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestGuidedSetupTargetingPersistsWithoutCatalog(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	pool := db.Pool()
	owner := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, owner)
		_, _ = pool.Exec(ctx, `delete from identity.users where id = $1`, owner)
	})
	repo := NewRepository(db)
	p := &profile.Profile{ID: owner, IsAdmin: true}
	h := NewHandler(repo, fakeAuth{p: p}, kitResumes{}, aiApplyProfiles{p: p}, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	call := func(method, path, body string, want int) []byte {
		t.Helper()
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(method, path, strings.NewReader(body)))
		if res.Code != want {
			t.Fatalf("%s %s status %d: %s", method, path, res.Code, res.Body)
		}
		return res.Body.Bytes()
	}
	call(http.MethodPost, "/api/jobs/launchpad", `{}`, http.StatusNotFound)
	call(http.MethodPut, "/api/jobs/apply-preferences", `{"titles":["Backend Engineer"],"remotePref":"hybrid","experienceLevels":["mid"],"salaryCurrency":"EUR","minSalary":85000}`, 200)
	prefs, err := repo.GetApplyPreferences(ctx, owner)
	if err != nil || prefs.RemotePref != "hybrid" || !containsFold(prefs.ExperienceLevels, "mid") || prefs.SalaryCurrency != "EUR" || prefs.MinSalary == nil || *prefs.MinSalary != 85000 {
		t.Fatalf("hybrid onboarding preferences=%+v err=%v", prefs, err)
	}
	call(http.MethodPut, "/api/jobs/apply-preferences", `{"titles":["Backend Engineer","Data Engineer"],"remotePref":"remote","minSalary":null}`, 200)
	cleared, err := repo.GetApplyPreferences(ctx, owner)
	if err != nil || cleared.MinSalary != nil || cleared.RemotePref != "remote" || len(cleared.Titles) != 2 || cleared.SalaryCurrency != "EUR" {
		t.Fatalf("updated targeting=%+v err=%v", cleared, err)
	}
	call(http.MethodPut, "/api/jobs/apply-preferences", `{"titles":[],"remotePref":"any"}`, 200)
	var role struct{ Role SearchRole }
	if err := json.Unmarshal(call(http.MethodPost, "/api/jobs/roles", `{"name":"Analytics"}`, 201), &role); err != nil {
		t.Fatal(err)
	}
	call(http.MethodPut, "/api/jobs/apply-preferences?roleId="+role.Role.ID, `{"titles":["Analytics Engineer"]}`, 200)
	if h.setupStatus(ctx, p)["preferences"] != true {
		t.Fatal("a saved secondary role did not complete targeting setup")
	}
}
