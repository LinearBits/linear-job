//go:build integration

package jobs

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
)

func insertAppliedApplication(t *testing.T, repo *Repository, profileID, status string, appliedAt time.Time) {
	t.Helper()
	if _, err := repo.db.Pool().Exec(context.Background(), `insert into linear_job.jobtrace_applications (id, profile_id, status, job_title, job_company, source_url, applied_at)
		values ($1::uuid, $2::uuid, $3, 'Engineer', 'Acme', '', $4)`, uuid.NewString(), profileID, status, appliedAt); err != nil {
		t.Fatal(err)
	}
}

func TestDailyPlanStreakPostgres(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const zone = "America/Chicago"
	loc, err := time.LoadLocation(zone)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().In(loc)
	localNoon := func(daysAgo int) time.Time {
		return time.Date(now.Year(), now.Month(), now.Day()-daysAgo, 12, 0, 0, 0, loc)
	}

	activeID := syncTestProfile(t, repo)
	if _, err := repo.PatchApplyPreferences(ctx, activeID, ApplyPreferences{WeeklyGoal: 7}, []string{"weeklyGoal"}); err != nil {
		t.Fatal(err)
	}
	insertAppliedApplication(t, repo, activeID, "applied", now.Add(-time.Second))
	insertAppliedApplication(t, repo, activeID, "applied", localNoon(1))
	insertAppliedApplication(t, repo, activeID, "rejected", localNoon(1))
	insertAppliedApplication(t, repo, activeID, "interviewing", localNoon(2))
	insertAppliedApplication(t, repo, activeID, "withdrawn", localNoon(3))
	insertAppliedApplication(t, repo, activeID, "applied", localNoon(4))
	insertAppliedApplication(t, repo, activeID, "saved", localNoon(0))
	h := newTestHandler(repo, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	plan, err := h.buildDailyPlanForProfile(ctx, activeID, "", zone)
	if err != nil {
		t.Fatal(err)
	}
	if plan.Streak != 3 || plan.AppliedToday != 1 || plan.AppliedThisWeek != 5 || plan.WeeklyGoal != 7 || plan.Timezone != zone {
		t.Fatalf("plan streak=%d today=%d week=%d goal=%d zone=%s", plan.Streak, plan.AppliedToday, plan.AppliedThisWeek, plan.WeeklyGoal, plan.Timezone)
	}

	lapsingID := syncTestProfile(t, repo)
	insertAppliedApplication(t, repo, lapsingID, "applied", localNoon(1))
	insertAppliedApplication(t, repo, lapsingID, "offer", localNoon(2))
	insertAppliedApplication(t, repo, lapsingID, "applied", localNoon(40))
	token, _ := mintTestConnection(t, repo, lapsingID, "Streak")
	code, body := syncTestCall(t, h, http.MethodGet, "/api/extension/v1/daily-plan?tz="+zone, token, nil)
	if code != http.StatusOK || body["streak"] != float64(2) || body["appliedToday"] != float64(0) || body["appliedThisWeek"] != float64(2) || body["weeklyGoal"] != float64(10) || body["timezone"] != zone {
		t.Fatalf("extension daily-plan = %d %v", code, body)
	}

	idleID := syncTestProfile(t, repo)
	idle, err := h.buildDailyPlanForProfile(ctx, idleID, "", "UTC")
	if err != nil || idle.Streak != 0 || idle.AppliedToday != 0 || idle.Timezone != "UTC" {
		t.Fatalf("idle plan = %+v, %v", idle, err)
	}
}
