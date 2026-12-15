package jobs

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-job/jobs/ingest"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestOperatorConsoleRepairsTheJobsCatalogAndMail(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	repo := NewRepository(db)
	const (
		company   = "f3000000-0000-4000-8000-0000000000c1"
		nurse     = "f3000000-0000-4000-8000-0000000000d1"
		backend   = "f3000000-0000-4000-8000-0000000000d2"
		profileID = "f3000000-0000-4000-8000-000000000001"
	)
	cleanup := func() {
		bg := context.Background()
		_, _ = db.Pool().Exec(bg, `delete from linear_job.notification_email_outbox where profile_id = $1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_jobs where company_id = $1::uuid`, company)
		_, _ = db.Pool().Exec(bg, `delete from linear_job.jobtrace_companies where id = $1::uuid`, company)
		_, _ = db.Pool().Exec(bg, `delete from public.profiles where id = $1::uuid`, profileID)
	}
	cleanup()
	t.Cleanup(cleanup)
	for _, sql := range []string{
		`insert into public.profiles (id) values ('` + profileID + `')`,
		`insert into linear_job.jobtrace_companies (id, name, slug, ats_provider, board_token) values ('` + company + `', 'Ops Co', 'ops-co-test', 'manual', '')`,
		`insert into linear_job.jobtrace_jobs (id, company_id, external_id, title, hidden, moderation_reason, role_category) values
  ('` + nurse + `', '` + company + `', 'rn', 'Clinical Informatics Nurse', true, 'not_it_role', 'other'),
  ('` + backend + `', '` + company + `', 'be', 'Backend Engineer', false, null, 'backend')`,
		`insert into linear_job.notification_email_outbox (profile_id, workspace, event, dedupe_key, to_address, subject, body_text, cadence, attempts, dead_lettered_at, last_error)
values ('` + profileID + `', 'candidate', 'interview', 'ops-test-1', 'a@example.com', 'Reminder', 'Body', 'immediate', 12, now(), 'smtp 550')`,
	} {
		if _, err := db.Pool().Exec(ctx, sql); err != nil {
			t.Fatalf("%v\n%s", err, sql)
		}
	}

	queue, total, err := repo.ListModeratedJobs(ctx, ingest.NotITModerationReason, "Ops Co", 10, 0)
	if err != nil || total != 1 || queue[0].ID != nurse || queue[0].SuggestedRole != "other" {
		t.Fatalf("moderation queue = %+v total=%d err=%v", queue, total, err)
	}
	if err := repo.SetJobModeration(ctx, nurse, false, ingest.OperatorKeptModerationReason, "it_ops"); err != nil {
		t.Fatal(err)
	}
	ingest.SetITOnly(true)
	t.Cleanup(func() { ingest.SetITOnly(false) })
	if _, err := ingest.SweepITOnly(ctx, db); err != nil {
		t.Fatal(err)
	}
	if job, err := repo.GetJob(ctx, nurse); err != nil || job == nil || job.RoleCategory != "it_ops" {
		t.Fatalf("restored job after a sweep = %+v %v, want it served as it_ops", job, err)
	}
	if err := repo.SetJobModeration(ctx, backend, true, ingest.OperatorHiddenModerationReason, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := ingest.SweepITOnly(ctx, db); err != nil {
		t.Fatal(err)
	}
	if job, _ := repo.GetJob(ctx, backend); job != nil {
		t.Fatal("operator-hidden job was restored by the sweep")
	}
	if err := repo.SetJobModeration(ctx, "f3000000-0000-4000-8000-0000000000ff", true, ingest.OperatorHiddenModerationReason, ""); err == nil {
		t.Fatal("hiding a missing job succeeded")
	}

	dead, total, err := repo.ListOutboxDeadLetters(ctx, outboxNotification, 50, 0)
	if err != nil || total < 1 {
		t.Fatalf("dead letters = %d %v", total, err)
	}
	var id string
	for _, item := range dead {
		if item.ProfileID == profileID {
			id = item.ID
		}
	}
	if id == "" {
		t.Fatalf("seeded dead letter missing from %+v", dead)
	}
	if err := repo.RetryOutboxItem(ctx, outboxNotification, id); err != nil {
		t.Fatal(err)
	}
	var attempts int
	var deadLettered bool
	if err := db.Pool().QueryRow(ctx, `select attempts, dead_lettered_at is not null from linear_job.notification_email_outbox where id = $1`, id).Scan(&attempts, &deadLettered); err != nil || attempts != 0 || deadLettered {
		t.Fatalf("after retry attempts=%d dead=%v err=%v", attempts, deadLettered, err)
	}
	for _, kind := range []string{outboxForward, outboxEmailApply} {
		if _, _, err := repo.ListOutboxDeadLetters(ctx, kind, 10, 0); err != nil {
			t.Fatalf("%s dead letters: %v", kind, err)
		}
	}

	kpis, err := repo.AdminKPIs(ctx)
	if err != nil || kpis.Catalog.KeptByOperator < 1 || kpis.Catalog.HiddenByOperator < 1 || kpis.ByRole["it_ops"] < 1 {
		t.Fatalf("kpis = %+v err=%v", kpis.Catalog, err)
	}
	if _, _, err := repo.ListExtensionTokensForAdmin(ctx, "", true, 10, 0); err != nil {
		t.Fatal(err)
	}

	admin := &profile.Profile{ID: profileID, AdminRole: profile.RoleAdmin, AdminModules: map[string]string{profile.ModuleConfig: profile.GrantManage}}
	mux := http.NewServeMux()
	NewHandler(repo, fakeAuth{p: admin}, nil, nil, nil, nil).Register(mux)
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/admin/employer-verifications", nil))
	if res.Code != http.StatusOK || !strings.Contains(res.Body.String(), `"organizations"`) {
		t.Fatalf("verifications = %d %s", res.Code, res.Body.String())
	}
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/jobs/admin/outbox/email_apply/x/retry", nil))
	if res.Code != http.StatusConflict {
		t.Fatalf("email apply retry = %d, want 409 pointing at the resolve route", res.Code)
	}
	member := &profile.Profile{ID: profileID}
	mux = http.NewServeMux()
	NewHandler(repo, fakeAuth{p: member}, nil, nil, nil, nil).Register(mux)
	res = httptest.NewRecorder()
	mux.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/jobs/admin/kpis", nil))
	if res.Code != http.StatusForbidden {
		t.Fatalf("member kpis = %d, want 403", res.Code)
	}
}
