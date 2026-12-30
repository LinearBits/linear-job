package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type concurrentlyAdvancedTrackingStore struct {
	*Repository
	concurrentStatus string
}

func (s *concurrentlyAdvancedTrackingStore) CreateApplication(ctx context.Context, profileID, jobID, status, title, company string) (*Application, bool, error) {
	app, created, err := s.Repository.CreateApplication(ctx, profileID, jobID, status, title, company)
	if err == nil && !created {
		_, err = s.Repository.UpdateApplication(ctx, app.ID, profileID, ApplicationUpdate{Status: &s.concurrentStatus})
	}
	return app, created, err
}

func TestRetrackingPreservesConcurrentPipelineAdvancement(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	owner, company := uuid.NewString(), uuid.NewString()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into identity.users(id) values ($1)`, owner)
	exec(`insert into jobs.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1::uuid,'Tracking Test',$1::text,'manual','')`, company)
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(ctx, `delete from identity.users where id=$1`, owner)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_jobs where company_id=$1`, company)
		_, _ = db.Pool().Exec(ctx, `delete from jobs.jobtrace_companies where id=$1`, company)
	}()
	for _, tc := range []struct{ concurrent, requested, want string }{
		{"offer", "applied", "offer"},
		{"rejected", "interviewing", "rejected"},
		{"interviewing", "offer", "offer"},
		{"offer", "accepted", "accepted"},
	} {
		t.Run(tc.concurrent+"_"+tc.requested, func(t *testing.T) {
			jobID := uuid.NewString()
			exec(`insert into jobs.jobtrace_jobs(id,company_id,external_id,title) values ($1::uuid,$2::uuid,$1::text,'Engineer')`, jobID, company)
			repo := NewRepository(db)
			original, _, err := repo.CreateApplication(ctx, owner, jobID, "saved", "Engineer", "Tracking Test")
			if err != nil {
				t.Fatal(err)
			}
			p := proProfile()
			p.ID = owner
			h := newTestHandler(&concurrentlyAdvancedTrackingStore{repo, tc.concurrent}, fakeAuth{p: p}, nil, nil, nil, nil)
			bus := &recordingEventBus{}
			h.SetApplicationEventBus(bus)
			rec := httptest.NewRecorder()
			h.handleCreateApplication(rec, httptest.NewRequest("POST", "/applications", strings.NewReader(fmt.Sprintf(`{"jobId":%q,"status":%q}`, jobID, tc.requested))))
			var response struct {
				Application *Application `json:"application"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			if rec.Code != 200 || response.Application == nil || response.Application.Status != tc.want {
				t.Fatalf("retracking: status=%d body=%s; want stage %s", rec.Code, rec.Body.String(), tc.want)
			}
			events, err := repo.ListApplicationEvents(ctx, original.ID, owner)
			if err != nil {
				t.Fatal(err)
			}
			if tc.concurrent == tc.want {
				if len(events) != 0 {
					t.Fatalf("unchanged stage generated events: %+v", events)
				}
			} else if len(events) != 1 || events[0].FromStatus != tc.concurrent || events[0].ToStatus != tc.want {
				t.Fatalf("incorrect stage history: %+v", events)
			}
			changes := bus.changes()
			if len(changes) != len(events) || (len(changes) > 0 && (changes[0].Status != tc.want || changes[0].ApplicationID != original.ID)) {
				t.Fatalf("incorrect live changes: %+v", changes)
			}
			stored, err := repo.GetApplication(ctx, original.ID, owner)
			if err != nil || stored.Status != tc.want {
				t.Fatalf("persisted app=%+v err=%v", stored, err)
			}
		})
	}
}

type missingTrackingResultStore struct {
	*fakeFeatureStore
	created bool
}

func (s *missingTrackingResultStore) CreateApplication(context.Context, string, string, string, string, string) (*Application, bool, error) {
	return nil, s.created, nil
}

func TestTrackingDeletedApplicationReturnsNotFound(t *testing.T) {
	for _, created := range []bool{false, true} {
		t.Run(fmt.Sprint(created), func(t *testing.T) {
			store := &missingTrackingResultStore{
				fakeFeatureStore: &fakeFeatureStore{jobDetail: &JobDetail{JobSummary: JobSummary{
					ID: "11111111-1111-1111-1111-111111111111", Title: "Engineer", CompanyName: "Acme", Status: "active",
				}}},
				created: created,
			}
			h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
			rec := httptest.NewRecorder()
			h.handleCreateApplication(rec, httptest.NewRequest("POST", "/applications", strings.NewReader(`{"jobId":"11111111-1111-1111-1111-111111111111","status":"applied"}`)))
			if rec.Code != 404 {
				t.Fatalf("status=%d body=%s", rec.Code, rec.Body.String())
			}
		})
	}
}
