package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestOfferExpiryAndRoundDateCanBeCleared(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	member, appID := uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into identity.users(id) values ($1)`, member)
	t.Cleanup(func() {
		bg := context.Background()
		_ = jobdb.CleanProfileJobsData(bg, db.Pool(), member)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id=$1`, member)
	})
	exec(`insert into jobs.jobtrace_applications(id,profile_id,status,job_title,job_company) values ($1,$2,'interviewing','Engineer','Acme')`, appID, member)

	mux := http.NewServeMux()
	NewHandler(NewRepository(db), fakeAuth{p: &profile.Profile{ID: member}}, nil, nil, nil, nil).Register(mux)
	for _, tc := range []struct{ name, create, body, path, envelope, field string }{
		{"offer", "/api/jobs/offers", `{"companyName":"Acme","roleTitle":"Engineer","baseSalary":1`, "/api/jobs/offers/", "offer", "expiresAt"},
		{"round", "/api/jobs/applications/" + appID + "/prep", `{"roundName":"Final"`, "/api/jobs/prep/", "note", "scheduledAt"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			send := func(method, path, body string) (string, time.Time) {
				t.Helper()
				rec := httptest.NewRecorder()
				mux.ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
				var out map[string]map[string]any
				if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil || rec.Code >= 300 {
					t.Fatalf("%s %s = %d %s", method, body, rec.Code, rec.Body)
				}
				id, _ := out[tc.envelope]["id"].(string)
				raw, _ := out[tc.envelope][tc.field].(string)
				at, _ := time.Parse(time.RFC3339, raw)
				return id, at
			}
			first, second := time.Date(2027, 1, 5, 0, 0, 0, 0, time.UTC), time.Date(2027, 2, 6, 15, 0, 0, 0, time.UTC)
			id, at := send(http.MethodPost, tc.create, tc.body+`,"`+tc.field+`":"2027-01-05"}`)
			if !at.Equal(first) {
				t.Fatalf("created with %v, want %v", at, first)
			}
			for _, step := range []struct {
				patch string
				want  time.Time
			}{
				{`{"notes":"left out"}`, first},
				{`{"` + tc.field + `":null}`, time.Time{}},
				{`{"` + tc.field + `":"2027-02-06T15:00:00Z"}`, second},
				{`{"` + tc.field + `":""}`, time.Time{}},
				{`{"` + tc.field + `":"2027-01-05"}`, first},
			} {
				if _, at := send(http.MethodPatch, tc.path+id, step.patch); !at.Equal(step.want) {
					t.Errorf("after %s: %v, want %v", step.patch, at, step.want)
				}
			}
			rec := httptest.NewRecorder()
			mux.ServeHTTP(rec, httptest.NewRequest(http.MethodPatch, tc.path+id, strings.NewReader(`{"`+tc.field+`":"soon"}`)))
			if rec.Code != http.StatusBadRequest {
				t.Errorf("bad date = %d, want 400", rec.Code)
			}
		})
	}
}
