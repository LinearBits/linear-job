package jobs

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
)

// TestReviewHardeningRepository covers the repository edges the 2026-11-15
// backend review fixed: role limits under concurrency, rename collisions,
// learned rules surviving removal, usage refunds, the AI Apply "ran for"
// set, the daily-cap count, the mock-interview reopen guard, and Disconnect
// dropping pending OAuth codes.
func TestReviewHardeningRepository(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID, companyID, jobID := uuid.NewString(), uuid.NewString(), uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into public.profiles (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_, _ = pool.Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, companyID)
		_, _ = pool.Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, companyID)
	}()
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token)
values ($1::uuid, 'Review Co', $2, 'manual', '')`, companyID, "review-co-"+companyID[:8]); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, role_category)
values ($1::uuid, $2::uuid, 'review-1', 'Kubernetes Engineer', 'devops')`, jobID, companyID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)

	t.Run("role limit holds under concurrent creates", func(t *testing.T) {
		if _, err := repo.EnsureDefaultSearchRole(ctx, profileID); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		results := make(chan error, 8)
		for i := range 8 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				_, err := repo.CreateSearchRole(ctx, profileID, fmt.Sprintf("Role %d", i), "", RoleTargeting{})
				results <- err
			}()
		}
		wg.Wait()
		close(results)
		created, limited := 0, 0
		for err := range results {
			switch {
			case err == nil:
				created++
			case errors.Is(err, errSearchRoleLimit):
				limited++
			default:
				t.Fatal(err)
			}
		}
		if created != maxSearchRoles-1 || limited != 8-created {
			t.Fatalf("created %d, limited %d", created, limited)
		}
		roles, err := repo.ListSearchRoles(ctx, profileID)
		if err != nil || len(roles) != maxSearchRoles {
			t.Fatalf("roles = %d, %v", len(roles), err)
		}
		var a, b *SearchRole
		for i := range roles {
			if !roles[i].IsDefault && a == nil {
				a = &roles[i]
			} else if !roles[i].IsDefault && b == nil {
				b = &roles[i]
			}
		}
		taken := a.Name
		if _, err := repo.UpdateSearchRole(ctx, profileID, b.ID, &taken, nil, nil, nil); !errors.Is(err, errSearchRoleNameTaken) {
			t.Fatalf("rename onto %q: %v", taken, err)
		}
		if _, err := repo.UpdateSearchRole(ctx, profileID, b.ID, &b.Name, nil, nil, nil); err != nil {
			t.Fatalf("keeping its own name (%q): %v", b.Name, err)
		}
	})

	t.Run("removing a taught manual rule mutes it", func(t *testing.T) {
		if _, err := repo.UpsertManualRejectionPattern(ctx, profileID, "skill", "kubernetes", "Kubernetes"); err != nil {
			t.Fatal(err)
		}
		if err := repo.ReplaceRejectionHits(ctx, profileID, jobID, []rejectionHit{{Kind: "skill", Norm: "kubernetes", Label: "Kubernetes"}}); err != nil {
			t.Fatal(err)
		}
		if _, err := repo.RemoveRejectionPattern(ctx, profileID, "skill", "kubernetes"); err != nil {
			t.Fatal(err)
		}
		var source string
		var muted bool
		if err := pool.QueryRow(ctx, `select source, muted from linear_job.jobtrace_rejection_patterns
			where profile_id = $1::uuid and kind = 'skill' and norm = 'kubernetes'`, profileID).Scan(&source, &muted); err != nil {
			t.Fatalf("taught rule deleted: %v", err)
		}
		if source != "learned" || !muted {
			t.Fatalf("source=%s muted=%v", source, muted)
		}
		if _, err := repo.UpsertManualRejectionPattern(ctx, profileID, "skill", "terraform", "Terraform"); err != nil {
			t.Fatal(err)
		}
		if _, err := repo.RemoveRejectionPattern(ctx, profileID, "skill", "terraform"); err != nil {
			t.Fatal(err)
		}
		var n int
		_ = pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_rejection_patterns
			where profile_id = $1::uuid and norm = 'terraform'`, profileID).Scan(&n)
		if n != 0 {
			t.Fatal("untaught manual rule kept")
		}
	})

	t.Run("a released unit can be taken again", func(t *testing.T) {
		since := time.Now().Add(-time.Hour)
		var first, second int64
		for i, id := range []*int64{&first, &second} {
			taken, ok, err := repo.TakeUsage(ctx, profileID, "kit", 2, since)
			if err != nil || !ok || taken == 0 {
				t.Fatalf("take %d: %d %v %v", i, taken, ok, err)
			}
			*id = taken
		}
		if _, ok, _ := repo.TakeUsage(ctx, profileID, "kit", 2, since); ok {
			t.Fatal("limit not enforced")
		}
		// Releasing the older unit frees exactly that row, not the newest.
		if err := repo.ReleaseUsage(ctx, profileID, first); err != nil {
			t.Fatal(err)
		}
		var kept int
		if err := repo.db.Pool().QueryRow(ctx, `select count(*) from linear_job.jobtrace_usage_events where id = any($1::bigint[])`, []int64{first, second}).Scan(&kept); err != nil || kept != 1 {
			t.Fatalf("rows left after release = %d, %v", kept, err)
		}
		if _, ok, err := repo.TakeUsage(ctx, profileID, "kit", 2, since); err != nil || !ok {
			t.Fatalf("after release: %v %v", ok, err)
		}
	})

	t.Run("ran-for set and the daily cap count", func(t *testing.T) {
		var withRun, waiting, pasted string
		for _, row := range []struct {
			dst   *string
			jobID any
		}{{&withRun, jobID}, {&waiting, nil}, {&pasted, nil}} {
			if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_applications (profile_id, job_id, status, job_title, job_company)
				values ($1::uuid, $2::uuid, 'saved', 'Engineer', 'Review Co') returning id::text`, profileID, row.jobID).Scan(row.dst); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_ai_apply_runs (profile_id, application_id, status)
			values ($1::uuid, $2::uuid, 'submitted')`, profileID, withRun); err != nil {
			t.Fatal(err)
		}
		ran, err := repo.AIApplyRanFor(ctx, profileID, []string{withRun, waiting})
		if err != nil || !ran[withRun] || ran[waiting] {
			t.Fatalf("ran = %v, %v", ran, err)
		}
		n, err := repo.CountBoardApplicationsSince(ctx, profileID, time.Now().Add(-24*time.Hour))
		if err != nil || n != 1 {
			t.Fatalf("board applications since = %d, %v", n, err)
		}
	})

	t.Run("a stale not-finished summary cannot reopen an answered interview", func(t *testing.T) {
		var interviewID string
		if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_mock_interviews (profile_id, title, status, score, completed_at)
			values ($1::uuid, 'Backend', 'completed', 80, now()) returning id::text`, profileID).Scan(&interviewID); err != nil {
			t.Fatal(err)
		}
		if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_mock_interview_turns (interview_id, position, question, answer, score, answered_at)
			values ($1::uuid, 1, 'Q1', 'A1', 80, now()), ($1::uuid, 2, 'Q2', 'A2', 80, now())`, interviewID); err != nil {
			t.Fatal(err)
		}
		if err := repo.SetMockInterviewResult(ctx, profileID, interviewID, nil, MockInterviewSummary{}); err != nil {
			t.Fatal(err)
		}
		var status string
		_ = pool.QueryRow(ctx, `select status from linear_job.jobtrace_mock_interviews where id = $1::uuid`, interviewID).Scan(&status)
		if status != "completed" {
			t.Fatalf("status = %s, want completed", status)
		}
	})

	t.Run("disconnect drops pending codes", func(t *testing.T) {
		clientID := "lbc_review_" + uuid.NewString()[:8]
		if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_oauth_clients (client_id, client_name, redirect_uris)
			values ($1, 'Review', array['https://example.test/cb'])`, clientID); err != nil {
			t.Fatal(err)
		}
		defer func() {
			_, _ = pool.Exec(context.Background(), `delete from linear_job.jobtrace_oauth_clients where client_id = $1`, clientID)
		}()
		if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_oauth_codes
			(code_hash, client_id, profile_id, redirect_uri, code_challenge, scope, expires_at)
			values ($1, $2, $3::uuid, 'https://example.test/cb', 'x', 'jobs:read', now() + interval '10 minutes')`,
			"hash-"+clientID, clientID, profileID); err != nil {
			t.Fatal(err)
		}
		if _, err := repo.RevokeConnectedApp(ctx, profileID, clientID); err != nil {
			t.Fatal(err)
		}
		var n int
		_ = pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_oauth_codes where client_id = $1`, clientID).Scan(&n)
		if n != 0 {
			t.Fatalf("%d pending codes survived Disconnect", n)
		}
	})
}
