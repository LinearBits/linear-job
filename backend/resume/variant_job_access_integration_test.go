package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// A tailored résumé keeps a link only to a job its owner may see. Another
// member's private clip saves unlinked, like a job that does not exist.
func TestCustomizeLinksOnlyJobsTheMemberMaySee(t *testing.T) {
	ctx, pool := resumeIntegrationPool(t)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner, other, company := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec(`insert into identity.users(id) values ($1),($2)`, owner, other)
	exec(`insert into jobs.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1,'Variant Co',$2,'greenhouse',$2)`, company, company)
	t.Cleanup(func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, owner, other)
		_, _ = pool.Exec(bg, `delete from jobs.jobtrace_companies where id=$1`, company)
		_, _ = pool.Exec(bg, `delete from identity.users where id in ($1,$2)`, owner, other)
	})
	add := func(ownedBy any) string {
		t.Helper()
		id := uuid.NewString()
		exec(`insert into jobs.jobtrace_jobs(id,company_id,external_id,title,apply_url,owner_profile_id,role_category)
values ($1,$2,$3,'Engineer','https://variant.example/1',$4,'backend')`, id, company, id, ownedBy)
		return id
	}
	foreign, own, public := add(owner), add(other), add(nil)

	repo := NewRepository(database.NewDB(pool))
	mapping := json.RawMessage(`{"summary":"Backend engineer.","skills":[{"name":"Go"}],"experience":[]}`)
	res, err := repo.CreateResume(ctx, other, "Access", "a.txt", "text/plain", []byte("a"), "raw", mapping, false)
	if err != nil || res == nil {
		t.Fatalf("create resume: %v", err)
	}
	h := newTestHandler(repo, fakeProfiles{}, fakeAuth{p: paidProfile(other)}, nil)
	for name, tc := range map[string]struct{ jobID, want string }{
		"another member's clip": {foreign, ""},
		"unknown job":           {uuid.NewString(), ""},
		"own clip":              {own, own},
		"catalog job":           {public, public},
	} {
		rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/"+res.ID+"/customize",
			strings.NewReader(`{"focus":"go","mode":"rules","save":true,"jobTitle":"Engineer","jobId":"`+tc.jobID+`"}`)))
		var body struct {
			Variant struct {
				JobID    string `json:"jobId"`
				JobTitle string `json:"jobTitle"`
			} `json:"variant"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil || rec.Code != http.StatusOK || body.Variant.JobTitle != "Engineer" {
			t.Fatalf("%s: %d %s", name, rec.Code, rec.Body)
		}
		if body.Variant.JobID != tc.want {
			t.Errorf("%s: linked job = %q, want %q", name, body.Variant.JobID, tc.want)
		}
	}
}
