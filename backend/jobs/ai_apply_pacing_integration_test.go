package jobs

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// relaxAIApplyPacing removes the time gaps so tests that claim the same run
// repeatedly are not held; the counted limits stay. Restored on cleanup.
func relaxAIApplyPacing(t *testing.T, db *database.DB) func() {
	t.Helper()
	ctx := context.Background()
	repo := NewRepository(db)
	before, err := repo.LoadAIApplyPacing(ctx)
	if err != nil {
		t.Fatal(err)
	}
	relaxed := AIApplyPacingConfig{Modes: map[string]AIApplyModeLimits{}, Site: before.Site}
	for mode, l := range before.Modes {
		l.MinGapSeconds = 0
		relaxed.Modes[mode] = l
	}
	relaxed.Site.SiteMinGapSeconds = 0
	if err := repo.SaveAIApplyPacing(ctx, relaxed); err != nil {
		t.Fatal(err)
	}
	invalidateAIApplyPacing()
	return func() {
		if err := repo.SaveAIApplyPacing(context.Background(), before); err != nil {
			t.Error(err)
		}
		invalidateAIApplyPacing()
	}
}

func TestAIApplyPacedClaim(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)

	const (
		profileA = "b2b2b2b2-0000-4000-8000-00000000b2a1"
		profileB = "b2b2b2b2-0000-4000-8000-00000000b2b1"
		siteX    = "greenhouse:pacing-test-x"
		siteY    = "lever:pacing-test-y"
	)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), profileA, profileB)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id in ($1::uuid, $2::uuid)`, profileA, profileB)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_site_pacing where site_key in ($1, $2)`, siteX, siteY)
	}
	cleanup()
	defer cleanup()
	for _, id := range []string{profileA, profileB} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
	}
	queue := func(profileID, origin, siteKey string) string {
		t.Helper()
		var appID, runID string
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', 'Engineer', 'Acme') returning id::text`, profileID).Scan(&appID); err != nil {
			t.Fatal(err)
		}
		provider, _, _ := strings.Cut(siteKey, ":")
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_runs (profile_id, application_id, origin, apply_url, ats_provider, site_key)
values ($1::uuid, $2::uuid, $3, 'https://example.test/apply', $4, $5) returning id::text`,
			profileID, appID, origin, provider, siteKey).Scan(&runID); err != nil {
			t.Fatal(err)
		}
		return runID
	}

	cfg := defaultAIApplyPacing()
	pacing := &aiApplyClaimPacing{Config: cfg}

	// Two auto runs at one employer: the first starts, the second waits for
	// the candidate's gap and the site's gap.
	a1 := queue(profileA, "auto", siteX)
	a2 := queue(profileA, "auto", siteX)
	run, hold, err := repo.ClaimPacedAIApplyRun(ctx, profileA, "runner-a", time.Minute, 10, pacing)
	if err != nil || run == nil || run.ID != a1 || hold != nil {
		t.Fatalf("first claim = %+v %+v %v", run, hold, err)
	}
	run, hold, err = repo.ClaimPacedAIApplyRun(ctx, profileA, "runner-a", time.Minute, 10, pacing)
	if err != nil || run != nil || hold == nil || hold.Reason != aiHoldGap {
		t.Fatalf("second claim should wait for the gap: %+v %+v %v", run, hold, err)
	}
	waiting, err := repo.GetAIApplyRun(ctx, profileA, a2)
	if err != nil || waiting.HoldReason != aiHoldGap || waiting.HoldUntil == nil {
		t.Fatalf("held run should record its hold: %+v %v", waiting, err)
	}

	// Another candidate at the same employer waits for the site's gap.
	queue(profileB, "manual", siteX)
	run, hold, err = repo.ClaimPacedAIApplyRun(ctx, profileB, "runner-b", time.Minute, 10, pacing)
	if err != nil || run != nil || hold == nil || hold.Reason != aiHoldSitePacing {
		t.Fatalf("site gap should hold another customer: %+v %+v %v", run, hold, err)
	}
	// …but may start at a different employer right away.
	b2 := queue(profileB, "manual", siteY)
	run, hold, err = repo.ClaimPacedAIApplyRun(ctx, profileB, "runner-b", time.Minute, 10, pacing)
	if err != nil || run == nil || run.ID != b2 {
		t.Fatalf("other employer should start: %+v %+v %v", run, hold, err)
	}

	// A CAPTCHA rests the employer for everyone, beyond its normal gap.
	if _, err := repo.StrikeAIApplySite(ctx, siteX, "captcha", cfg.Site); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_site_pacing set next_start_at = now() - interval '1 second' where site_key = $1`, siteX); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_starts set created_at = created_at - interval '10 minutes' where profile_id = $1::uuid`, profileA); err != nil {
		t.Fatal(err)
	}
	run, hold, err = repo.ClaimPacedAIApplyRun(ctx, profileA, "runner-a", time.Minute, 10, pacing)
	if err != nil || run != nil || hold == nil || hold.Reason != aiHoldSiteCooldown || time.Until(hold.Until) < 55*time.Minute {
		t.Fatalf("cooldown should hold the site: %+v %+v %v", run, hold, err)
	}
	cooldowns, err := repo.ListAIApplySiteCooldowns(ctx, 100)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, c := range cooldowns {
		found = found || (c.SiteKey == siteX && c.Strikes == 1 && c.Reason == "captcha")
	}
	if !found {
		t.Fatalf("cooldown not listed: %+v", cooldowns)
	}
	if cleared, err := repo.ClearAIApplySiteCooldown(ctx, siteX); err != nil || !cleared {
		t.Fatalf("clear cooldown %v %v", cleared, err)
	}

	// Per-employer daily cap: auto allows two starts a day at one employer.
	run, _, err = repo.ClaimPacedAIApplyRun(ctx, profileA, "runner-a", time.Minute, 10, pacing)
	if err != nil || run == nil || run.ID != a2 {
		t.Fatalf("cleared site should start: %+v %v", run, err)
	}
	queue(profileA, "auto", siteX)
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_starts set created_at = created_at - interval '10 minutes' where profile_id = $1::uuid`, profileA); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_site_pacing set next_start_at = now() - interval '1 second' where site_key = $1`, siteX); err != nil {
		t.Fatal(err)
	}
	run, hold, err = repo.ClaimPacedAIApplyRun(ctx, profileA, "runner-a", time.Minute, 10, pacing)
	if err != nil || run != nil || hold == nil || hold.Reason != aiHoldSiteDaily {
		t.Fatalf("per-employer daily cap: %+v %+v %v", run, hold, err)
	}

	// The personal daily limit spans every origin.
	usage, err := repo.AIApplyUsageSummary(ctx, profileA)
	if err != nil || usage.dayTotal != 2 {
		t.Fatalf("usage = %+v %v", usage, err)
	}
	queue(profileA, "manual", siteY)
	run, hold, err = repo.ClaimPacedAIApplyRun(ctx, profileA, "runner-a", time.Minute, 10,
		&aiApplyClaimPacing{Config: cfg, PersonalDaily: 2})
	if err != nil || run != nil || hold == nil || hold.Reason != aiHoldPersonalDaily {
		t.Fatalf("personal daily limit: %+v %+v %v", run, hold, err)
	}
}

func TestAIApplyEmailPacing(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)

	const profileID = "c3c3c3c3-0000-4000-8000-00000000c3a1"
	employer := emailSiteKey("Jobs@Pacing-Test.example")
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_site_pacing where site_key = $1`, employer)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	pacing := &aiApplyClaimPacing{Config: defaultAIApplyPacing()}

	if hold, err := repo.TakeAIApplySlot(ctx, profileID, "auto", employer, pacing); err != nil || hold != nil {
		t.Fatalf("first email send should go: %+v %v", hold, err)
	}
	hold, err := repo.TakeAIApplySlot(ctx, profileID, "auto", employer, pacing)
	if err != nil || hold == nil || hold.Reason != aiHoldGap {
		t.Fatalf("second email send should wait for the gap: %+v %v", hold, err)
	}
	// A refused send gives its start back.
	if err := repo.ReleaseAIApplyStart(ctx, profileID, employer); err != nil {
		t.Fatal(err)
	}
	if usage, err := repo.AIApplyUsageSummary(ctx, profileID); err != nil || usage.dayTotal != 0 {
		t.Fatalf("released start still counted: %+v %v", usage, err)
	}

	// A held send becomes a queued email run that the pacer claims once due.
	var appID string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', 'Engineer', 'Acme') returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	reserved, created, err := repo.ReserveAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: appID, Origin: "auto", Channel: "email", Status: aiRunQueued,
		ApplyURL: "mailto:jobs@pacing-test.example", ATSProvider: "email", SiteKey: employer,
		InitialHold: &AIApplyHold{aiHoldGap, time.Now().Add(time.Hour)},
	}, 1, 0)
	if err != nil || !created || reserved.HoldReason != aiHoldGap || reserved.HoldUntil == nil {
		t.Fatalf("reserved email: %+v, created=%v, err=%v", reserved, created, err)
	}
	runID := reserved.ID
	mine := func(due []dueEmailRun) *dueEmailRun {
		for i := range due {
			if due[i].ID == runID {
				return &due[i]
			}
		}
		return nil
	}
	if due, err := repo.ClaimDueAIApplyEmailRuns(ctx, 100); err != nil || mine(due) != nil {
		t.Fatalf("held run claimed early: %v", err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs set hold_until = now() - interval '1 second' where id = $1::uuid`, runID); err != nil {
		t.Fatal(err)
	}
	due, err := repo.ClaimDueAIApplyEmailRuns(ctx, 100)
	if err != nil || mine(due) == nil || mine(due).SiteKey != employer || mine(due).ApplyURL != "mailto:jobs@pacing-test.example" {
		t.Fatalf("due run not claimed: %+v %v", due, err)
	}
	// Held again by the pacer: back to the queue without spending an attempt.
	if err := repo.SetAIApplyRunHold(ctx, profileID, runID, AIApplyHold{aiHoldSitePacing, time.Now().Add(time.Minute)}); err != nil {
		t.Fatal(err)
	}
	run, err := repo.GetAIApplyRun(ctx, profileID, runID)
	if err != nil || run.Status != aiRunQueued || run.Attempts != 0 || run.HoldReason != aiHoldSitePacing {
		t.Fatalf("re-held run = %+v %v", run, err)
	}
	// A browser claim never takes an email run.
	if claimed, _, err := repo.ClaimPacedAIApplyRun(ctx, profileID, "runner", time.Minute, 5, pacing); err != nil || claimed != nil {
		t.Fatalf("browser claim took an email run: %+v %v", claimed, err)
	}
}

func TestAIApplyConcurrentProviderCap(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	provider := "pacing-test-" + uuid.NewString()
	const candidates = 8
	profiles := make([]string, candidates)
	for i := range profiles {
		profiles[i] = uuid.NewString()
		id := profiles[i]
		site := provider + ":" + id
		defer func() {
			_ = database.CleanProfileJobsData(context.Background(), db.Pool(), id)
			_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id=$1::uuid`, id)
			_, _ = db.Pool().Exec(context.Background(), `delete from jobs.jobtrace_ai_apply_site_pacing where site_key=$1`, site)
		}()
		if _, err := db.Pool().Exec(ctx, `insert into identity.users(id) values($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
		var app string
		if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_applications(profile_id,status,job_title,job_company) values($1::uuid,'saved','Engineer','Acme') returning id::text`, id).Scan(&app); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Pool().Exec(ctx, `insert into jobs.jobtrace_ai_apply_runs(profile_id,application_id,origin,apply_url,ats_provider,site_key) values($1::uuid,$2::uuid,'manual','https://example.test/apply',$3,$4)`, id, app, provider, site); err != nil {
			t.Fatal(err)
		}
	}
	cfg := defaultAIApplyPacing()
	cfg.Site.ProviderMaxRunning = 1
	cfg.Site.SiteMinGapSeconds = 0
	start := make(chan struct{})
	var wg sync.WaitGroup
	for _, id := range profiles {
		wg.Add(1)
		go func(id string) {
			defer wg.Done()
			<-start
			if _, _, err := repo.ClaimPacedAIApplyRun(ctx, id, "runner", time.Minute, 10, &aiApplyClaimPacing{Config: cfg}); err != nil {
				t.Error(err)
			}
		}(id)
	}
	close(start)
	wg.Wait()
	var running int
	if err := db.Pool().QueryRow(ctx, `select count(*) from jobs.jobtrace_ai_apply_runs where ats_provider=$1 and status='running'`, provider).Scan(&running); err != nil {
		t.Fatal(err)
	}
	if running != 1 {
		t.Fatalf("concurrent claims started %d runs at a provider capped at one", running)
	}
}

func TestAIApplyBlockedRunWaitsForSiteRest(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	repo := NewRepository(db)
	const (
		profileID = "d4d4d4d4-0000-4000-8000-00000000d4a1"
		siteKey   = "greenhouse:pacing-test-blocked"
	)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_site_pacing where site_key = $1`, siteKey)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	var appID, runID string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', 'Engineer', 'Acme') returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_runs (profile_id, application_id, origin, apply_url, ats_provider, site_key)
values ($1::uuid, $2::uuid, 'auto', 'https://example.test/apply', 'greenhouse', $3) returning id::text`,
		profileID, appID, siteKey).Scan(&runID); err != nil {
		t.Fatal(err)
	}
	pacing := &aiApplyClaimPacing{Config: defaultAIApplyPacing()}
	cfg := defaultAIApplyPacing()
	for visit := 1; visit <= aiApplyBlockedRetries; visit++ {
		if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_site_pacing set cooldown_until = null, next_start_at = now() - interval '1 second' where site_key = $1;`, siteKey); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Pool().Exec(ctx, `delete from jobs.jobtrace_ai_apply_starts where profile_id = $1::uuid`, profileID); err != nil {
			t.Fatal(err)
		}
		run, hold, err := repo.ClaimPacedAIApplyRun(ctx, profileID, "runner", time.Minute, 5, pacing)
		if err != nil || run == nil || run.ID != runID {
			t.Fatalf("visit %d claim = %+v %+v %v", visit, run, hold, err)
		}
		until, err := repo.StrikeAIApplySite(ctx, siteKey, "rate-limited", cfg.Site)
		if err != nil || time.Until(until) < 50*time.Minute {
			t.Fatalf("strike until %v %v", until, err)
		}
		requeued, err := repo.RequeueBlockedAIApplyRun(ctx, profileID, runID, "runner", AIApplyHold{aiHoldSiteCooldown, until})
		if visit < aiApplyBlockedRetries {
			if err != nil || requeued == nil || requeued.Status != aiRunQueued || requeued.HoldReason != aiHoldSiteCooldown || requeued.Attempts != visit {
				t.Fatalf("visit %d requeue = %+v %v", visit, requeued, err)
			}
			continue
		}
		if err != nil || requeued != nil {
			t.Fatalf("out of retries should not requeue: %+v %v", requeued, err)
		}
	}
	// The wrong runner cannot requeue someone else's lease.
	if requeued, err := repo.RequeueBlockedAIApplyRun(ctx, profileID, runID, "other", AIApplyHold{aiHoldSiteCooldown, time.Now()}); err != nil || requeued != nil {
		t.Fatalf("foreign runner requeued: %+v %v", requeued, err)
	}
}
