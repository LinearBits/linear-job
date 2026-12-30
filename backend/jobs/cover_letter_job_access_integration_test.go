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

// Another member's private clip and a hidden posting answer a new letter like
// a job that does not exist, and nothing is saved.
func TestCreateCoverLetterOnlyLinksJobsTheMemberMaySee(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	owner, other, company := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec(`insert into identity.users(id) values ($1),($2)`, owner, other)
	exec(`insert into jobs.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1,'Letter Co',$2,'greenhouse',$2)`, company, company)
	t.Cleanup(func() {
		bg := context.Background()
		_ = jobdb.CleanProfileJobsData(bg, db.Pool(), owner, other)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_companies where id=$1`, company)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id in ($1,$2)`, owner, other)
	})
	add := func(hidden bool, ownedBy any) string {
		t.Helper()
		id := uuid.NewString()
		exec(`insert into jobs.jobtrace_jobs(id,company_id,external_id,title,apply_url,hidden,owner_profile_id,role_category)
values ($1,$2,$3,'Engineer','https://letter.example/1',$4,$5,'backend')`, id, company, id, hidden, ownedBy)
		return id
	}
	create := func(member, jobID string) (int, string) {
		t.Helper()
		mux := http.NewServeMux()
		NewHandler(NewRepository(db), fakeAuth{p: &profile.Profile{ID: member}}, nil, nil, nil, nil).Register(mux)
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/jobs/cover-letters",
			strings.NewReader(`{"body":"A finished letter.","jobId":"`+jobID+`"}`)))
		var saved struct {
			CoverLetter struct {
				JobID string `json:"jobId"`
			} `json:"coverLetter"`
		}
		if rec.Code == http.StatusCreated {
			if err := json.Unmarshal(rec.Body.Bytes(), &saved); err != nil {
				t.Fatal(err)
			}
		}
		return rec.Code, saved.CoverLetter.JobID
	}

	clip, public, hidden := add(false, owner), add(false, nil), add(true, nil)
	for name, jobID := range map[string]string{"private clip": clip, "hidden": hidden, "unknown": uuid.NewString()} {
		if code, _ := create(other, jobID); code != http.StatusNotFound {
			t.Errorf("%s: status = %d, want 404", name, code)
		}
	}
	var saved int
	if err := db.Pool().QueryRow(ctx, `select count(*) from jobs.jobtrace_cover_letters where profile_id=$1`, other).Scan(&saved); err != nil || saved != 0 {
		t.Fatalf("saved letters = %d, want 0 (%v)", saved, err)
	}
	for name, tc := range map[string][2]string{"own clip": {owner, clip}, "catalog job": {other, public}} {
		if code, jobID := create(tc[0], tc[1]); code != http.StatusCreated || jobID != tc[1] {
			t.Errorf("%s: status = %d, job = %q", name, code, jobID)
		}
	}
}
