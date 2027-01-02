package jobs

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

type countBarrierAIApplyStore struct {
	aiApplyStore
	wait chan struct{}
	seen atomic.Int32
}

func (s *countBarrierAIApplyStore) CountAIApplyRuns(ctx context.Context, profileID string) (map[string]int, error) {
	counts, err := s.aiApplyStore.CountAIApplyRuns(ctx, profileID)
	if err != nil {
		return nil, err
	}
	if s.seen.Add(1) == 2 {
		close(s.wait)
	}
	select {
	case <-s.wait:
		return counts, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func TestAIApplyQueueReservesLastCreditOnce(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	repo := NewRepository(db)
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_email_apply_operations where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_runs where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_credit_ledger where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_applications where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_apply_credits where profile_id=$1::uuid`, profileID)
		_ = database.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id=$1::uuid`, profileID)
	}()
	appIDs := make([]string, 2)
	for i := range appIDs {
		if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_applications
      (profile_id, status, job_title, job_company, source_url, kit_ready)
      values ($1::uuid, 'saved', 'Engineer', 'Example', $2, true) returning id::text`,
			profileID, fmt.Sprintf("https://jobs.example.test/apply/%d", i)).Scan(&appIDs[i]); err != nil {
			t.Fatal(err)
		}
	}
	p := &profile.Profile{ID: profileID, IsAdmin: true}
	h := NewHandler(repo, fakeAuth{p: p}, nil, aiApplyProfiles{p: p}, nil, nil)
	grant := h.monthlyApplyCredits(ctx, p)
	balance, err := h.creditBalance(ctx, p, grant)
	if err != nil || balance < 1 {
		t.Fatalf("initial credit balance %d: %v", balance, err)
	}
	if _, ok, err := repo.AdjustCredits(ctx, profileID, 1-balance, "ai_apply_test", "one-credit", 0); err != nil || !ok {
		t.Fatalf("leave one credit: %v, %t", err, ok)
	}
	store := &countBarrierAIApplyStore{aiApplyStore: repo, wait: make(chan struct{})}
	type queuedResult struct {
		created bool
		skip    *aiApplySkip
		err     error
	}
	results := make(chan queuedResult, len(appIDs))
	for _, appID := range appIDs {
		go func(id string) {
			_, created, skip, err := h.queueAIApplyForApplication(ctx, store, p, id, "manual", nil)
			results <- queuedResult{created: created, skip: skip, err: err}
		}(appID)
	}
	created, creditLimited := 0, 0
	for range appIDs {
		result := <-results
		if result.err != nil {
			t.Fatal(result.err)
		}
		if result.created {
			created++
		} else if result.skip != nil && result.skip.Reason == noApplicationCreditsMessage {
			creditLimited++
		} else {
			t.Fatalf("unexpected queue outcome: %+v", result)
		}
	}
	if created != 1 || creditLimited != 1 {
		t.Fatalf("last credit reserved %d times; credit-limited=%d", created, creditLimited)
	}
	counts, err := repo.CountAIApplyRuns(ctx, profileID)
	if err != nil || counts[aiRunQueued] != 1 {
		t.Fatalf("queued runs=%v, error=%v", counts, err)
	}
	var emailAppID string
	if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_applications
      (profile_id, status, job_title, job_company)
      values ($1::uuid, 'saved', 'Email role', 'Example') returning id::text`, profileID).Scan(&emailAppID); err != nil {
		t.Fatal(err)
	}
	prepared, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{
		ApplicationID: emailAppID, ProfileID: profileID,
		FromAddress: "candidate@careers.example.test", ToAddress: "jobs@employer.example.test",
		Subject: "Application", BodyText: "Hello", JobTitle: "Email role", JobCompany: "Example",
	})
	if err != nil || prepared.Disposition != EmailApplyOutOfCredits || prepared.Balance != 1 {
		t.Fatalf("email spend while browser credit is reserved: %+v, error=%v", prepared, err)
	}
	remaining, err := repo.GetCreditBalance(ctx, profileID, 0)
	if err != nil || remaining != 1 {
		t.Fatalf("balance after blocked email=%d, error=%v", remaining, err)
	}
	activeRuns, err := repo.ListAIApplyActiveRuns(ctx, profileID, 10)
	if err != nil || len(activeRuns) != 1 {
		t.Fatalf("active runs before cross-channel check=%v, error=%v", activeRuns, err)
	}
	if _, ok, err := repo.AdjustCredits(ctx, profileID, 1, "ai_apply_test", "same-app-extra-credit", 0); err != nil || !ok {
		t.Fatalf("add unreserved credit: %v, %t", err, ok)
	}
	_, err = repo.PrepareEmailApply(ctx, EmailApplyPrepare{
		ApplicationID: activeRuns[0].ApplicationID, ProfileID: profileID,
		FromAddress: "candidate@careers.example.test", ToAddress: "jobs@employer.example.test",
		Subject: "Application", BodyText: "Hello", JobTitle: "Engineer", JobCompany: "Example",
	})
	if !errors.Is(err, errAIApplyRunOpen) {
		t.Fatalf("email preparation for queued browser application: %v", err)
	}
	if _, ok, err := repo.AdjustCredits(ctx, profileID, -1, "ai_apply_test", "same-app-extra-credit-reset", 0); err != nil || !ok {
		t.Fatalf("restore one credit: %v, %t", err, ok)
	}
	canceledAppID := appIDs[0]
	if canceledAppID == activeRuns[0].ApplicationID {
		canceledAppID = appIDs[1]
	}
	canceledRun, runCreated, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: canceledAppID, Origin: "manual", Channel: "browser",
		Status: aiRunCanceled, ApplyURL: "https://jobs.example.test/apply/retry",
	})
	if err != nil || !runCreated {
		t.Fatalf("seed canceled run: created=%t error=%v", runCreated, err)
	}
	if _, err := repo.RequeueAIApplyRun(ctx, profileID, canceledRun.ID, false); !errors.Is(err, errAIApplyQueueCapacity) {
		t.Fatalf("retry while credit reserved: %v", err)
	}
	if _, err := repo.FinishAIApplyRun(ctx, profileID, activeRuns[0].ID, aiRunCanceled,
		"test reset", "", false, []string{aiRunQueued}, ""); err != nil {
		t.Fatal(err)
	}
	retried, err := repo.RequeueAIApplyRun(ctx, profileID, canceledRun.ID, false)
	if err != nil || retried == nil || retried.Status != aiRunQueued {
		t.Fatalf("retry after credit freed: run=%+v error=%v", retried, err)
	}
	if _, err := repo.FinishAIApplyRun(ctx, profileID, retried.ID, aiRunNeedsUser,
		"needs confirmation", "", false, []string{aiRunQueued}, ""); err != nil {
		t.Fatal(err)
	}
	retried, err = repo.RequeueAIApplyRun(ctx, profileID, canceledRun.ID, false)
	if err != nil || retried == nil || retried.Status != aiRunQueued {
		t.Fatalf("retry existing needs-user reservation: run=%+v error=%v", retried, err)
	}
	if _, err := repo.FinishAIApplyRun(ctx, profileID, retried.ID, aiRunCanceled,
		"test reset", "", false, []string{aiRunQueued}, ""); err != nil {
		t.Fatal(err)
	}
	var browserAppID string
	if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_applications
      (profile_id, status, job_title, job_company, source_url, kit_ready)
      values ($1::uuid, 'saved', 'Browser role', 'Example', 'https://jobs.example.test/apply/race', true)
      returning id::text`, profileID).Scan(&browserAppID); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	browserDone := make(chan queuedResult, 1)
	emailDone := make(chan struct {
		result EmailApplyPrepareResult
		err    error
	}, 1)
	go func() {
		<-start
		_, created, skip, err := h.queueAIApplyForApplication(ctx, repo, p, browserAppID, "manual", nil)
		browserDone <- queuedResult{created: created, skip: skip, err: err}
	}()
	go func() {
		<-start
		result, err := repo.PrepareEmailApply(ctx, EmailApplyPrepare{
			ApplicationID: emailAppID, ProfileID: profileID,
			FromAddress: "candidate@careers.example.test", ToAddress: "jobs@employer.example.test",
			Subject: "Application", BodyText: "Hello", JobTitle: "Email role", JobCompany: "Example",
		})
		emailDone <- struct {
			result EmailApplyPrepareResult
			err    error
		}{result: result, err: err}
	}()
	close(start)
	browser := <-browserDone
	email := <-emailDone
	if browser.err != nil || email.err != nil {
		t.Fatalf("cross-channel queue errors: browser=%v email=%v", browser.err, email.err)
	}
	emailReady := email.result.Disposition == EmailApplyReady
	if browser.created == emailReady {
		t.Fatalf("one credit admitted browser=%t and email=%s", browser.created, email.result.Disposition)
	}
	if !browser.created && (browser.skip == nil || browser.skip.Reason != noApplicationCreditsMessage) {
		t.Fatalf("browser loser did not report credit limit: %+v", browser)
	}
	if !emailReady && email.result.Disposition != EmailApplyOutOfCredits {
		t.Fatalf("email loser did not report credit limit: %+v", email.result)
	}
}

func TestAIApplyEventStopsAfterApplicationStatusChange(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	repo := NewRepository(db)
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_runs where profile_id=$1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_applications where profile_id=$1::uuid`, profileID)
		_ = database.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id=$1::uuid`, profileID)
	}()
	var appID string
	if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_applications
      (profile_id, status, job_title, job_company, source_url, kit_ready)
      values ($1::uuid, 'saved', 'Engineer', 'Example', 'https://jobs.example.test/apply', true)
      returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	run, created, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: appID, Origin: "manual", Channel: "browser",
		Status: aiRunQueued, ApplyURL: "https://jobs.example.test/apply",
	})
	if err != nil || !created {
		t.Fatalf("create run: created=%t error=%v", created, err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs
      set status='running', runner_id='runner-1', lease_expires_at=now()+interval '1 minute'
      where id=$1::uuid`, run.ID); err != nil {
		t.Fatal(err)
	}
	step := AIApplyStep{At: time.Now().UTC(), Step: "open", Detail: "Opened page"}
	if updated, err := repo.AppendAIApplyStep(ctx, profileID, run.ID, "runner-1", step, time.Minute); err != nil || updated == nil {
		t.Fatalf("event while saved: run=%+v error=%v", updated, err)
	}
	notes := "Preparing for interview"
	if _, err := repo.UpdateApplication(ctx, appID, profileID, ApplicationUpdate{Notes: &notes}); err != nil {
		t.Fatalf("update notes while running: %v", err)
	}
	if current, err := repo.GetAIApplyRun(ctx, profileID, run.ID); err != nil || current == nil || current.Status != aiRunRunning {
		t.Fatalf("notes canceled active run: run=%+v error=%v", current, err)
	}
	status := "applied"
	if app, err := repo.UpdateApplication(ctx, appID, profileID, ApplicationUpdate{Status: &status}); err != nil || app == nil || app.Status != status {
		t.Fatalf("mark applied: app=%+v error=%v", app, err)
	}
	if current, err := repo.GetAIApplyRun(ctx, profileID, run.ID); err != nil || current == nil || current.Status != aiRunCanceled || current.Reason != "application moved to applied" {
		t.Fatalf("status change did not close active run: run=%+v error=%v", current, err)
	}
	step.Step = "submit"
	step.Detail = "Submitting the application"
	if updated, err := repo.AppendAIApplyStep(ctx, profileID, run.ID, "runner-1", step, time.Minute); err != nil || updated != nil {
		t.Fatalf("event after application applied: run=%+v error=%v", updated, err)
	}
	status = "saved"
	if _, err := repo.UpdateApplication(ctx, appID, profileID, ApplicationUpdate{Status: &status}); err != nil {
		t.Fatalf("reopen application: %v", err)
	}
	next, created, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
		ProfileID: profileID, ApplicationID: appID, Origin: "manual", Channel: "browser",
		Status: aiRunQueued, ApplyURL: "https://jobs.example.test/apply",
	})
	if err != nil || !created {
		t.Fatalf("create second run: created=%t error=%v", created, err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs
      set status='running', runner_id='runner-2', lease_expires_at=now()+interval '1 minute'
      where id=$1::uuid`, next.ID); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	updateDone := make(chan error, 1)
	type submitResult struct {
		claimed bool
		err     error
	}
	submitDone := make(chan submitResult, 1)
	status = "applied"
	go func() {
		<-start
		_, err := repo.UpdateApplication(ctx, appID, profileID, ApplicationUpdate{Status: &status})
		updateDone <- err
	}()
	go func() {
		<-start
		_, claimed, err := repo.SubmitRunnerAIApplyRun(ctx, profileID, next.ID, "runner-2", "Submitted")
		submitDone <- submitResult{claimed: claimed, err: err}
	}()
	close(start)
	var submitted submitResult
	select {
	case err := <-updateDone:
		if err != nil {
			t.Fatalf("concurrent status update: %v", err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	select {
	case submitted = <-submitDone:
		if submitted.err != nil {
			t.Fatalf("concurrent runner submission: %v", submitted.err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	current, err := repo.GetAIApplyRun(ctx, profileID, next.ID)
	if err != nil || current == nil ||
		(current.Status != aiRunCanceled && current.Status != aiRunSubmitted) ||
		(current.Status == aiRunSubmitted) != submitted.claimed {
		t.Fatalf("concurrent final run=%+v claimed=%t error=%v", current, submitted.claimed, err)
	}
}

func TestAIApplyHistoryPagination(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_runs where profile_id = $1::uuid`, profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_applications where profile_id = $1::uuid`, profileID)
		_ = database.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, profileID)
	}()
	var applicationID string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', 'History role', 'Example') returning id::text`, profileID).Scan(&applicationID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	for range 120 {
		if _, _, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
			ProfileID: profileID, ApplicationID: applicationID, Status: aiRunSubmitted,
			ApplyURL: "https://jobs.example.test/apply", ATSProvider: "generic", SiteKey: "generic:jobs.example.test",
		}); err != nil {
			t.Fatal(err)
		}
	}
	searchWindow, err := repo.SearchAIApplyRuns(ctx, profileID, AIApplyRunSearch{Limit: 121})
	if err != nil || len(searchWindow) != 120 {
		t.Fatalf("expanded search window = %d, error = %v", len(searchWindow), err)
	}
	handler := NewHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID}}, nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	handler.handleAIApplySearch(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/search?limit=121", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("expanded activity search returned %d: %s", rec.Code, rec.Body.String())
	}
	var searched struct {
		Runs    []AIApplyRun `json:"runs"`
		HasMore bool         `json:"hasMore"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &searched); err != nil {
		t.Fatal(err)
	}
	if len(searched.Runs) != 120 || searched.HasMore {
		t.Fatalf("expanded activity response has %d runs, hasMore=%v", len(searched.Runs), searched.HasMore)
	}
	for _, limit := range []string{"0", "200", "invalid"} {
		rec := httptest.NewRecorder()
		handler.handleAIApplySearch(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/ai-apply/search?limit="+limit, nil))
		if rec.Code != http.StatusBadRequest {
			t.Fatalf("invalid activity limit %q returned %d", limit, rec.Code)
		}
	}
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set created_at = now() - interval '45 days'
where profile_id = $1::uuid`, profileID); err != nil {
		t.Fatal(err)
	}
	counts, err := repo.CountAIApplyRuns(ctx, profileID)
	if err != nil || counts[aiRunSubmitted] != 120 {
		t.Fatalf("all-time submitted count = %d, error = %v", counts[aiRunSubmitted], err)
	}
	finished := time.Date(2026, time.November, 11, 12, 0, 0, 0, time.UTC)
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs set finished_at = $2 where profile_id = $1::uuid`, profileID, finished); err != nil {
		t.Fatal(err)
	}
	latest, err := repo.ListAIApplyRuns(ctx, profileID, 100)
	if err != nil || len(latest) != 100 {
		t.Fatalf("latest runs = %d, error = %v", len(latest), err)
	}
	seen := map[string]bool{}
	var beforeAt *time.Time
	beforeID := ""
	for _, want := range []int{51, 51, 18} {
		page, err := repo.ListAIApplyHistory(ctx, profileID, beforeAt, beforeID, 51)
		if err != nil || len(page) != want {
			t.Fatalf("history page = %d, want %d, error = %v", len(page), want, err)
		}
		for _, run := range page {
			if seen[run.ID] {
				t.Fatalf("history repeated run %s", run.ID)
			}
			seen[run.ID] = true
		}
		last := page[len(page)-1]
		beforeAt, beforeID = last.FinishedAt, last.ID
	}
	if len(seen) != 120 {
		t.Fatalf("history covered %d of 120 runs", len(seen))
	}
	// The live window and first older page use the same finish-time/ID order.
	older, err := repo.ListAIApplyHistory(ctx, profileID, latest[len(latest)-1].FinishedAt, latest[len(latest)-1].ID, 51)
	if err != nil || len(older) != 20 {
		t.Fatalf("older runs after live window = %d, error = %v", len(older), err)
	}
	liveIDs := map[string]bool{}
	for _, run := range latest {
		liveIDs[run.ID] = true
	}
	for _, run := range older {
		if liveIDs[run.ID] {
			t.Fatalf("older history repeated live run %s", run.ID)
		}
	}
	for _, status := range []string{aiRunQueued, aiRunNeedsUser, aiRunRunning} {
		var activeApplicationID string
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', 'Active role', 'Example') returning id::text`, profileID).Scan(&activeApplicationID); err != nil {
			t.Fatal(err)
		}
		if _, _, err := repo.CreateAIApplyRun(ctx, AIApplyRunInput{
			ProfileID: profileID, ApplicationID: activeApplicationID, Status: status,
			ApplyURL: "https://jobs.example.test/apply", ATSProvider: "generic", SiteKey: "generic:jobs.example.test",
		}); err != nil {
			t.Fatal(err)
		}
	}
	live, err := repo.ListAIApplyRuns(ctx, profileID, 100)
	if err != nil || len(live) != 100 || live[0].Status != aiRunNeedsUser || live[1].Status != aiRunRunning || live[2].Status != aiRunQueued {
		t.Fatalf("active-first live window = %d, error = %v", len(live), err)
	}
	for _, run := range live[3:] {
		if run.Status != aiRunSubmitted {
			t.Fatalf("live window included unexpected status %q", run.Status)
		}
	}
	activePage, err := repo.ListAIApplyActiveRuns(ctx, profileID, 2)
	if err != nil || len(activePage) != 2 || activePage[0].Status != aiRunNeedsUser || activePage[1].Status != aiRunRunning {
		t.Fatalf("active page = %d, error = %v", len(activePage), err)
	}
	activePage, err = repo.ListAIApplyActiveRuns(ctx, profileID, 10)
	if err != nil || len(activePage) != 3 || activePage[2].Status != aiRunQueued {
		t.Fatalf("complete active page = %d, error = %v", len(activePage), err)
	}
	older, err = repo.ListAIApplyHistory(ctx, profileID, live[len(live)-1].FinishedAt, live[len(live)-1].ID, 51)
	if err != nil || len(older) != 23 {
		t.Fatalf("older runs after active-first window = %d, error = %v", len(older), err)
	}
	if _, err := db.Pool().Exec(ctx, `
with applications as (
  insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
  select $1::uuid, 'saved', 'Queued role', 'Example' from generate_series(1, 101)
  returning id
)
insert into jobs.jobtrace_ai_apply_runs
  (profile_id, application_id, status, apply_url, ats_provider, site_key)
select $1::uuid, id, 'queued', 'https://jobs.example.test/apply', 'generic', 'generic:jobs.example.test'
from applications`, profileID); err != nil {
		t.Fatal(err)
	}
	activePage, err = repo.ListAIApplyActiveRuns(ctx, profileID, 100)
	if err != nil || len(activePage) != 100 {
		t.Fatalf("first 100 active runs = %d, error = %v", len(activePage), err)
	}
	activePage, err = repo.ListAIApplyActiveRuns(ctx, profileID, 150)
	if err != nil || len(activePage) != 104 {
		t.Fatalf("expanded active runs = %d, error = %v", len(activePage), err)
	}
	seenActive := make(map[string]string, len(activePage))
	for _, run := range activePage {
		if seenActive[run.ID] != "" || (run.Status != aiRunQueued && run.Status != aiRunRunning && run.Status != aiRunNeedsUser) {
			t.Fatalf("expanded active page contains repeated or finished run %s (%s)", run.ID, run.Status)
		}
		seenActive[run.ID] = run.Status
	}
	openApplications, err := repo.ListOpenAIApplyApplications(ctx, profileID)
	if err != nil || len(openApplications) != 104 {
		t.Fatalf("active application IDs = %d, error = %v", len(openApplications), err)
	}
	openIDs := make(map[string]bool, len(openApplications))
	for _, item := range openApplications {
		if item.ApplicationID == "" || item.Status == "" || seenActive[item.RunID] != item.Status || openIDs[item.ApplicationID] {
			t.Fatalf("unexpected active application mapping: %+v", item)
		}
		openIDs[item.ApplicationID] = true
	}
	otherOpen, err := repo.ListOpenAIApplyApplications(ctx, uuid.NewString())
	if err != nil || len(otherOpen) != 0 {
		t.Fatalf("other profile active application IDs = %d, error = %v", len(otherOpen), err)
	}
}

type aiApplyResumes struct{ fakeResumeSource }

func (aiApplyResumes) LatestResumeIDForOwner(context.Context, string) (string, bool, error) {
	return "a1a1a1a1-0000-4000-8000-00000000b1b1", true, nil
}

func (aiApplyResumes) ResumeFileForOwner(context.Context, string, string) (string, string, []byte, bool, error) {
	return "Sam_Rivera_Resume.pdf", "application/pdf", []byte("%PDF-1.4 sam"), true, nil
}

type aiApplyProfiles struct{ p *profile.Profile }

type aiApplyDBProviderProfiles struct {
	*memoryAIProviderStore
	p *profile.Profile
}

func (f aiApplyDBProviderProfiles) ProfileByID(context.Context, string) (*profile.Profile, error) {
	return f.p, nil
}

// IsAIPlatformEligible answers for the wrapped profile.
func (f aiApplyDBProviderProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return f.p.HasStaffEntitlements(), nil
}

func (aiApplyProfiles) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}

func (f aiApplyProfiles) ProfileByID(context.Context, string) (*profile.Profile, error) {
	return f.p, nil
}

// IsAIPlatformEligible mirrors profile.Repository: only staff spend the platform key.
func (f aiApplyProfiles) IsAIPlatformEligible(context.Context, string) (bool, error) {
	return f.p.HasStaffEntitlements(), nil
}

// TestAIApplyEndToEnd drives the whole AI Apply contract against a real
// database: queue from the web app, claim and work the run as the browser
// runner, read a verification code from the apply inbox, submit, and check
// the application, credit ledger, site account, and notification.
// The incremental expanded-queue read runs the real SQL on the migrated schema:
// only the caller's runs written since the cursor come back (open ones, and ones
// that left the open set), with the columns later migrations added.
func TestAIApplyActiveChangesReadsOnlyRecentRunsOfTheCaller(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	profileID, otherProfileID := uuid.NewString(), uuid.NewString()
	for _, id := range []string{profileID, otherProfileID} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
		defer func(id string) {
			bg := context.Background()
			_ = database.CleanProfileJobsData(bg, db.Pool(), id)
			_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, id)
		}(id)
	}
	application := func(owner, title string) string {
		var id string
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', $2, 'Change Co') returning id::text`, owner, title).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	insertRun := func(owner, app, status string, updated time.Time, finished *time.Time, totalAttempts int) string {
		var id string
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_runs
  (profile_id, application_id, status, queued_at, updated_at, finished_at, attempts, total_attempts)
values ($1::uuid, $2::uuid, $3, $4, $4, $5, least($6, 3), $6)
returning id::text`, owner, app, status, updated, finished, totalAttempts).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	now := time.Now().UTC()
	old := now.Add(-2 * time.Hour)
	finishedApp := application(profileID, "Finished role")
	insertRun(profileID, application(profileID, "Waiting role"), aiRunQueued, old, nil, 0)
	running := insertRun(profileID, application(profileID, "Running role"), aiRunRunning, now, nil, 4)
	submitted := insertRun(profileID, finishedApp, aiRunSubmitted, now, &now, 1)
	insertRun(profileID, finishedApp, aiRunFailed, old, &old, 1)
	canceled := insertRun(profileID, finishedApp, aiRunCanceled, now, nil, 0)
	insertRun(otherProfileID, application(otherProfileID, "Other role"), aiRunQueued, now, nil, 0)

	repo := NewRepository(db)
	cursor, openTotal, err := repo.AIApplyActiveCursor(ctx, profileID)
	if err != nil || openTotal != 2 || cursor.Before(now) {
		t.Fatalf("cursor = %v, open total = %d, error = %v", cursor, openTotal, err)
	}
	changes, err := repo.ListAIApplyActiveChanges(ctx, profileID, now.Add(-time.Minute), aiApplyActivePageMax+1)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]AIApplyRun{}
	for _, run := range changes {
		got[run.ID] = run
	}
	if len(changes) != 3 || got[running].ID == "" || got[submitted].ID == "" || got[canceled].ID == "" {
		t.Fatalf("changes = %+v, want the running, submitted and canceled runs", changes)
	}
	if got[running].TotalAttempts != 4 || got[running].Attempts != 3 || got[running].JobTitle != "Running role" {
		t.Fatalf("running run = %+v", got[running])
	}
	if limited, err := repo.ListAIApplyActiveChanges(ctx, profileID, now.Add(-time.Minute), 1); err != nil || len(limited) != 1 {
		t.Fatalf("limited changes = %d, error = %v", len(limited), err)
	}
}

func TestAIApplySearchAcrossHistory(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	profileID, otherProfileID := uuid.NewString(), uuid.NewString()
	for _, id := range []string{profileID, otherProfileID} {
		if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
		defer func(id string) {
			bg := context.Background()
			_ = database.CleanProfileJobsData(bg, db.Pool(), id)
			_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, id)
		}(id)
	}
	application := func(owner, title string) string {
		var id string
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'saved', $2, 'Rare Employer') returning id::text`, owner, title).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	targetApp := application(profileID, "Rare Platform Engineer")
	fillerApp := application(profileID, "Common Engineer")
	otherApp := application(otherProfileID, "Rare Platform Engineer")
	insertRun := func(owner, app, status, origin string, at time.Time, steps string) string {
		var id string
		if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_ai_apply_runs
  (profile_id, application_id, status, origin, site_key, ats_provider, steps, queued_at, updated_at)
values ($1::uuid, $2::uuid, $3, $4, 'workday:rare.example.test', 'workday', $5::jsonb, $6, $6)
returning id::text`, owner, app, status, origin, steps, at).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	old := time.Now().UTC().Add(-60 * 24 * time.Hour)
	targetIDs := []string{
		insertRun(profileID, targetApp, aiRunSubmitted, "auto", old, `[{"step":"answers","detail":"Answered 1 of 1 question · 1 AI via Anthropic"}]`),
		insertRun(profileID, targetApp, aiRunFailed, "manual", old.Add(time.Minute), `[]`),
		insertRun(profileID, targetApp, aiRunCanceled, "auto", old.Add(2*time.Minute), `[]`),
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs set ai_providers = array['anthropic'] where id = $1::uuid`, targetIDs[0]); err != nil {
		t.Fatal(err)
	}
	insertRun(otherProfileID, otherApp, aiRunSubmitted, "auto", old.Add(3*time.Minute), `[]`)
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_ai_apply_runs
  (profile_id, application_id, status, origin, site_key, ats_provider, updated_at)
select $1::uuid, $2::uuid, 'submitted', 'manual', 'generic:common.example.test', 'generic',
       now() - (n || ' minutes')::interval
from generate_series(1, 110) n`, profileID, fillerApp); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	live, err := repo.ListAIApplyRuns(ctx, profileID, 100)
	if err != nil || len(live) != 100 {
		t.Fatalf("live window = %d, error = %v", len(live), err)
	}
	for _, run := range live {
		for _, id := range targetIDs {
			if run.ID == id {
				t.Fatalf("old target %s appeared in live window", id)
			}
		}
	}
	search := AIApplyRunSearch{Query: "rare.example.test", Limit: 2}
	first, err := repo.SearchAIApplyRuns(ctx, profileID, search)
	if err != nil || len(first) != 2 || first[0].ID != targetIDs[2] || first[1].ID != targetIDs[1] {
		t.Fatalf("first search page = %+v, error = %v", first, err)
	}
	search.BeforeAt, search.BeforeID = &first[1].UpdatedAt, first[1].ID
	second, err := repo.SearchAIApplyRuns(ctx, profileID, search)
	if err != nil || len(second) != 1 || second[0].ID != targetIDs[0] {
		t.Fatalf("second search page = %+v, error = %v", second, err)
	}
	for _, tc := range []struct {
		filter AIApplyRunSearch
		want   string
	}{
		{AIApplyRunSearch{Query: "rare platform", Limit: 2}, targetIDs[2]},
		{AIApplyRunSearch{Query: "Anthropic", Limit: 2}, targetIDs[0]},
		{AIApplyRunSearch{Query: "rare", Status: aiRunFailed, Limit: 2}, targetIDs[1]},
		{AIApplyRunSearch{Query: "rare.example.test", Origin: "manual", Limit: 2}, targetIDs[1]},
		{AIApplyRunSearch{Query: "rare", OldestFirst: true, Limit: 2}, targetIDs[0]},
	} {
		page, err := repo.SearchAIApplyRuns(ctx, profileID, tc.filter)
		if err != nil || len(page) == 0 || page[0].ID != tc.want {
			t.Fatalf("search %+v = %+v, error = %v; want first %s", tc.filter, page, err, tc.want)
		}
	}
	for _, literal := range []string{"%", "_"} {
		page, err := repo.SearchAIApplyRuns(ctx, profileID, AIApplyRunSearch{Query: literal, Limit: 2})
		if err != nil || len(page) != 0 {
			t.Fatalf("literal search %q = %d, error = %v", literal, len(page), err)
		}
	}
	activeApp := application(profileID, "Live AI role")
	activeID := insertRun(profileID, activeApp, aiRunRunning, "manual", time.Now().UTC(), `[]`)
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set runner_id = 'search-runner', lease_expires_at = now() + interval '5 minutes'
where id = $1::uuid`, activeID); err != nil {
		t.Fatal(err)
	}
	if updated, err := repo.AppendAIApplyStep(ctx, profileID, activeID, "search-runner", AIApplyStep{
		Step: "answers", Providers: []string{"platform", "anthropic"},
	}, time.Minute); err != nil || updated == nil {
		t.Fatalf("append provider event = %+v, error = %v", updated, err)
	}
	if updated, err := repo.AppendAIApplyStep(ctx, profileID, activeID, "search-runner", AIApplyStep{Step: "next"}, time.Minute); err != nil || updated == nil {
		t.Fatalf("append ordinary event = %+v, error = %v", updated, err)
	}
	for _, provider := range []string{"platform", "anthropic"} {
		found, err := repo.SearchAIApplyRuns(ctx, profileID, AIApplyRunSearch{Query: provider, Status: aiRunRunning, Limit: 2})
		if err != nil || len(found) != 1 || found[0].ID != activeID {
			t.Fatalf("provider %s search = %+v, error = %v", provider, found, err)
		}
	}
}

func TestAIApplyEndToEnd(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	defer relaxAIApplyPacing(t, db)()
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	t.Setenv("SECRETS_ENCRYPTION_KEY", base64.StdEncoding.EncodeToString(key))
	ctx := context.Background()
	repo := NewRepository(db)
	repo.SetProfileLookup(dbProfileLookup{repo: repo})

	const (
		profileID = "a1a1a1a1-0000-4000-8000-00000000a1a1"
		companyID = "a1a1a1a1-0000-4000-8000-00000000c0c0"
	)
	cleanup := func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_ai_apply_site_pacing where site_key in ($1, $2)`, "workday:acme.wd5.myworkdayjobs.com", "lever:jobs.lever.co/acme")
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_jobs where company_id = $1::uuid`, companyID)
		_, _ = db.Pool().Exec(bg, `delete from jobs.jobtrace_companies where id = $1::uuid`, companyID)
		_ = database.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(bg, `delete from identity.users where id = $1::uuid`, profileID)
	}
	cleanup()
	defer cleanup()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_companies (id, name, slug, ats_provider, board_token, poll_enabled)
values ($1::uuid, 'Acme Robotics', 'acme-robotics-ai-apply-test', 'workday', 'acme.wd5/External', false)`, companyID); err != nil {
		t.Fatal(err)
	}
	var jobID string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_jobs (company_id, external_id, title, role_category, status, hidden, apply_url, description)
values ($1::uuid, 'ai-apply-1', 'Platform Engineer', 'backend', 'active', false,
  'https://acme.wd5.myworkdayjobs.com/External/job/Remote/Platform-Engineer_R1/apply', 'Build Go services.')
returning id::text`, companyID).Scan(&jobID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.UpsertApplicantProfile(ctx, profileID, ApplicantProfile{
		FullName: "Sam Rivera", Email: "sam@personal.example", Phone: "+1 555 0100", WorkAuthorized: boolPtrValue(true),
		NeedsSponsorship: boolPtrValue(false), AuthorizedCountries: []string{"United States"},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateAnswer(ctx, profileID, "general", "Are you 18 years of age or older?", "Yes", true); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateAnswer(ctx, profileID, "general", "Email address", "sam@personal.example", true); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateAnswer(ctx, profileID, "motivation", "Why do you want to work here?", "I admire another employer's product.", false); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateAnswer(ctx, profileID, "experience", "Describe your experience with Python.", "I used Python on a production team.", false); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateAnswer(ctx, profileID, "experience", "Describe a project you led.", "I led [[project]].", false); err != nil {
		t.Fatal(err)
	}

	staff := &profile.Profile{ID: profileID, Email: "sam@personal.example", IsAdmin: true}
	h := NewHandler(repo, fakeAuth{p: staff}, &aiApplyResumes{}, aiApplyProfiles{p: staff}, nil, nil)
	h.SetFileStore(&fakeDurableJobsFileStore{durable: true})
	configureHealthyApplyInbox(h)
	mux := http.NewServeMux()
	h.Register(mux)
	call := func(method, path, token string, body any, runnerID ...string) (int, map[string]any, []byte) {
		t.Helper()
		var reader io.Reader
		if body != nil {
			raw, _ := json.Marshal(body)
			reader = bytes.NewReader(raw)
		}
		req := httptest.NewRequest(method, path, reader)
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		if len(runnerID) > 0 {
			req.Header.Set("X-AI-Apply-Runner-Id", runnerID[0])
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		raw := rec.Body.Bytes()
		out := map[string]any{}
		_ = json.Unmarshal(raw, &out)
		return rec.Code, out, raw
	}

	// Explicit AI Apply actions auto-enable AI Apply even when previously paused,
	// so users are never blocked by a separate toggle when queuing a selected role.
	if code, out, _ := call("PUT", "/api/jobs/ai-apply/settings", "", map[string]any{"enabled": false, "mode": "manual", "acceptRequiredConsents": true}); code != 200 {
		t.Fatalf("settings %d %v", code, out)
	}
	if code, _, _ := call("POST", "/api/jobs/ai-apply/autopick", "", nil); code != http.StatusNotFound {
		t.Fatalf("retired autopick returned %d", code)
	}
	if s, err := repo.GetAIApplySettings(ctx, profileID); err != nil || s.Enabled {
		t.Fatalf("retired autopick changed paused AI Apply: %+v %v", s, err)
	}
	if code, _, _ := call("GET", "/api/jobs/ai-apply/site-password", "", nil); code != http.StatusNotFound && code != http.StatusMethodNotAllowed {
		t.Fatalf("the shared default password endpoint is retired, got %d", code)
	}
	code, out, _ := call("POST", "/api/jobs/ai-apply/runs", "", map[string]any{"jobIds": []string{jobID}})
	if code != 200 {
		t.Fatalf("queue from paused returned %d %v, want 200 (auto-enabled)", code, out)
	}
	if s, err := repo.GetAIApplySettings(ctx, profileID); err != nil || !s.Enabled {
		t.Fatalf("queue did not auto-enable AI Apply: %+v %v", s, err)
	}
	queued, _ := out["queued"].([]any)
	if len(queued) != 1 || out["newlyQueued"] != float64(1) {
		t.Fatalf("queued %v skipped %v", out["queued"], out["skipped"])
	}
	run := queued[0].(map[string]any)
	runID := run["id"].(string)
	if ids, ok := out["newlyQueuedIds"].([]any); !ok || len(ids) != 1 || ids[0] != runID {
		t.Fatalf("newly queued run IDs = %v, want %s", ids, runID)
	}
	unfinishedLetter, err := repo.CreateCoverLetter(ctx, profileID, &jobID, "Draft", "Platform Engineer", "Acme Robotics", "Dear team, [[specific achievement]]", "professional", "manual", "")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_applications set cover_letter_id = $1::uuid where id = $2::uuid`, unfinishedLetter.ID, run["applicationId"].(string)); err != nil {
		t.Fatal(err)
	}
	if run["atsProvider"] != "workday" || run["siteKey"] != "workday:acme.wd5.myworkdayjobs.com" || run["status"] != "queued" {
		t.Fatalf("queued run %v", run)
	}
	if code, activity, _ := call("GET", "/api/jobs/ai-apply/activity", "", nil); code != 200 ||
		activity["identity"] != nil || activity["accounts"] != nil ||
		activity["counts"].(map[string]any)["queued"] != float64(1) ||
		activity["runs"].([]any)[0].(map[string]any)["id"] != runID {
		t.Fatalf("activity %d %v", code, activity)
	}
	// Queuing an already-open run is idempotent even when no credits remain.
	availableCredits, err := repo.GetCreditBalance(ctx, profileID, 0)
	if err != nil || availableCredits <= 0 {
		t.Fatalf("credits before duplicate queue %d %v", availableCredits, err)
	}
	if remaining, ok, err := repo.AdjustCredits(ctx, profileID, -availableCredits, "ai_apply_test", "duplicate-debit", 0); err != nil || !ok || remaining != 0 {
		t.Fatalf("deplete credits %d %t %v", remaining, ok, err)
	}
	if _, again, _ := call("POST", "/api/jobs/ai-apply/runs", "", map[string]any{
		"jobIds": []string{jobID, jobID}, "applicationIds": []string{run["applicationId"].(string)},
	}); len(again["queued"].([]any)) != 1 ||
		again["queued"].([]any)[0].(map[string]any)["id"] != runID ||
		again["newlyQueued"] != float64(0) {
		t.Fatalf("requeue %v", again)
	}
	if restored, ok, err := repo.AdjustCredits(ctx, profileID, availableCredits, "ai_apply_test", "duplicate-restore", 0); err != nil || !ok || restored != availableCredits {
		t.Fatalf("restore credits %d %t %v", restored, ok, err)
	}

	// Runner: connect, claim, and read the packet.
	token, prefix, err := newExtensionToken()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreateExtensionDevice(ctx, profileID, "test", extensionTokenHash(token), prefix, allExtensionScopes, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	if code, out, _ := call("GET", "/api/extension/v1/ai-apply/status", token, nil); code != 200 || out["queued"] != float64(1) {
		t.Fatalf("status %d %v", code, out)
	}
	readyMail := h.mail
	h.mail = nil
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-1"}); code != http.StatusServiceUnavailable {
		t.Fatalf("unavailable inbox must hold the queue, got %d", code)
	}
	if waiting, err := repo.GetAIApplyRun(ctx, profileID, runID); err != nil || waiting == nil || waiting.Status != aiRunQueued || waiting.Attempts != 0 {
		t.Fatalf("inbox outage consumed a runner attempt: error=%v", err)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-1"}); code != http.StatusServiceUnavailable {
		t.Fatalf("second claim without delivery = %d", code)
	}
	notes, err := repo.ListNotifications(ctx, profileID, NotificationFilter{Search: "AI Apply is waiting", UpdatesOnly: true})
	if err != nil || len(notes.Notifications) != 1 || notes.Notifications[0].ReadAt != nil {
		t.Fatalf("queue outage must create one unread notification, got %+v, %v", notes, err)
	}
	h.mail = readyMail
	code, out, _ = call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-1"})
	if code != 200 || out["packet"] == nil {
		t.Fatalf("claim %d %v", code, out)
	}
	notes, err = repo.ListNotifications(ctx, profileID, NotificationFilter{Search: "AI Apply is waiting", UpdatesOnly: true})
	if err != nil || len(notes.Notifications) != 0 {
		t.Fatalf("recovered queue still has an outage alert: %+v, %v", notes, err)
	}
	packet := out["packet"].(map[string]any)
	if packet["coverLetter"] != "" {
		t.Fatalf("unfinished cover letter reached the runner packet: %v", packet["coverLetter"])
	}
	if _, present := packet["answers"]; present {
		t.Fatal("claim packet must leave saved screening answers on the server")
	}
	applyEmail := packet["profile"].(map[string]any)["email"].(string)
	if !strings.HasSuffix(applyEmail, "@careers.linearbits.com") {
		t.Fatalf("runner must apply with the apply inbox, got %q", applyEmail)
	}
	account := packet["account"].(map[string]any)
	// A new site gets its own fresh password.
	sitePassword, _ := account["password"].(string)
	if account["exists"] != false || len(sitePassword) != sitePasswordLength || account["username"] != applyEmail || account["passwordRef"] == "" {
		t.Fatalf("account packet %v", account)
	}
	// The sign-up identity: the apply email plus one stable username.
	siteUsername, _ := account["siteUsername"].(string)
	if account["email"] != applyEmail || !regexp.MustCompile(`^[a-z][a-z0-9]{5,19}$`).MatchString(siteUsername) {
		t.Fatalf("sign-up identity in packet %v", account)
	}
	passwordRef := account["passwordRef"].(string)
	if packet["resume"].(map[string]any)["available"] != true || packet["policy"].(map[string]any)["acceptRequiredConsents"] != true {
		t.Fatalf("packet %v", packet)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-2"}); code != http.StatusNoContent {
		t.Fatalf("second claim should find nothing, got %d", code)
	}

	// Résumé download.
	req := httptest.NewRequest("GET", "/api/extension/v1/ai-apply/runs/"+runID+"/resume", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("resume without runner id should be 400, got %d", rec.Code)
	}
	req.Header.Set("X-AI-Apply-Runner-Id", "runner-2")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("resume from another runner should be 409, got %d", rec.Code)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs set lease_expires_at = now() - interval '1 second' where id = $1::uuid`, runID); err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-AI-Apply-Runner-Id", "runner-1")
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusConflict {
		t.Fatalf("resume after lease expiry should be 409, got %d", rec.Code)
	}
	if code, _, _ := call("GET", "/api/extension/v1/ai-apply/runs/"+runID+"/verification", token, nil, "runner-1"); code != http.StatusConflict {
		t.Fatalf("verification after lease expiry should be 409, got %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/answers", token,
		map[string]any{"runnerId": "runner-1", "questions": []any{}}); code != http.StatusConflict {
		t.Fatalf("answers after lease expiry should be 409, got %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/account", token,
		map[string]any{"runnerId": "runner-1", "siteKey": "workday:acme.wd5.myworkdayjobs.com"}); code != http.StatusConflict {
		t.Fatalf("account report after lease expiry should be 409, got %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/events", token,
		map[string]any{"runnerId": "runner-1", "step": "fill"}); code != http.StatusConflict {
		t.Fatalf("event after lease expiry should be 409, got %d", code)
	}
	if renewed, err := repo.AppendAIApplyStep(ctx, profileID, runID, "runner-1", AIApplyStep{Step: "fill"}, aiApplyLease); err != nil || renewed != nil {
		t.Fatalf("expired lease was renewed: run = %v, error = %v", renewed, err)
	}
	// Only the run's own runner reporting success may finish it late
	// (TestLateSubmitFromSameRunnerChargesOnce).
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/finish", token,
		map[string]any{"runnerId": "runner-1", "outcome": "failed", "reason": "timeout"}); code != http.StatusConflict {
		t.Fatalf("failed finish after lease expiry should be 409, got %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/finish", token,
		map[string]any{"runnerId": "runner-2", "outcome": "submitted"}); code != http.StatusConflict {
		t.Fatalf("another runner's finish after lease expiry should be 409, got %d", code)
	}
	if submitted, claimed, err := repo.SubmitRunnerAIApplyRun(ctx, profileID, runID, "runner-1", "late confirmation"); err != nil || submitted != nil || claimed {
		t.Fatalf("expired run submitted: run = %v, claimed = %t, error = %v", submitted, claimed, err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs set lease_expires_at = now() + interval '10 minutes' where id = $1::uuid`, runID); err != nil {
		t.Fatal(err)
	}
	rec = httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != 200 || rec.Body.String() != "%PDF-1.4 sam" || !strings.Contains(rec.Header().Get("Content-Disposition"), "Sam_Rivera_Resume.pdf") {
		t.Fatalf("resume %d %q %v", rec.Code, rec.Body.String(), rec.Header())
	}

	// Answers: library, vault, and an attestation nobody saved.
	code, out, _ = call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/answers", token, map[string]any{"runnerId": "runner-1", "questions": []map[string]any{
		{"key": "age", "label": "Are you 18 years of age or older?", "type": "radio", "options": []string{"Yes", "No"}, "required": true},
		{"key": "auth", "label": "Are you legally authorized to work in the United States?", "type": "select", "options": []string{"Yes", "No"}, "required": true},
		{"key": "email", "label": "Email address", "type": "text", "required": true},
		{"key": "email-experience", "label": "Have you worked on email address validation?", "type": "textarea", "required": true},
		{"key": "gender-experience", "label": "Have you analyzed gender data?", "type": "textarea", "required": true},
		{"key": "felony", "label": "Have you ever been convicted of a felony?", "type": "radio", "options": []string{"Yes", "No"}, "required": true},
		{"key": "motivation", "label": "Why do you want to work here?", "type": "textarea", "required": true},
		{"key": "years", "label": "How many years of Go experience do you have?", "type": "text", "required": true},
		{"key": "java", "label": "Describe your experience with Java.", "type": "textarea", "required": true},
		{"key": "unfinished", "label": "Describe a project you led.", "type": "textarea", "required": true},
		{"key": "letter", "label": "Cover letter", "type": "textarea", "required": true},
	}})
	if code != 200 {
		t.Fatalf("answers %d %v", code, out)
	}
	got := map[string]string{}
	for _, a := range out["answers"].([]any) {
		m := a.(map[string]any)
		got[m["key"].(string)] = m["source"].(string) + ":" + m["answer"].(string)
	}
	want := map[string]string{"age": "library:Yes", "auth": "profile:Yes", "email": "profile:" + applyEmail, "email-experience": "none:", "gender-experience": "none:", "felony": "none:", "years": "none:", "java": "none:", "unfinished": "none:", "letter": "none:"}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("answer %s = %q, want %q (all %v)", k, got[k], v, got)
		}
	}
	if !strings.HasPrefix(got["motivation"], "template:") || strings.Contains(got["motivation"], "another employer") {
		t.Fatalf("motivation answer reused an employer-specific library entry: %q", got["motivation"])
	}

	// The extension's answer route must use the selected account, not only resolve a client.
	func() {
		providerStore := newMemoryAIProviderStore(profileID)
		providerStore.SetAIProvider(profileID, "openai", "sk-test-only-runner", "gpt-4o", true)
		originalProfiles, originalAI := h.profiles, h.ai
		defer func() { h.profiles, h.ai = originalProfiles, originalAI }()
		h.profiles = aiApplyDBProviderProfiles{memoryAIProviderStore: providerStore, p: staff}
		t.Setenv("OPENAI_BASE_URL", "https://api.openai.com")
		originalTransport := http.DefaultTransport
		defer func() { http.DefaultTransport = originalTransport }()
		requestAuth := make(chan string, 2)
		http.DefaultTransport = aiProviderRoundTripFunc(func(request *http.Request) (*http.Response, error) {
			if request.URL.Host != "api.openai.com" || request.URL.Path != "/v1/chat/completions" {
				return nil, errors.New("unexpected AI endpoint")
			}
			requestAuth <- request.Header.Get("Authorization")
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     http.Header{"Content-Type": []string{"application/json"}},
				Body: io.NopCloser(strings.NewReader(
					`{"choices":[{"message":{"content":"A grounded draft."}}]}`,
				)),
				Request: request,
			}, nil
		})
		// A client takes its transport when it is built, so the platform
		// client is built after the fake transport is in place.
		h.ai = resumeopenai.NewClientWithKey("server-owned-test")
		code, response, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/answers", token, map[string]any{
			"runnerId": "runner-1",
			"questions": []map[string]any{
				{"key": "age-21", "label": "Are you at least 21 years old?", "type": "text"},
				{"key": "experience", "label": "Have you used Python?", "type": "text"},
				{"key": "commute", "label": "Can you commute to our office?", "type": "text"},
				{"key": "religion", "label": "What is your religion?", "type": "text"},
				{"key": "marital", "label": "What is your marital status?", "type": "text"},
				{"key": "origin", "label": "What is your national origin?", "type": "text"},
				{"key": "pregnancy", "label": "Pregnancy status", "type": "text"},
				{"key": "genetic", "label": "What is your genetic information?", "type": "text"},
				{"key": "languages", "label": "Which languages do you speak?", "type": "text"},
				{"key": "children", "label": "How many children do you have?", "type": "text"},
			},
		})
		answers, ok := response["answers"].([]any)
		if code != http.StatusOK || !ok || len(answers) != 10 {
			t.Fatalf("personal fact response %d %v", code, response)
		}
		for _, raw := range answers {
			answer := raw.(map[string]any)
			if answer["answer"] != "" || answer["source"] != "none" || answer["provider"] != nil {
				t.Fatalf("unsaved personal fact was drafted: %v", answer)
			}
		}
		select {
		case authorization := <-requestAuth:
			t.Fatalf("personal fact reached an AI provider: %q", authorization)
		default:
		}
		requestDraft := func(key, wantProvider, wantAuthorization string) {
			t.Helper()
			code, response, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/answers", token, map[string]any{
				"runnerId":  "runner-1",
				"questions": []map[string]any{{"key": key, "label": "What attracts you to this role?", "type": "textarea"}},
			})
			answers, ok := response["answers"].([]any)
			if code != http.StatusOK || !ok || len(answers) != 1 {
				t.Fatalf("provider draft response %d %v", code, response)
			}
			answer := answers[0].(map[string]any)
			if answer["answer"] != "A grounded draft." || answer["source"] != "ai" || answer["provider"] != wantProvider {
				t.Fatalf("provider draft = %v, want %s", answer, wantProvider)
			}
			select {
			case authorization := <-requestAuth:
				if authorization != wantAuthorization {
					t.Fatalf("AI request used the wrong account: %q", authorization)
				}
			default:
				t.Fatal("AI request did not reach the selected account")
			}
		}
		requestDraft("personal-draft", "openai", "Bearer sk-test-only-runner")
		providerStore.SetActiveAIProvider(profileID, "platform")
		requestDraft("platform-draft", "platform", "Bearer server-owned-test")
	}()

	// Only the runner holding the lease may act on the run.
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/events", token, map[string]any{"runnerId": "runner-2", "step": "fill"}); code != http.StatusConflict {
		t.Fatalf("event from another runner should be 409, got %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/finish", token, map[string]any{"outcome": "submitted"}); code != http.StatusBadRequest {
		t.Fatalf("finish without runnerId should be 400, got %d", code)
	}

	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/account", token,
		map[string]any{"runnerId": "runner-1", "siteKey": "workday:other.wd5.myworkdayjobs.com", "passwordRef": passwordRef}); code != http.StatusBadRequest {
		t.Fatalf("cross-site account write should be rejected, got %d", code)
	}

	// A sign-up must name the password it was handed: missing or forged refs
	// are refused. The account stores that password, and its sign-in URL
	// loses the token.
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/account", token, map[string]any{
		"runnerId": "runner-1", "siteKey": "workday:acme.wd5.myworkdayjobs.com", "status": "created",
	}); code != http.StatusBadRequest {
		t.Fatalf("new account without passwordRef should be 400, got %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/account", token, map[string]any{
		"runnerId": "runner-1", "siteKey": "workday:acme.wd5.myworkdayjobs.com", "status": "created", "passwordRef": "bm90LWEtY2lwaGVydGV4dA==",
	}); code != http.StatusBadRequest {
		t.Fatalf("forged passwordRef should be 400, got %d", code)
	}
	if code, out, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/account", token, map[string]any{
		"runnerId": "runner-1", "siteKey": "workday:acme.wd5.myworkdayjobs.com", "status": "created", "passwordRef": passwordRef,
		"loginUrl": "https://acme.wd5.myworkdayjobs.com/External/login?token=sso-secret#state", "loginWith": "username",
	}); code != 200 || out["account"].(map[string]any)["loginUrl"] != "https://acme.wd5.myworkdayjobs.com/External/login" ||
		out["account"].(map[string]any)["username"] != siteUsername {
		t.Fatalf("account %d %v", code, out)
	}
	// A fresh sign-up over an existing row records the login it used; a
	// sign-in report (no passwordRef) keeps the stored login.
	for _, tc := range []struct {
		body map[string]any
		want string
	}{
		{map[string]any{"passwordRef": passwordRef, "loginWith": "email"}, applyEmail},
		{map[string]any{"passwordRef": passwordRef, "loginWith": "username"}, siteUsername},
		{map[string]any{"loginWith": "email", "status": "verified"}, siteUsername},
		{map[string]any{"status": "created"}, siteUsername},
	} {
		body := map[string]any{"runnerId": "runner-1", "siteKey": "workday:acme.wd5.myworkdayjobs.com", "status": "created"}
		for k, v := range tc.body {
			body[k] = v
		}
		if code, out, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/account", token, body); code != 200 ||
			out["account"].(map[string]any)["username"] != tc.want {
			t.Fatalf("account report %v: %d %v, want login %q", tc.body, code, out, tc.want)
		}
	}
	askedAt := time.Now().UTC()
	verificationPath := "/api/extension/v1/ai-apply/runs/" + runID + "/verification?since=" + askedAt.Format(time.RFC3339)
	if code, _, _ := call("GET", verificationPath, token, nil); code != http.StatusBadRequest {
		t.Fatalf("verification without runner id should be 400, got %d", code)
	}
	if code, _, _ := call("GET", verificationPath, token, nil, "runner-2"); code != http.StatusConflict {
		t.Fatalf("verification from another runner should be 409, got %d", code)
	}
	if code, out, _ := call("GET", verificationPath, token, nil, "runner-1"); code != 200 || out["found"] != false {
		t.Fatalf("verification before mail %d %v", code, out)
	}
	_, verifyMail, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "noreply@myworkday.com", "Verify your candidate account", "inbound", "prov-ai-apply-1",
		"noreply@myworkday.com", []string{applyEmail}, "Your verification code is 482913. It expires in 10 minutes.", "", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if code, out, _ := call("GET", verificationPath, token, nil, "runner-1"); code != 200 || out["found"] != false {
		t.Fatalf("verification from a sender the mail server did not authenticate %d %v", code, out)
	}
	if err := repo.MarkEmailMessageSenderVerified(ctx, verifyMail.ID, profileID); err != nil {
		t.Fatal(err)
	}
	code, out, _ = call("GET", verificationPath, token, nil, "runner-1")
	if code != 200 || out["found"] != true || out["code"] != "482913" {
		t.Fatalf("verification %d %v", code, out)
	}

	// Events renew the lease; an unknown step is refused.
	if code, out, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/events", token, map[string]any{"runnerId": "runner-1", "step": "fill", "detail": "Filled 14 fields", "url": "https://acme.wd5.myworkdayjobs.com/x?token=secret"}); code != 200 {
		t.Fatalf("event %d %v", code, out)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/events", token, map[string]any{"runnerId": "runner-1", "step": "hack"}); code != 400 {
		t.Fatalf("unknown step %d", code)
	}

	if _, err := repo.ReviewRunAnswers(ctx, profileID, runID, "", "correct", ""); err != nil {
		t.Fatal(err)
	}
	if status, result, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/events", token,
		map[string]any{"runnerId": "runner-1", "step": "submit"}); status != http.StatusOK {
		t.Fatalf("submit event %d %v", status, result)
	}
	balanceBefore, err := repo.GetCreditBalance(ctx, profileID, 0)
	if err != nil {
		t.Fatal(err)
	}
	code, out, _ = call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/finish", token, map[string]any{
		"runnerId":            "runner-1",
		"outcome":             "submitted",
		"confirmation":        "Thank you for applying!",
		"confirmationUrl":     "https://acme.wd5.myworkdayjobs.com/thanks?token=strip-me",
		"confirmationSnippet": "Thank you for applying! Reference WD-42",
	})
	if code != 200 {
		t.Fatalf("finish %d %v", code, out)
	}
	finished := out["run"].(map[string]any)
	if finished["status"] != "submitted" || finished["creditCharged"] != true || finished["confirmation"] != "Thank you for applying!" {
		t.Fatalf("finished run %v", finished)
	}
	if finished["confirmationUrl"] != "https://acme.wd5.myworkdayjobs.com/thanks" || finished["proofHash"] == "" || finished["applicationStatus"] != "applied" {
		t.Fatalf("persisted submission proof missing or unsanitized: %v", finished)
	}
	if snapshot, ok := finished["resumeSnapshot"].(map[string]any); !ok || snapshot["uploadedAt"] == nil {
		t.Fatal("submitted résumé snapshot is missing")
	}
	if status, _, file := call("GET", "/api/jobs/ai-apply/runs/"+runID+"/submitted-resume", "", nil); status != 200 || string(file) != "%PDF-1.4 sam" {
		t.Fatalf("submitted résumé download failed: %d", status)
	}
	proofCode, proofOut, _ := call("GET", "/api/jobs/ai-apply/runs/"+runID+"/proof", "", nil)
	if proofCode != 200 || proofOut["verified"] != true || proofOut["proofHash"] != finished["proofHash"] || proofOut["confirmationUrl"] != "https://acme.wd5.myworkdayjobs.com/thanks" {
		t.Fatalf("proof endpoint mismatch: %d %v", proofCode, proofOut)
	}
	if preCode, preOut, _ := call("POST", "/api/jobs/ai-apply/preflight", "", map[string]any{"jobIds": []string{jobID}}); preCode != 200 || preOut["ready"] != true {
		t.Fatalf("preflight against real DB failed: %d %v", preCode, preOut)
	}
	if simCode, simOut, _ := call("POST", "/api/jobs/ai-apply/simulate", "", map[string]any{"jobId": jobID}); simCode != 200 || simOut["roleTitle"] != "Platform Engineer" {
		t.Fatalf("simulate against real DB failed: %d %v", simCode, simOut)
	}
	steps := finished["steps"].([]any)
	if len(steps) != 2 || steps[0].(map[string]any)["url"] != "https://acme.wd5.myworkdayjobs.com/x" {
		t.Fatalf("steps %v", steps)
	}
	balanceAfter, _ := repo.GetCreditBalance(ctx, profileID, 0)
	if balanceAfter != balanceBefore-1 {
		t.Fatalf("balance %d -> %d", balanceBefore, balanceAfter)
	}
	app, err := repo.GetApplication(ctx, finished["applicationId"].(string), profileID)
	if err != nil || app == nil || app.Status != "applied" || app.ApplyMethod != "ai" {
		t.Fatalf("application %+v %v", app, err)
	}
	if app.SubmittedRunID != runID {
		t.Fatalf("job card points to %q instead of submitted run %q", app.SubmittedRunID, runID)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+runID+"/finish", token, map[string]any{"runnerId": "runner-1", "outcome": "submitted"}); code != http.StatusConflict {
		t.Fatalf("double finish %d", code)
	}

	// The page shows the run, the account, and the stored password.
	code, out, _ = call("GET", "/api/jobs/ai-apply", "", nil)
	if code != 200 {
		t.Fatalf("overview %d %v", code, out)
	}
	accounts := out["accounts"].([]any)
	if len(accounts) != 1 || accounts[0].(map[string]any)["username"] != siteUsername {
		t.Fatalf("accounts %v", accounts)
	}
	if _, leaked := accounts[0].(map[string]any)["password"]; leaked {
		t.Fatal("overview must not include passwords")
	}
	accountID := accounts[0].(map[string]any)["id"].(string)
	if code, out, _ := call("GET", "/api/jobs/ai-apply/accounts/"+accountID+"/password", "", nil); code != 200 || out["password"] != sitePassword {
		t.Fatalf("account password %d %v", code, out)
	}
	changedPassword := "updated-site-password-42"
	if code, out, _ := call("PATCH", "/api/jobs/ai-apply/accounts/"+accountID, "", map[string]any{"password": changedPassword}); code != 200 || out["account"].(map[string]any)["id"] != accountID {
		t.Fatalf("update site password %d", code)
	}
	if code, out, _ := call("GET", "/api/jobs/ai-apply/accounts/"+accountID+"/password", "", nil); code != 200 || out["password"] != changedPassword {
		t.Fatalf("updated site password was not available: %d", code)
	}
	sitePassword = changedPassword
	if out["identity"].(map[string]any)["email"] != applyEmail || out["identity"].(map[string]any)["username"] != siteUsername ||
		out["runner"].(map[string]any)["connected"] != true {
		t.Fatalf("identity/runner %v %v", out["identity"], out["runner"])
	}

	if code, out, _ := call("POST", "/api/jobs/ai-apply/runs", "", map[string]any{"jobIds": []string{jobID}}); code != 200 || len(out["skipped"].([]any)) != 1 {
		t.Fatalf("already-applied job should be skipped: %d %v", code, out)
	}

	var agingJob string
	if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_jobs
		(company_id, external_id, title, role_category, status, hidden, apply_url)
		values ($1::uuid, 'aging-in-queue', 'Platform Engineer', 'backend', 'active', false,
		'https://jobs.lever.co/acme/aging') returning id::text`, companyID).Scan(&agingJob); err != nil {
		t.Fatal(err)
	}
	code, out, _ = call("POST", "/api/jobs/ai-apply/runs", "", map[string]any{"jobIds": []string{agingJob}, "forceReapply": true})
	if code != 200 || len(out["queued"].([]any)) != 1 {
		t.Fatalf("queue aging job: %d %v", code, out)
	}
	agingRun := out["queued"].([]any)[0].(map[string]any)["id"].(string)
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_jobs set posted_at=now()-interval '31 days' where id=$1::uuid`, agingJob); err != nil {
		t.Fatal(err)
	}
	balanceBefore, _ = repo.GetCreditBalance(ctx, profileID, 0)
	if code, out, _ := call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-age"}); code != http.StatusNoContent {
		t.Fatalf("old queued job must not reach browser: %d %v", code, out)
	}
	if run, err := repo.GetAIApplyRun(ctx, profileID, agingRun); err != nil || run == nil || run.Status != aiRunFailed || !strings.Contains(run.Reason, "Old posting") {
		t.Fatalf("aged run: %+v err=%v", run, err)
	}
	if after, _ := repo.GetCreditBalance(ctx, profileID, 0); after != balanceBefore {
		t.Fatal("aged queued job spent credits")
	}

	// Hand-off: a second job on the same Workday tenant reuses the account,
	// stops for a CAPTCHA, and the candidate finishes it (no credit spent).
	var job2 string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_jobs (company_id, external_id, title, role_category, status, hidden, apply_url)
values ($1::uuid, 'ai-apply-2', 'Data Engineer', 'data', 'active', false,
  'https://acme.wd5.myworkdayjobs.com/External/job/Remote/Data-Engineer_R2/apply')
returning id::text`, companyID).Scan(&job2); err != nil {
		t.Fatal(err)
	}
	code, out, _ = call("POST", "/api/jobs/ai-apply/runs", "", map[string]any{"jobIds": []string{job2}})
	if code != 200 || len(out["queued"].([]any)) != 1 {
		t.Fatalf("queue job2 %d %v", code, out)
	}
	run2 := out["queued"].([]any)[0].(map[string]any)["id"].(string)
	code, out, _ = call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-1"})
	if code != 200 || out["packet"].(map[string]any)["account"].(map[string]any)["exists"] != true ||
		out["packet"].(map[string]any)["account"].(map[string]any)["password"] != sitePassword {
		t.Fatalf("claim job2 should reuse the account and its password: %d %v", code, out)
	}
	if code, out, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+run2+"/finish", token, map[string]any{"runnerId": "runner-1", "outcome": "needs_user", "reason": "captcha"}); code != 200 || out["run"].(map[string]any)["status"] != "needs_user" {
		t.Fatalf("needs_user %d %v", code, out)
	}
	balanceBefore, _ = repo.GetCreditBalance(ctx, profileID, 0)
	notes, err = repo.ListNotifications(ctx, profileID, NotificationFilter{Search: "AI Apply needs you:", UpdatesOnly: true})
	if err != nil || len(notes.Notifications) == 0 || !strings.HasPrefix(notes.Notifications[0].Body, "ai-apply-run:"+run2+"\n") {
		t.Fatalf("runner alert must identify the exact run: %+v, %v", notes, err)
	}
	if code, out, _ := call("GET", "/api/jobs/ai-apply/runs/"+run2, "", nil); code != 200 || out["status"] != "needs_user" {
		t.Fatalf("linked run: %d %v", code, out)
	}
	if code, out, _ := call("POST", "/api/jobs/ai-apply/runs/"+run2+"/complete", "", nil); code != 200 || out["run"].(map[string]any)["status"] != "submitted" {
		t.Fatalf("complete %d %v", code, out)
	}
	if after, _ := repo.GetCreditBalance(ctx, profileID, 0); after != balanceBefore {
		t.Fatalf("finishing it yourself must not spend a credit: %d -> %d", balanceBefore, after)
	}

	// Cancel: the runner's next event is told to stop.
	var job3 string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_jobs (company_id, external_id, title, role_category, status, hidden, apply_url)
values ($1::uuid, 'ai-apply-3', 'SRE', 'devops', 'active', false, 'https://jobs.lever.co/acme/abc')
returning id::text`, companyID).Scan(&job3); err != nil {
		t.Fatal(err)
	}
	code, out, _ = call("POST", "/api/jobs/ai-apply/runs", "", map[string]any{"jobIds": []string{job3}})
	if code != 200 || len(out["queued"].([]any)) != 1 {
		t.Fatalf("queue job3 %d %v", code, out)
	}
	run3 := out["queued"].([]any)[0].(map[string]any)["id"].(string)
	// A different employer site never sees the Workday password.
	code, out, _ = call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-1"})
	if code != 200 {
		t.Fatalf("claim job3 %d", code)
	}
	leverAccount := out["packet"].(map[string]any)["account"].(map[string]any)
	if leverPassword, _ := leverAccount["password"].(string); leverAccount["exists"] != false ||
		len(leverPassword) != sitePasswordLength || leverPassword == sitePassword {
		t.Fatalf("a new site must get its own password: %v", leverAccount)
	}
	// A sign-up reference minted for one run is refused on another.
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+run3+"/account", token, map[string]any{
		"runnerId": "runner-1", "siteKey": leverAccount["siteKey"], "status": "created", "passwordRef": passwordRef,
	}); code != http.StatusBadRequest {
		t.Fatalf("another run's passwordRef should be 400, got %d", code)
	}
	if code, _, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/cancel", "", nil); code != 200 {
		t.Fatalf("cancel %d", code)
	}
	if submitted, claimed, err := repo.SubmitRunnerAIApplyRun(ctx, profileID, run3, "runner-1", "late confirmation"); err != nil || submitted != nil || claimed {
		t.Fatalf("canceled run submitted: run = %v, claimed = %t, error = %v", submitted, claimed, err)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+run3+"/events", token, map[string]any{"runnerId": "runner-1", "step": "fill"}); code != http.StatusConflict {
		t.Fatalf("event after cancel should be 409, got %d", code)
	}
	if code, out, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/retry", "", nil); code != 200 || out["run"].(map[string]any)["status"] != "queued" {
		t.Fatalf("retry %d %v", code, out)
	}

	// A runner that dies mid-run: status releases the expired lease, another
	// runner takes the run over, and the dead one is shut out.
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-1"}); code != 200 {
		t.Fatalf("reclaim job3 %d", code)
	}
	if _, err := db.Pool().Exec(ctx, `
update jobs.jobtrace_ai_apply_runs
set lease_expires_at = now() - interval '1 minute', queued_at = now() - interval '2 hours'
where id = $1::uuid`, run3); err != nil {
		t.Fatal(err)
	}
	if code, out, _ := call("GET", "/api/extension/v1/ai-apply/status", token, nil); code != 200 || out["queued"] != float64(1) {
		t.Fatalf("status should release the expired lease: %d %v", code, out)
	}
	if released, err := repo.GetAIApplyRun(ctx, profileID, run3); err != nil || released == nil || released.StartedAt != nil || time.Since(released.QueuedAt) > time.Minute {
		t.Fatalf("requeued lease should clear the old start time and refresh queue time: run=%+v error=%v", released, err)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-2"}); code != 200 {
		t.Fatalf("takeover claim %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+run3+"/events", token, map[string]any{"runnerId": "runner-1", "step": "fill"}); code != http.StatusConflict {
		t.Fatalf("the lapsed runner should be shut out, got %d", code)
	}
	if code, _, _ := call("POST", "/api/extension/v1/ai-apply/runs/"+run3+"/events", token, map[string]any{"runnerId": "runner-2", "step": "fill"}); code != 200 {
		t.Fatalf("the new runner should renew, got %d", code)
	}

	// Each running run holds a credit: with one credit of headroom and run3
	// running, a second runner cannot start another.
	var job4 string
	if err := db.Pool().QueryRow(ctx, `
insert into jobs.jobtrace_jobs (company_id, external_id, title, role_category, status, hidden, apply_url)
values ($1::uuid, 'ai-apply-4', 'Staff Engineer', 'backend', 'active', false, 'https://jobs.lever.co/acme/def')
returning id::text`, companyID).Scan(&job4); err != nil {
		t.Fatal(err)
	}
	if code, out, _ := call("POST", "/api/jobs/ai-apply/runs", "", map[string]any{"jobIds": []string{job4}, "forceReapply": true}); code != 200 || len(out["queued"].([]any)) != 1 {
		t.Fatalf("queue job4 %d %v", code, out)
	}
	if _, err := repo.ClaimAIApplyRun(ctx, profileID, "runner-3", time.Minute, 1); !errors.Is(err, errAIApplyNoHeadroom) {
		t.Fatalf("claim past the credit headroom: %v", err)
	}
	if run, err := repo.ClaimAIApplyRun(ctx, profileID, "runner-3", time.Minute, 2); err != nil || run == nil {
		t.Fatalf("claim within headroom: %v %v", run, err)
	}
	if _, err := repo.AppendAIApplyStep(ctx, profileID, run3, "runner-2", AIApplyStep{Step: "submit"}, aiApplyLease); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs set lease_expires_at = now() - interval '1 minute' where id = $1::uuid`, run3); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		code, _, _ := call("POST", "/api/extension/v1/ai-apply/claim", token, map[string]any{"runnerId": "runner-4"})
		if code != http.StatusNoContent {
			t.Fatalf("claim after a possible submission = %d", code)
		}
	}
	notes, err = repo.ListNotifications(ctx, profileID, NotificationFilter{Search: "AI Apply needs you:", UpdatesOnly: true})
	if err != nil {
		t.Fatal(err)
	}
	alerts := 0
	for _, note := range notes.Notifications {
		if strings.HasPrefix(note.Body, "ai-apply-run:"+run3+"\n") && note.ReadAt == nil {
			alerts++
		}
	}
	if alerts != 1 {
		t.Fatalf("expected one unread review alert after repeated claims, got %d", alerts)
	}
	if err := repo.ReleaseExpiredAIApplyRuns(ctx, profileID); err != nil {
		t.Fatal(err)
	}
	uncertain, err := repo.GetAIApplyRun(ctx, profileID, run3)
	if err != nil || uncertain == nil || uncertain.Status != aiRunNeedsUser || uncertain.Reason != "uncertain-submit" {
		t.Fatalf("uncertain employer submit must need review: run = %v, error = %v", uncertain, err)
	}
	if application, err := repo.GetApplication(ctx, uncertain.ApplicationID, profileID); err != nil || application == nil || application.Status != "saved" {
		t.Fatalf("unconfirmed employer submit changed the application: app = %v, error = %v", application, err)
	}
	if code, _, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/retry", "", nil); code != http.StatusConflict {
		t.Fatalf("uncertain submission retried without review: %d", code)
	}
	if code, _, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/cancel", "", nil); code != http.StatusOK {
		t.Fatalf("cancel uncertain submission: %d", code)
	}
	if code, _, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/retry", "", nil); code != http.StatusConflict {
		t.Fatalf("cancel bypassed submission review: %d", code)
	}
	retryCode, retried, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/retry", "", map[string]any{"confirmNotSubmitted": true})
	if retryCode != http.StatusOK || retried["run"].(map[string]any)["status"] != aiRunQueued {
		t.Fatalf("confirmed non-submission retry: %d %v", retryCode, retried)
	}
	retrySteps := retried["run"].(map[string]any)["steps"].([]any)
	if len(retrySteps) != len(uncertain.Steps)+1 || retrySteps[len(retrySteps)-1].(map[string]any)["step"] != "retry" {
		t.Fatalf("retry did not preserve the earlier attempt: %v", retrySteps)
	}
	if retriedRun, err := repo.GetAIApplyRun(ctx, profileID, run3); err != nil || retriedRun == nil || retriedRun.StartedAt != nil || retriedRun.runnerID != "" || retriedRun.TotalAttempts != uncertain.TotalAttempts {
		t.Fatalf("retry retained an old start time or runner: run=%+v error=%v", retriedRun, err)
	}
	if next, err := repo.ClaimAIApplyRun(ctx, profileID, "runner-4", time.Minute, 2); err != nil || next == nil || next.ID != run3 || next.TotalAttempts != uncertain.TotalAttempts+1 || next.StartedAt == nil {
		t.Fatalf("new claim did not advance the lifetime attempt count: run=%+v error=%v", next, err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs
set lease_expires_at = now() - interval '1 minute' where id = $1::uuid`, run3); err != nil {
		t.Fatal(err)
	}
	if err := repo.ReleaseExpiredAIApplyRuns(ctx, profileID); err != nil {
		t.Fatal(err)
	}
	if fresh, err := repo.GetAIApplyRun(ctx, profileID, run3); err != nil || fresh == nil || fresh.Status != aiRunQueued || fresh.Reason == "uncertain-submit" {
		t.Fatalf("retried run inherited an old possible submit: run=%+v error=%v", fresh, err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs
set status = 'failed', reason = 'timeout' where id = $1::uuid`, run3); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/complete", "", nil); code != http.StatusConflict {
		t.Fatalf("old Submit enabled completion of a later pre-submit attempt: %d", code)
	}
	if code, out, _ := call("POST", "/api/jobs/ai-apply/runs/"+run3+"/retry", "", nil); code != http.StatusOK || out["run"].(map[string]any)["status"] != aiRunQueued {
		t.Fatalf("pre-submit timeout after review required another confirmation: %d %v", code, out)
	}
	if next, err := repo.ClaimAIApplyRun(ctx, profileID, "runner-5", time.Minute, 2); err != nil || next == nil || next.ID != run3 || next.TotalAttempts != uncertain.TotalAttempts+2 {
		t.Fatalf("later claim lost the lifetime attempt count: run=%+v error=%v", next, err)
	}
	if _, err := repo.AppendAIApplyStep(ctx, profileID, run3, "runner-5", AIApplyStep{Step: "submit"}, aiApplyLease); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool().Exec(ctx, `update jobs.jobtrace_ai_apply_runs
set lease_expires_at = now() - interval '1 minute' where id = $1::uuid`, run3); err != nil {
		t.Fatal(err)
	}
	if err := repo.ReleaseExpiredAIApplyRuns(ctx, profileID); err != nil {
		t.Fatal(err)
	}
	if another, err := repo.GetAIApplyRun(ctx, profileID, run3); err != nil || another == nil || another.Status != aiRunNeedsUser || another.Reason != "uncertain-submit" {
		t.Fatalf("new Submit after retry must require review: run=%+v error=%v", another, err)
	}
}

func boolPtrValue(b bool) *bool { return &b }
