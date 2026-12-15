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
)

func TestGuidedSetupTargetingPersistsAndMatchesTheMarket(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	pool := db.Pool()
	owner, board := uuid.NewString(), uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into public.profiles (id) values ($1)`, owner); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies (id,name,slug,ats_provider,board_token)
		values ($1,'Guided Setup Fixture',$2,'greenhouse',$2)`, board, board); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id = $1`, board)
		_, _ = pool.Exec(ctx, `delete from public.profiles where id = $1`, owner)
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
	type result struct {
		Preferences    ApplyPreferences
		MarketSnapshot struct {
			MatchingJobs, SampleSize int
			MedianSalary             *int
			SalaryCurrency           string
		}
		StudyPlan struct{ TrackKey string }
	}
	launch := func(body string) result {
		t.Helper()
		var out result
		if err := json.Unmarshal(call(http.MethodPost, "/api/jobs/launchpad", body, 200), &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_jobs
		(company_id,external_id,title,location,role_category,status,posted_at,first_seen_at,work_mode,remote,seniority,salary_min,salary_max,salary_currency)
		select $1::uuid, key, title, 'Chicago, IL', 'backend', 'active', now(), now(), mode, mode='remote', level, pay, pay, currency
		from (values
		  ('hybrid','Setup Fixture Backend Engineer','hybrid','mid',195000,'USD'),
		  ('onsite','Setup Fixture Backend Engineer','on_site','mid',180000,'USD'),
		  ('remote','Setup Fixture Backend Engineer','remote','mid',90000,'USD'),
		  ('second','Setup Fixture Data Engineer','remote','senior',190000,'USD'),
		  ('euro','Setup Fixture Data Engineer','remote','mid',100000,'EUR'),
		  ('unknown','Setup Fixture Data Engineer','remote','mid',null,'')
		) as f(key,title,mode,level,pay,currency)`, board); err != nil {
		t.Fatal(err)
	}
	hybrid := launch(`{"targetRoles":["Setup Fixture Backend Engineer"],"workMode":"hybrid","experienceLevel":"mid_senior"}`)
	prefs, err := repo.GetApplyPreferences(ctx, owner)
	if err != nil || prefs.RemotePref != "hybrid" || !containsFold(prefs.ExperienceLevels, "mid") || hybrid.MarketSnapshot.MatchingJobs != 1 {
		t.Fatalf("hybrid onboarding preferences=%+v matches=%d, error=%v", prefs, hybrid.MarketSnapshot.MatchingJobs, err)
	}
	call(http.MethodPut, "/api/jobs/apply-preferences", `{"titles":["Backend Engineer"],"salaryCurrency":"EUR","minSalary":85000}`, 200)
	out := launch(`{"targetRoles":["Setup Fixture Backend Engineer","Setup Fixture Data Engineer"],"workMode":"remote","experienceLevel":"mid_senior","targetTrack":"ml","minSalary":160000}`)
	snapshot := out.MarketSnapshot
	if snapshot.MatchingJobs != 3 || snapshot.SampleSize != 1 || snapshot.MedianSalary == nil || *snapshot.MedianSalary != 190000 || snapshot.SalaryCurrency != "USD" {
		t.Fatalf("unexpected market snapshot: %+v", snapshot)
	}
	if out.Preferences.MinSalary == nil || *out.Preferences.MinSalary != 160000 || out.Preferences.SalaryCurrency != "USD" || out.StudyPlan.TrackKey != "ml" {
		t.Fatalf("unexpected saved preferences or study plan: %+v", out)
	}
	cleared := launch(`{"targetRoles":["Setup Fixture Backend Engineer"],"workMode":"remote","minSalary":0}`)
	if cleared.Preferences.MinSalary != nil || cleared.MarketSnapshot.MatchingJobs != 1 {
		t.Fatalf("zero did not clear salary floor: %+v", cleared)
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
