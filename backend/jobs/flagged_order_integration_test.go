package jobs

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestFlaggedJobsFollowEligibleJobsBeforePagination(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner, company, resumeID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := db.Pool().Exec(ctx, query, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`insert into public.profiles(id) values ($1)`, owner)
	exec(`insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token) values ($1::uuid,'Flag order',$1::text,'manual','')`, company)
	exec(`insert into linear_job.resumes(id,owner_profile_id,title) values ($1,$2,'Sort test')`, resumeID, owner)
	t.Cleanup(func() {
		_, _ = db.Pool().Exec(ctx, `delete from public.profiles where id=$1`, owner)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_jobs where company_id=$1`, company)
		_, _ = db.Pool().Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1`, company)
	})
	repo := NewRepository(db)
	now := time.Now().UTC()
	blocked := map[string]bool{}
	for _, row := range []struct {
		name, status         string
		seenDays, postedDays int
		blocked              bool
	}{
		{"Z current", "active", 1, 1, false},
		{"Z current older", "active", 20, 20, false},
		{"Z unknown", "active", 2, -1, false},
		{"A old", "active", 30, 30, true},
		{"A very old", "active", 60, 60, true},
		{"A reposted", "active", 61, 0, true},
		{"A closed", "gone", 0, 0, true},
	} {
		id := uuid.NewString()
		blocked[id] = row.blocked
		var posted any
		if row.postedDays >= 0 {
			posted = now.Add(-time.Duration(row.postedDays) * 24 * time.Hour)
		}
		salary, score := 100000, 10
		if row.blocked {
			salary, score = 500000, 100
		}
		exec(`insert into linear_job.jobtrace_jobs(id,company_id,external_id,title,status,first_seen_at,posted_at,last_changed_at,salary_max,ghost_score)
values ($1::uuid,$2::uuid,$1::text,$3,$4,$5,$6,$7,$8,$9)`, id, company, row.name, row.status, now.Add(-time.Duration(row.seenDays)*24*time.Hour), posted, now, salary, 100-score)
		if err := repo.UpsertMatchScore(ctx, resumeID, id, MatchResult{Score: score, Verdict: "Match"}); err != nil {
			t.Fatal(err)
		}
	}
	for _, order := range []string{"fresh", "posted", "salary", "match", "company", "ghost", "distance", "relevance"} {
		t.Run(order, func(t *testing.T) {
			filter := JobFilter{Company: company, Sort: order, ResumeID: resumeID, Limit: 50, SkipAggregates: true}
			page, err := repo.ListJobs(ctx, filter)
			if err != nil {
				t.Fatal(err)
			}
			if len(page.Jobs) != 7 {
				t.Fatalf("got %d jobs", len(page.Jobs))
			}
			var want, got []string
			for i, job := range page.Jobs {
				if blocked[job.ID] != (i >= 3) {
					t.Fatalf("%s at index %d has blocked=%v", job.Title, i, blocked[job.ID])
				}
				want = append(want, job.ID)
			}
			filter.Limit = 2
			for offset := 0; offset < 7; offset += 2 {
				filter.Offset = int32(offset)
				page, err := repo.ListJobs(ctx, filter)
				if err != nil {
					t.Fatal(err)
				}
				for _, job := range page.Jobs {
					got = append(got, job.ID)
				}
			}
			if !slices.Equal(got, want) {
				t.Fatalf("pagination reordered jobs: got %v want %v", got, want)
			}
		})
	}
	matches, err := repo.ListTopMatchesForResume(ctx, resumeID, "", 0, 2)
	if err != nil {
		t.Fatal(err)
	}
	if len(matches) != 2 {
		t.Fatalf("got %d matches", len(matches))
	}
	for _, match := range matches {
		if blocked[match.Job.ID] {
			t.Fatalf("flagged job displaced eligible match: %+v", match)
		}
	}
	page, err := repo.ListJobs(ctx, JobFilter{Company: company, Sort: "first_seen", Limit: 50, SkipAggregates: true})
	if err != nil {
		t.Fatal(err)
	}
	for i := 1; i < len(page.Jobs); i++ {
		if page.Jobs[i].FirstSeenAt.Before(page.Jobs[i-1].FirstSeenAt) {
			t.Fatal("alert cursor ordering changed")
		}
	}
}
