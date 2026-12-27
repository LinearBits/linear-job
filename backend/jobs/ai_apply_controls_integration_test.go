//go:build integration

package jobs

import (
	"encoding/json"
	"testing"
	"time"
)

func TestAIApplyReviewAndConsentColumns(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	settings, err := f.repo.GetAIApplySettings(f.ctx, f.owner)
	if err != nil || !settings.ReviewBeforeSubmit || settings.Consent != nil {
		t.Fatalf("defaults = %+v %v, want review on and no consent", settings, err)
	}
	settings.Enabled, settings.ReviewBeforeSubmit = true, false
	if saved, err := f.repo.UpsertAIApplySettings(f.ctx, f.owner, settings); err != nil || saved.ReviewBeforeSubmit {
		t.Fatalf("save = %+v %v", saved, err)
	}
	consent, err := f.repo.RecordAIApplyConsent(f.ctx, f.owner, aiApplyTermsVersion, aiApplyConsentSelf)
	if err != nil || consent == nil || consent.Version != aiApplyTermsVersion || consent.Actor != aiApplyConsentSelf || consent.At.IsZero() {
		t.Fatalf("consent = %+v %v", consent, err)
	}
	settings, err = f.repo.GetAIApplySettings(f.ctx, f.owner)
	if err != nil || settings.ReviewBeforeSubmit || settings.Consent == nil || settings.Consent.Version != aiApplyTermsVersion || !settings.Enabled {
		t.Fatalf("read back = %+v %v", settings, err)
	}
	if saved, err := f.repo.UpsertAIApplySettings(f.ctx, f.owner, settings); err != nil || saved.Consent == nil {
		t.Fatalf("a settings save dropped the consent: %+v %v", saved, err)
	}
	if _, err := f.repo.RecordAIApplyConsent(f.ctx, f.owner, aiApplyTermsVersion, "robot"); err == nil {
		t.Fatal("an unknown consent actor was stored")
	}
	other := f.other()
	if consent, err := other.repo.RecordAIApplyConsent(f.ctx, other.owner, aiApplyTermsVersion, aiApplyConsentAdmin); err != nil || consent.Actor != aiApplyConsentAdmin {
		t.Fatalf("consent without a settings row = %+v %v", consent, err)
	}
}

func TestAIApplySharedSignInRoundTrip(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	name := "ada.lovelace"
	check := func(step, wantName, wantPassword string) {
		t.Helper()
		got, err := f.repo.GetAIApplyCredentials(f.ctx, f.owner)
		if err != nil || got.Username != wantName || string(got.PasswordEnc) != wantPassword || (got.PasswordSetAt != nil) != (wantPassword != "") {
			t.Fatalf("%s: %+v %v, want %q and %q", step, got, err, wantName, wantPassword)
		}
	}
	save := func(step string, username *string, password []byte, clear bool) {
		t.Helper()
		if err := f.repo.UpsertAIApplyCredentials(f.ctx, f.owner, username, password, clear); err != nil {
			t.Fatalf("%s: %v", step, err)
		}
	}
	save("first save", &name, []byte("sealed-1"), false)
	check("first save", name, "sealed-1")
	save("password only", nil, []byte("sealed-2"), false)
	check("password only", name, "sealed-2")
	renamed := "ada.l"
	save("username only", &renamed, nil, false)
	check("username only", renamed, "sealed-2")
	save("clear", nil, nil, true)
	check("clear", renamed, "")
}

func TestAIApplyReviewHoldAndApprovalInSQL(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(3)
	run := f.run(f.application(`{}`), aiRunRunning, "open", "fill")
	review := []ReviewedAnswer{{Question: "Why us?", Answer: "Because."}}
	if ok, err := f.repo.SetAIApplyReviewAnswers(f.ctx, f.owner, run, "runner-2", review); err != nil || ok {
		t.Fatalf("another runner set the review answers: %v %v", ok, err)
	}
	if ok, err := f.repo.SetAIApplyReviewAnswers(f.ctx, f.owner, run, "runner-1", review); err != nil || !ok {
		t.Fatalf("review answers: %v %v", ok, err)
	}
	if ok, err := f.repo.ApproveAIApplyRun(f.ctx, f.owner, run, review); err != nil || ok {
		t.Fatalf("approved a run not held for review: %v %v", ok, err)
	}
	if held, err := f.repo.FinishAIApplyRun(f.ctx, f.owner, run, aiRunNeedsUser, aiApplyReviewReason, "", false, []string{aiRunRunning}, "runner-1"); err != nil || held == nil {
		t.Fatalf("hold: %+v %v", held, err)
	}
	got := f.get(run)
	if got.Approved || len(got.ReviewAnswers) != 1 || got.ReviewAnswers[0] != review[0] || len(got.ApprovedAnswers) != 0 || len(got.ProofScreenshots) != 0 {
		t.Fatalf("held run = %+v", got)
	}
	approved := []ReviewedAnswer{{Question: "Why us?", Answer: "My words."}}
	if ok, err := f.repo.ApproveAIApplyRun(f.ctx, f.owner, run, approved); err != nil || !ok {
		t.Fatalf("approve: %v %v", ok, err)
	}
	requeued, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, run, false)
	if err != nil || requeued == nil || requeued.Status != aiRunQueued {
		t.Fatalf("requeue after approval: %+v %v", requeued, err)
	}
	if !requeued.Approved || len(requeued.ApprovedAnswers) != 1 || requeued.ApprovedAnswers[0].Answer != "My words." {
		t.Fatalf("requeued run = %+v", requeued)
	}
	steps := requeued.Steps
	if len(steps) < 2 || steps[len(steps)-2].Step != "approved" || steps[len(steps)-1].Step != "retry" {
		t.Fatalf("steps = %+v, want approved then retry", steps)
	}
	if aiApplyStepsHavePossibleSubmit(steps) {
		t.Fatal("an approval reads as a possible submit")
	}
}

func TestTypedAnswerIsStoredOnlyOnARunWaitingForOneInSQL(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(3)
	run := f.run(f.application(`{}`), aiRunRunning, "open", "fill")
	typed := []ReviewedAnswer{{Question: "志望動機", Answer: "My words."}}
	if ok, err := f.repo.AnswerAIApplyRun(f.ctx, f.owner, run, typed); err != nil || ok {
		t.Fatalf("answered a running run: %v %v", ok, err)
	}
	if held, err := f.repo.FinishAIApplyRun(f.ctx, f.owner, run, aiRunNeedsUser, "unknown-field:志望動機", "", false, []string{aiRunRunning}, "runner-1"); err != nil || held == nil {
		t.Fatalf("hand off: %+v %v", held, err)
	}
	if ok, err := f.repo.AnswerAIApplyRun(f.ctx, f.owner, run, typed); err != nil || !ok {
		t.Fatalf("answer: %v %v", ok, err)
	}
	requeued, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, run, false)
	if err != nil || requeued == nil || !requeued.Approved || len(requeued.ApprovedAnswers) != 1 || requeued.ApprovedAnswers[0] != typed[0] {
		t.Fatalf("requeued run = %+v %v", requeued, err)
	}
}

// An email run goes back to the email worker from an approved review and from
// nothing else.
func TestApprovedEmailRunIsRequeuedInSQL(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	f.credits(3)
	run := f.run(f.application(`{}`), aiRunNeedsUser, "open")
	letter := []ReviewedAnswer{{Question: aiApplyCoverLetterQuestion, Answer: "Dear team."}}
	f.exec(`update jobs.jobtrace_ai_apply_runs set channel = 'email', reason = $2 where id = $1`, run, aiApplyReviewReason)
	if requeued, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, run, false); err != nil || requeued != nil {
		t.Fatalf("requeue before approval = %+v %v", requeued, err)
	}
	if ok, err := f.repo.ApproveAIApplyRun(f.ctx, f.owner, run, letter); err != nil || !ok {
		t.Fatalf("approve: %v %v", ok, err)
	}
	requeued, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, run, false)
	if err != nil || requeued == nil || requeued.Status != aiRunQueued || len(requeued.ApprovedAnswers) != 1 || requeued.ApprovedAnswers[0] != letter[0] {
		t.Fatalf("requeue after approval = %+v %v", requeued, err)
	}
	f.exec(`update jobs.jobtrace_ai_apply_runs set status = $2, reason = 'email-review' where id = $1`, run, aiRunNeedsUser)
	if requeued, err := f.repo.RequeueAIApplyRun(f.ctx, f.owner, run, false); err != nil || requeued != nil {
		t.Fatalf("requeued an email that may have been sent: %+v %v", requeued, err)
	}
}

func TestEditedCoverLetterBecomesTheMembersInSQL(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	var id string
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_cover_letters(profile_id,title,body,source)
values($1,'Letter','Draft.','ai') returning id::text`, f.owner).Scan(&id); err != nil {
		t.Fatal(err)
	}
	title, same, edited := "Renamed", "Draft.", "My words."
	if letter, err := f.repo.UpdateCoverLetter(f.ctx, id, f.owner, &title, &same, nil); err != nil || letter == nil || letter.Source != "ai" {
		t.Fatalf("rename = %+v %v, want still AI", letter, err)
	}
	if letter, err := f.repo.UpdateCoverLetter(f.ctx, id, f.owner, nil, &edited, nil); err != nil || letter == nil || letter.Source != "manual" || letter.Body != edited {
		t.Fatalf("edit = %+v %v, want the member's", letter, err)
	}
}

func TestClaimNeedsYouDigestsOncePerWindow(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	mine := func(runs []needsYouRun) []needsYouRun {
		var out []needsYouRun
		for _, r := range runs {
			if r.ProfileID == f.owner {
				out = append(out, r)
			}
		}
		return out
	}
	captcha := f.run(f.application(`{}`), aiRunNeedsUser, "fill")
	f.exec(`update jobs.jobtrace_ai_apply_runs set reason = 'captcha' where id = $1`, captcha)
	pending := f.run(f.application(`{}`), aiRunNeedsUser, "fill")
	f.exec(`update jobs.jobtrace_ai_apply_runs set reason = 'email-pending' where id = $1`, pending)
	f.run(f.application(`{}`), aiRunQueued)

	runs, err := f.repo.ClaimNeedsYouDigests(f.ctx, 1000)
	if err != nil || len(mine(runs)) != 1 || mine(runs)[0].RunID != captcha || mine(runs)[0].JobTitle != "Backend Engineer" || mine(runs)[0].Reason != "captcha" || mine(runs)[0].LastStep != "fill" {
		t.Fatalf("first claim = %+v %v", mine(runs), err)
	}
	review := f.run(f.application(`{}`), aiRunNeedsUser, "fill")
	f.exec(`update jobs.jobtrace_ai_apply_runs set reason = $2 where id = $1`, review, aiApplyReviewReason)
	if runs, err := f.repo.ClaimNeedsYouDigests(f.ctx, 1000); err != nil || len(mine(runs)) != 0 {
		t.Fatalf("claim inside the window = %+v %v", mine(runs), err)
	}
	f.exec(`update jobs.jobtrace_ai_apply_settings set needs_you_digest_at = now() - interval '31 minutes' where profile_id = $1`, f.owner)
	runs, err = f.repo.ClaimNeedsYouDigests(f.ctx, 1000)
	if err != nil || len(mine(runs)) != 1 || mine(runs)[0].RunID != review {
		t.Fatalf("claim after the window = %+v %v, want only the new run", mine(runs), err)
	}
	f.exec(`update jobs.jobtrace_ai_apply_settings set needs_you_digest_at = now() - interval '31 minutes' where profile_id = $1`, f.owner)
	f.exec(`update jobs.jobtrace_ai_apply_runs set queued_at = now() + interval '1 second' where id = $1`, captcha)
	if runs, err := f.repo.ClaimNeedsYouDigests(f.ctx, 1000); err != nil || len(mine(runs)) != 1 || mine(runs)[0].RunID != captcha {
		t.Fatalf("a run queued again and waiting again = %+v %v", mine(runs), err)
	}
}

func TestAIApplyScreenshotsInSQL(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	run := f.run(f.application(`{}`), aiRunRunning, "fill")
	shot := AIApplyScreenshot{ID: "review-abc", Kind: "review", ContentType: "image/png", Size: 10, SHA256: "abc", CapturedAt: time.Now().UTC(), URL: "/ignored"}
	if ok, err := f.repo.AppendAIApplyScreenshot(f.ctx, f.owner, run, "runner-2", shot); err != nil || ok {
		t.Fatalf("another runner attached a screenshot: %v %v", ok, err)
	}
	if ok, err := f.repo.AppendAIApplyScreenshot(f.ctx, f.owner, run, "runner-1", shot); err != nil || !ok {
		t.Fatalf("attach: %v %v", ok, err)
	}
	got := f.get(run)
	if len(got.ProofScreenshots) != 1 || got.ProofScreenshots[0].URL != "/api/jobs/ai-apply/runs/"+run+"/screenshots/review-abc" {
		t.Fatalf("listed = %+v", got.ProofScreenshots)
	}
	var stored string
	if err := f.pool.QueryRow(f.ctx, `select proof_screenshots::text from jobs.jobtrace_ai_apply_runs where id = $1`, run).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	var raw []map[string]any
	if json.Unmarshal([]byte(stored), &raw) != nil || len(raw) != 1 || raw[0]["url"] != nil {
		t.Fatalf("stored = %s, want no url", stored)
	}
	if found, err := f.repo.AIApplyScreenshot(f.ctx, f.owner, run, "review-abc"); err != nil || found == nil || found.SHA256 != "abc" {
		t.Fatalf("lookup = %+v %v", found, err)
	}
	if found, err := f.other().repo.AIApplyScreenshot(f.ctx, f.other().owner, run, "review-abc"); err != nil || found != nil {
		t.Fatalf("another profile read the screenshot: %+v %v", found, err)
	}
	for i := 1; i < aiApplyMaxScreenshots; i++ {
		shot.ID = "review-" + string(rune('a'+i))
		if ok, err := f.repo.AppendAIApplyScreenshot(f.ctx, f.owner, run, "runner-1", shot); err != nil || !ok {
			t.Fatalf("attach %d: %v %v", i, ok, err)
		}
	}
	shot.ID = "one-too-many"
	if ok, err := f.repo.AppendAIApplyScreenshot(f.ctx, f.owner, run, "runner-1", shot); err != nil || ok {
		t.Fatalf("attached past the cap: %v %v", ok, err)
	}
}

// The ledger of capture objects has no key to the run, so a deleted
// application's captures stay listed until their objects are deleted.
func TestAIApplyScreenshotLedgerOutlivesItsApplication(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	app := f.application(`{}`)
	run := f.run(app, aiRunFailed, "fill")
	key := "private/ai-apply/" + f.owner + "/" + run + "/review-abc.png"
	other := f.other()
	if err := other.repo.RecordAIApplyScreenshotObject(f.ctx, other.owner, run, "private/ai-apply/x/"+run+"/stolen.png"); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := f.repo.RecordAIApplyScreenshotObject(f.ctx, f.owner, run, key); err != nil {
			t.Fatal(err)
		}
	}
	if keys, err := f.repo.AIApplyScreenshotKeys(f.ctx, f.owner); err != nil || len(keys) != 1 || keys[0] != key {
		t.Fatalf("keys = %v %v", keys, err)
	}
	if keys, err := other.repo.AIApplyScreenshotKeys(f.ctx, other.owner); err != nil || len(keys) != 0 {
		t.Fatalf("another profile recorded a capture on this run: %v %v", keys, err)
	}
	if keys, err := f.repo.OrphanedAIApplyScreenshotObjects(f.ctx, f.owner); err != nil || len(keys) != 0 {
		t.Fatalf("orphans while the run exists = %v %v", keys, err)
	}
	if deleted, err := f.repo.DeleteApplication(f.ctx, app, f.owner); err != nil || !deleted {
		t.Fatalf("delete = %v %v", deleted, err)
	}
	if keys, err := f.repo.OrphanedAIApplyScreenshotObjects(f.ctx, f.owner); err != nil || len(keys) != 1 || keys[0] != key {
		t.Fatalf("orphans after the delete = %v %v", keys, err)
	}
	if err := other.repo.ForgetAIApplyScreenshotObjects(f.ctx, other.owner, []string{key}); err != nil {
		t.Fatal(err)
	}
	if keys, err := f.repo.AIApplyScreenshotKeys(f.ctx, f.owner); err != nil || len(keys) != 1 {
		t.Fatalf("another profile forgot the capture: %v %v", keys, err)
	}
	if err := f.repo.ForgetAIApplyScreenshotObjects(f.ctx, f.owner, []string{key}); err != nil {
		t.Fatal(err)
	}
	if keys, err := f.repo.AIApplyScreenshotKeys(f.ctx, f.owner); err != nil || len(keys) != 0 {
		t.Fatalf("keys after forgetting = %v %v", keys, err)
	}
}

func TestWithdrawalContactsPreferAuthenticatedEmployerMail(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	app := f.application(`{}`)
	thread, _, err := f.repo.AppendEmailMessage(f.ctx, f.owner, &app, nil, "spoof@acme.example", "Your application", "inbound", "p1",
		"spoof@acme.example", []string{"u@careers.example"}, "hi", "", json.RawMessage(`{"reply_to":"attacker@evil.example"}`))
	if err != nil {
		t.Fatal(err)
	}
	verified, err := f.repo.AppendEmailMessageToThread(f.ctx, thread.ID, f.owner, "Re: Your application", "inbound", "p2",
		"jobs@acme.example", []string{"u@careers.example"}, "hello", "", json.RawMessage(`{"reply_to":["recruiter@acme.example"]}`))
	if err != nil {
		t.Fatal(err)
	}
	if err := f.repo.MarkEmailMessageSenderVerified(f.ctx, verified.ID, f.owner); err != nil {
		t.Fatal(err)
	}
	if _, err := f.repo.AppendEmailMessageToThread(f.ctx, thread.ID, f.owner, "Re: Your application", "outbound", "p3",
		"u@careers.example", []string{"hiring@acme.example"}, "thanks", "", json.RawMessage(`{}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := f.repo.AppendEmailMessageToThread(f.ctx, thread.ID, f.owner, "Fwd", "outbound", "p4",
		"u@careers.example", []string{"me@personal.example"}, "copy", "", json.RawMessage(`{"forwardOf":1}`)); err != nil {
		t.Fatal(err)
	}
	var contact string
	if err := f.pool.QueryRow(f.ctx, `insert into jobs.jobtrace_contacts(profile_id, full_name, email) values($1, 'Pat', 'pat@acme.example') returning id::text`, f.owner).Scan(&contact); err != nil {
		t.Fatal(err)
	}
	f.exec(`insert into jobs.jobtrace_application_contacts(application_id, contact_id) values($1, $2)`, app, contact)

	contacts, err := f.repo.WithdrawalContacts(f.ctx, f.owner, app)
	if err != nil {
		t.Fatal(err)
	}
	var order []string
	for _, c := range contacts {
		order = append(order, c.Address)
	}
	want := []string{"jobs@acme.example", "hiring@acme.example", "pat@acme.example"}
	if len(order) != len(want) {
		t.Fatalf("contacts = %v, want %v", order, want)
	}
	for i := range want {
		if order[i] != want[i] {
			t.Fatalf("contacts = %v, want %v", order, want)
		}
	}
	if contacts[0].ThreadID != thread.ID || string(contacts[0].ReplyTo) != `["recruiter@acme.example"]` || contacts[2].ThreadID != "" {
		t.Fatalf("first = %+v third = %+v", contacts[0], contacts[2])
	}
	if contacts, err := f.other().repo.WithdrawalContacts(f.ctx, f.other().owner, app); err != nil || len(contacts) != 0 {
		t.Fatalf("another profile saw the contacts: %v %v", contacts, err)
	}
}

func TestSenderVerifiedColumnAndThreadVerdicts(t *testing.T) {
	f := newPossibleSubmitFixture(t)
	app := f.application(`{}`)
	thread, inbound, err := f.repo.AppendEmailMessage(f.ctx, f.owner, &app, nil, "jobs@acme.example", "Hello", "inbound", "v1",
		"jobs@acme.example", []string{"u@careers.example"}, "code 123456", "", json.RawMessage(`{"authentication":{"dkim":"pass"}}`))
	if err != nil {
		t.Fatal(err)
	}
	outbound, err := f.repo.AppendEmailMessageToThread(f.ctx, thread.ID, f.owner, "Re: Hello", "outbound", "v2",
		"u@careers.example", []string{"jobs@acme.example"}, "thanks", "", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	verdicts, err := f.repo.ThreadsSenderVerified(f.ctx, f.owner, []string{thread.ID, "not-a-uuid"})
	if err != nil || verdicts[thread.ID] {
		t.Fatalf("before marking = %v %v", verdicts, err)
	}
	if err := f.repo.MarkEmailMessageSenderVerified(f.ctx, outbound.ID, f.owner); err != nil {
		t.Fatal(err)
	}
	if err := f.other().repo.MarkEmailMessageSenderVerified(f.ctx, inbound.ID, f.other().owner); err != nil {
		t.Fatal(err)
	}
	if verdicts, _ := f.repo.ThreadsSenderVerified(f.ctx, f.owner, []string{thread.ID}); verdicts[thread.ID] {
		t.Fatal("an outbound message or another profile marked the thread verified")
	}
	if err := f.repo.MarkEmailMessageSenderVerified(f.ctx, inbound.ID, f.owner); err != nil {
		t.Fatal(err)
	}
	if verdicts, err := f.repo.ThreadsSenderVerified(f.ctx, f.owner, []string{thread.ID}); err != nil || !verdicts[thread.ID] {
		t.Fatalf("after marking = %v %v", verdicts, err)
	}
	if _, err := f.repo.AppendEmailMessageToThread(f.ctx, thread.ID, f.owner, "Re: Hello", "inbound", "v3",
		"other@acme.example", []string{"u@careers.example"}, "unsigned", "", json.RawMessage(`{}`)); err != nil {
		t.Fatal(err)
	}
	if verdicts, _ := f.repo.ThreadsSenderVerified(f.ctx, f.owner, []string{thread.ID}); verdicts[thread.ID] {
		t.Fatal("a thread with an unauthenticated message reads as verified")
	}
	recent, err := f.repo.RecentInboundApplyMail(f.ctx, f.owner, time.Now().Add(-time.Hour), 10)
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, m := range recent {
		seen[m.From] = m.SenderVerified
	}
	if !seen["jobs@acme.example"] || seen["other@acme.example"] {
		t.Fatalf("recent inbound verdicts = %v", seen)
	}
	found, err := f.repo.SearchEmailMessagesInFolder(f.ctx, f.owner, "123456", "", "", 10, 0)
	if err != nil || len(found) != 1 || !found[0].SenderVerified {
		t.Fatalf("search = %+v %v", found, err)
	}
	messages, err := f.repo.ListEmailMessages(f.ctx, thread.ID, f.owner)
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range messages {
		if m.SenderVerified != (m.ProviderID == "v1") {
			t.Fatalf("thread message %s senderVerified = %v", m.ProviderID, m.SenderVerified)
		}
	}
}
