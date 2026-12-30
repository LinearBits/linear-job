package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/google/uuid"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestMailInboxFlags(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID, otherID := uuid.NewString(), uuid.NewString()
	for _, id := range []string{profileID, otherID} {
		if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
	}
	defer func() {
		for _, id := range []string{profileID, otherID} {
			_ = jobdb.CleanProfileJobsData(context.Background(), pool, id)
			_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, id)
		}
	}()
	repo := NewRepository(db)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	newApp := func(owner, company string) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Engineer', $2) returning id::text`, owner, company).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	inbound := func(owner, from, subject, label, raw string) (string, int64) {
		t.Helper()
		thread, msg, err := repo.AppendEmailMessage(ctx, owner, nil, nil, from, subject, "inbound",
			uuid.NewString(), from, []string{"me@careers.test"}, "Hello.", "", json.RawMessage(raw))
		if err != nil {
			t.Fatal(err)
		}
		if label != "" {
			if _, err := repo.SetEmailMessageLabel(ctx, msg.ID, owner, label); err != nil {
				t.Fatal(err)
			}
		}
		return thread.ID, msg.ID
	}
	ids := func(threads []EmailThread) []string {
		out := make([]string, len(threads))
		for i, th := range threads {
			out[i] = th.ID
		}
		return out
	}
	list := func(f MailThreadFilter) []EmailThread {
		t.Helper()
		threads, total, err := repo.ListEmailThreads(ctx, profileID, f, 50, 0)
		if err != nil {
			t.Fatal(err)
		}
		if total != len(threads) {
			t.Fatalf("%+v total %d != rows %d", f, total, len(threads))
		}
		return threads
	}
	same := func(name string, got []string, want ...string) {
		t.Helper()
		if len(got) != len(want) {
			t.Fatalf("%s = %v, want %v", name, got, want)
		}
		for i := range want {
			if got[i] != want[i] {
				t.Fatalf("%s = %v, want %v", name, got, want)
			}
		}
	}

	appID := newApp(profileID, "Acme")
	interviewID, interviewMsg := inbound(profileID, "hr@acme.test", "Interview at Acme", "interview", `{"from":"Priya Shah <hr@acme.test>"}`)
	rejectionID, _ := inbound(profileID, "jobs@globex.test", "Update", "rejection", `{}`)
	sentOnly, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "lead@corp.test", "Coffee?", "outbound",
		uuid.NewString(), "me@careers.test", []string{"lead@corp.test"}, "Hi!", "", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	repliedID, _ := inbound(profileID, "tal@initech.test", "Next steps", "recruiter", `{}`)
	if _, err := repo.AppendEmailMessageToThread(ctx, repliedID, profileID, "Re: Next steps", "outbound", uuid.NewString(),
		"me@careers.test", []string{"tal@initech.test"}, "Sounds good.", "", nil); err != nil {
		t.Fatal(err)
	}
	otherThread, _ := inbound(otherID, "hr@acme.test", "Not yours", "", `{}`)
	if ok, err := repo.LinkEmailThreadApplication(ctx, profileID, interviewID, appID); err != nil || !ok {
		t.Fatalf("link = %v %v", ok, err)
	}
	// Spread the threads out in time so ordering is checkable.
	exec(`update jobs.jobtrace_email_threads set last_message_at = now() - interval '4 hours' where id = $1::uuid`, interviewID)
	exec(`update jobs.jobtrace_email_threads set last_message_at = now() - interval '3 hours' where id = $1::uuid`, rejectionID)
	exec(`update jobs.jobtrace_email_threads set last_message_at = now() - interval '2 hours' where id = $1::uuid`, sentOnly.ID)
	exec(`update jobs.jobtrace_email_threads set last_message_at = now() - interval '1 hours' where id = $1::uuid`, repliedID)

	inbox := list(MailThreadFilter{})
	same("inbox", ids(inbox), repliedID, sentOnly.ID, rejectionID, interviewID)
	row := inbox[3]
	if row.JobTitle != "Engineer" || row.JobCompany != "Acme" || row.ApplicationStatus != "applied" ||
		row.LastDirection != "inbound" || row.MessageCount != 1 || row.Starred || row.SnoozedUntil != nil ||
		row.CounterpartName != "Priya Shah" || row.Label != "interview" {
		t.Fatalf("linked thread row = %+v", row)
	}
	if inbox[0].LastDirection != "outbound" || inbox[0].MessageCount != 2 {
		t.Fatalf("replied thread row = %+v", inbox[0])
	}
	same("awaiting", ids(list(MailThreadFilter{Folder: "awaiting"})), repliedID, sentOnly.ID)
	same("sent", ids(list(MailThreadFilter{Folder: "sent"})), repliedID, sentOnly.ID)
	same("from name", ids(list(MailThreadFilter{From: "priya"})), interviewID)
	same("from address", ids(list(MailThreadFilter{From: "initech"})), repliedID)
	same("application", ids(list(MailThreadFilter{ApplicationID: appID})), interviewID)
	if unread, _ := repo.CountEmailUnread(ctx, profileID); unread != 3 {
		t.Fatalf("unread badge = %d, want 3", unread)
	}

	// Star: listed under Starred in any archive state, never from Trash.
	if ok, err := repo.SetEmailThreadStarred(ctx, profileID, interviewID, true); err != nil || !ok {
		t.Fatalf("star = %v %v", ok, err)
	}
	if ok, _ := repo.SetEmailThreadStarred(ctx, otherID, interviewID, true); ok {
		t.Fatal("another profile starred the thread")
	}
	if ok, _ := repo.SetEmailThreadArchived(ctx, profileID, interviewID, true); !ok {
		t.Fatal("archive failed")
	}
	same("starred", ids(list(MailThreadFilter{Folder: "starred"})), interviewID)
	same("archived", ids(list(MailThreadFilter{Folder: "archived"})), interviewID)
	same("all for application", ids(list(MailThreadFilter{Folder: "all", ApplicationID: appID})), interviewID)
	same("inbox after archive", ids(list(MailThreadFilter{})), repliedID, sentOnly.ID, rejectionID)

	// Snooze: out of the inbox and the badge until it wakes, then by wake time.
	future := time.Now().Add(2 * time.Hour)
	if ok, err := repo.SetEmailThreadSnoozed(ctx, profileID, rejectionID, &future); err != nil || !ok {
		t.Fatalf("snooze = %v %v", ok, err)
	}
	same("inbox while snoozed", ids(list(MailThreadFilter{})), repliedID, sentOnly.ID)
	snoozed := list(MailThreadFilter{Folder: "snoozed"})
	same("snoozed", ids(snoozed), rejectionID)
	if snoozed[0].SnoozedUntil == nil || snoozed[0].UnreadCount != 1 {
		t.Fatalf("snoozed row = %+v (snooze must not mark read)", snoozed[0])
	}
	// Only the replied thread's inbound mail is in view.
	if unread, _ := repo.CountEmailUnread(ctx, profileID); unread != 1 {
		t.Fatalf("unread badge while snoozed/archived = %d, want 1", unread)
	}
	exec(`update jobs.jobtrace_email_threads set snoozed_until = now() - interval '1 minute' where id = $1::uuid`, rejectionID)
	woken := list(MailThreadFilter{})
	same("inbox after wake", ids(woken), rejectionID, repliedID, sentOnly.ID)
	if woken[0].SnoozedUntil != nil {
		t.Fatalf("a past snooze is reported: %+v", woken[0])
	}
	// New mail on a snoozed thread wakes it.
	if ok, _ := repo.SetEmailThreadSnoozed(ctx, profileID, rejectionID, &future); !ok {
		t.Fatal("re-snooze failed")
	}
	if err := repo.ReviveEmailThread(ctx, profileID, rejectionID); err != nil {
		t.Fatal(err)
	}
	if th, _ := repo.GetEmailThread(ctx, rejectionID, profileID); th == nil || th.SnoozedUntil != nil {
		t.Fatalf("revived thread still snoozed: %+v", th)
	}
	if ok, _ := repo.SetEmailThreadSnoozed(ctx, profileID, rejectionID, nil); !ok {
		t.Fatal("clear snooze failed")
	}

	// Unread: the newest inbound message only, and only the owner.
	if _, err := repo.MarkEmailThreadRead(ctx, repliedID, profileID); err != nil {
		t.Fatal(err)
	}
	if found, n, err := repo.MarkEmailThreadUnread(ctx, profileID, repliedID); err != nil || !found || n != 1 {
		t.Fatalf("unread = %v %d %v", found, n, err)
	}
	if found, n, _ := repo.MarkEmailThreadUnread(ctx, profileID, repliedID); !found || n != 0 {
		t.Fatalf("unread twice = %v %d", found, n)
	}
	if found, n, _ := repo.MarkEmailThreadUnread(ctx, profileID, sentOnly.ID); !found || n != 0 {
		t.Fatalf("unread on sent-only = %v %d", found, n)
	}
	if found, _, _ := repo.MarkEmailThreadUnread(ctx, otherID, repliedID); found {
		t.Fatal("another profile marked the thread unread")
	}

	// Trash: readable with its flags, refused by link/label/archive/star/snooze.
	if ok, _ := repo.SetEmailThreadDeleted(ctx, profileID, sentOnly.ID, true); !ok {
		t.Fatal("delete failed")
	}
	same("trash", ids(list(MailThreadFilter{Folder: "trash"})), sentOnly.ID)
	if th, _ := repo.GetEmailThread(ctx, sentOnly.ID, profileID); th == nil || !th.Deleted || th.LastDirection != "outbound" {
		t.Fatalf("trashed thread read = %+v", th)
	}
	if msgs, _ := repo.ListEmailMessages(ctx, sentOnly.ID, profileID); len(msgs) != 1 {
		t.Fatalf("trashed thread messages = %d", len(msgs))
	}
	if ok, _ := repo.LinkEmailThreadApplication(ctx, profileID, sentOnly.ID, appID); ok {
		t.Fatal("linked a thread in trash")
	}
	if ok, _ := repo.SetEmailThreadArchived(ctx, profileID, sentOnly.ID, true); ok {
		t.Fatal("archived a thread in trash")
	}
	if ok, _ := repo.SetEmailThreadStarred(ctx, profileID, sentOnly.ID, true); ok {
		t.Fatal("starred a thread in trash")
	}
	if ok, _ := repo.SetEmailThreadSnoozed(ctx, profileID, sentOnly.ID, &future); ok {
		t.Fatal("snoozed a thread in trash")
	}

	// Counts agree with the lists.
	counts, err := repo.CountMailFolders(ctx, profileID)
	if err != nil {
		t.Fatal(err)
	}
	want := MailFolderCounts{Inbox: 2, Unread: 2, Starred: 1, Snoozed: 0, Awaiting: 1, Sent: 1, Archived: 1, Trash: 1}
	if counts.Inbox != want.Inbox || counts.Unread != want.Unread || counts.Starred != want.Starred ||
		counts.Snoozed != want.Snoozed || counts.Awaiting != want.Awaiting || counts.Sent != want.Sent ||
		counts.Archived != want.Archived || counts.Trash != want.Trash ||
		len(counts.Labels) != 2 || counts.Labels["rejection"] != 1 || counts.Labels["recruiter"] != 1 {
		t.Fatalf("counts = %+v, want %+v with rejection+recruiter labels", counts, want)
	}
	for folder, n := range map[string]int{"inbox": counts.Inbox, "starred": counts.Starred, "snoozed": counts.Snoozed,
		"awaiting": counts.Awaiting, "sent": counts.Sent, "archived": counts.Archived, "trash": counts.Trash} {
		if got := len(list(MailThreadFilter{Folder: folder})); got != n {
			t.Fatalf("%s list %d != count %d", folder, got, n)
		}
	}
	if unread, _ := repo.CountEmailUnread(ctx, profileID); unread != 2 {
		t.Fatalf("unread badge = %d, want 2", unread)
	}

	// Application summary: the linked threads, newest first.
	secondID, _ := inbound(profileID, "cto@acme.test", "Final round", "interview", `{}`)
	if ok, _ := repo.LinkEmailThreadApplication(ctx, profileID, secondID, appID); !ok {
		t.Fatal("link second failed")
	}
	summaries, err := repo.SummarizeApplicationMail(ctx, profileID, []string{appID})
	if err != nil || len(summaries) != 1 {
		t.Fatalf("summaries = %+v %v", summaries, err)
	}
	if s := summaries[0]; s.ApplicationID != appID || s.Threads != 2 || s.Unread != 1 || s.LatestThreadID != secondID ||
		s.LastDirection != "inbound" || s.LastMessageAt.IsZero() {
		t.Fatalf("summary = %+v", s)
	}
	if all, _ := repo.SummarizeApplicationMail(ctx, profileID, nil); len(all) != 1 {
		t.Fatalf("all summaries = %+v", all)
	}
	if theirs, _ := repo.SummarizeApplicationMail(ctx, otherID, []string{appID}); len(theirs) != 0 {
		t.Fatalf("another profile saw the summary: %+v", theirs)
	}

	// Bulk: only the profile's own threads change.
	if n, err := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID, otherThread}, "star", ""); err != nil || n != 2 {
		t.Fatalf("bulk star = %d %v", n, err)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID}, "unstar", ""); n != 2 {
		t.Fatalf("bulk unstar = %d", n)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID, otherThread}, "label", "offer"); n != 2 {
		t.Fatalf("bulk label = %d", n)
	}
	if label, source, _ := repo.EmailThreadLabel(ctx, otherID, otherThread); label == "offer" || source == "user" {
		t.Fatal("bulk label reached another profile")
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID}, "read", ""); n != 2 {
		t.Fatalf("bulk read = %d messages", n)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID, otherThread}, "unread", ""); n != 2 {
		t.Fatalf("bulk unread = %d messages", n)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID}, "archive", ""); n != 2 {
		t.Fatalf("bulk archive = %d", n)
	}
	if unread, _ := repo.CountEmailUnread(ctx, profileID); unread != 1 {
		t.Fatalf("archive must mark read; badge = %d", unread)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID}, "unarchive", ""); n != 2 {
		t.Fatalf("bulk unarchive = %d", n)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, repliedID}, "purge", ""); n != 0 {
		t.Fatalf("bulk purge outside trash = %d", n)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, otherThread}, "delete", ""); n != 1 {
		t.Fatalf("bulk delete = %d", n)
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, otherID, []string{otherThread}, "delete", ""); n != 1 {
		t.Fatal("other profile could not delete its own thread")
	}
	if n, _ := repo.BulkUpdateEmailThreads(ctx, profileID, []string{rejectionID, otherThread}, "purge", ""); n != 1 {
		t.Fatalf("bulk purge = %d", n)
	}
	if th, _ := repo.GetEmailThread(ctx, otherThread, otherID); th == nil {
		t.Fatal("bulk purge removed another profile's thread")
	}
	if th, _ := repo.GetEmailThread(ctx, rejectionID, profileID); th != nil {
		t.Fatal("purged thread still readable")
	}

	// Purge: only from Trash, with its messages and the interview events found in them.
	if _, err := repo.UpsertInterviewEvent(ctx, InterviewEventInput{
		ProfileID: profileID, SourceMessageID: interviewMsg, ThreadID: interviewID, Title: "Interview", Confidence: 90,
	}); err != nil {
		t.Fatal(err)
	}
	if ok, _ := repo.PurgeEmailThread(ctx, profileID, interviewID); ok {
		t.Fatal("purged a thread outside trash")
	}
	if ok, _ := repo.SetEmailThreadDeleted(ctx, profileID, interviewID, true); !ok {
		t.Fatal("delete failed")
	}
	if ok, _ := repo.PurgeEmailThread(ctx, otherID, interviewID); ok {
		t.Fatal("another profile purged the thread")
	}
	if ok, err := repo.PurgeEmailThread(ctx, profileID, interviewID); err != nil || !ok {
		t.Fatalf("purge = %v %v", ok, err)
	}
	var left int
	if err := pool.QueryRow(ctx, `select (select count(*) from jobs.jobtrace_email_messages where thread_id = $1::uuid)
  + (select count(*) from jobs.jobtrace_interview_events where thread_id = $1::uuid)`, interviewID).Scan(&left); err != nil || left != 0 {
		t.Fatalf("purge left %d rows (%v)", left, err)
	}

	// Signature and forwarding never overwrite each other.
	if sig, _ := repo.GetMailSignature(ctx, profileID); sig != "" {
		t.Fatalf("default signature = %q", sig)
	}
	if sig, err := repo.PutMailSignature(ctx, profileID, "Jane Doe"); err != nil || sig != "Jane Doe" {
		t.Fatalf("put signature = %q %v", sig, err)
	}
	if s, _ := repo.GetMailForwardSettings(ctx, profileID); !s.ForwardAll || len(s.Labels) != 0 {
		t.Fatalf("signature row changed forwarding defaults: %+v", s)
	}
	if _, err := repo.PutMailForwardSettings(ctx, profileID, MailForwardSettings{ForwardAll: false, Labels: []string{"offer"}}); err != nil {
		t.Fatal(err)
	}
	if sig, _ := repo.GetMailSignature(ctx, profileID); sig != "Jane Doe" {
		t.Fatalf("forwarding save clobbered the signature: %q", sig)
	}
	if _, err := repo.PutMailSignature(ctx, profileID, ""); err != nil {
		t.Fatal(err)
	}
	if s, _ := repo.GetMailForwardSettings(ctx, profileID); s.ForwardAll || len(s.Labels) != 1 {
		t.Fatalf("signature save changed forwarding: %+v", s)
	}

	// Handlers over the real repository.
	handler := NewHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID}}, nil, nil, nil, nil)
	call := func(fn http.HandlerFunc, method, target, threadID, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, bytes.NewBufferString(body))
		if threadID != "" {
			req.SetPathValue("id", threadID)
		}
		rec := httptest.NewRecorder()
		fn(rec, req)
		return rec
	}
	if rec := call(handler.handleStarMailThread, http.MethodPost, "/x", repliedID, ``); rec.Code != http.StatusNoContent {
		t.Fatalf("star handler = %d %s", rec.Code, rec.Body.String())
	}
	rec := call(handler.handleListMailThreads, http.MethodGet, "/api/jobs/mail/threads?folder=starred", "", "")
	var listed struct {
		Threads []map[string]any `json:"threads"`
		Unread  int              `json:"unread"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listed); err != nil || rec.Code != http.StatusOK || len(listed.Threads) != 1 {
		t.Fatalf("starred list = %d %s", rec.Code, rec.Body.String())
	}
	if th := listed.Threads[0]; th["starred"] != true || th["lastDirection"] != "outbound" || th["messageCount"] != float64(2) {
		t.Fatalf("starred thread json = %v", th)
	}
	if rec := call(handler.handleGetMailThread, http.MethodGet, "/x", sentOnly.ID, ""); rec.Code != http.StatusOK ||
		!bytes.Contains(rec.Body.Bytes(), []byte(`"deleted":true`)) {
		t.Fatalf("trashed thread read = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(handler.handleMailCounts, http.MethodGet, "/x", "", ""); rec.Code != http.StatusOK ||
		!bytes.Contains(rec.Body.Bytes(), []byte(`"starred":1`)) {
		t.Fatalf("counts handler = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(handler.handleMailApplications, http.MethodGet, "/x?ids="+appID, "", ""); rec.Code != http.StatusOK ||
		!bytes.Contains(rec.Body.Bytes(), []byte(`"latestThreadId":"`+secondID+`"`)) {
		t.Fatalf("applications handler = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(handler.handleBulkMailThreads, http.MethodPost, "/x", "", `{"ids":["`+repliedID+`"],"action":"unstar"}`); rec.Code != http.StatusOK ||
		rec.Body.String() != `{"updated":1}`+"\n" {
		t.Fatalf("bulk handler = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(handler.handlePutMailSignature, http.MethodPut, "/x", "", `{"signature":"  Best,\nJane  "}`); rec.Code != http.StatusOK ||
		rec.Body.String() != `{"signature":"Best,\nJane"}`+"\n" {
		t.Fatalf("signature handler = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(handler.handlePurgeMailThread, http.MethodPost, "/x", repliedID, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("purge outside trash = %d", rec.Code)
	}
}

// Anchored mail joins a thread by counterpart only when that cannot cross to
// another application or into Trash, and a stale job id does not lose it.
func TestAppendEmailMessageAnchors(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, profileID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()
	repo := NewRepository(db)
	newApp := func(company string) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Engineer', $2) returning id::text`, profileID, company).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	send := func(appID *string, jobID *string, to string) EmailThread {
		t.Helper()
		thread, _, err := repo.AppendEmailMessage(ctx, profileID, appID, jobID, to, "Hello", "outbound",
			uuid.NewString(), "me@careers.test", []string{to}, "Hi.", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		return thread
	}
	appA, appB := newApp("Acme A"), newApp("Acme B")
	threadA := send(&appA, nil, "jobs@acme.test")
	if threadA.ApplicationID != appA {
		t.Fatalf("thread A = %+v", threadA)
	}
	// Same employer address, another application: a new thread, not A's.
	threadB := send(&appB, nil, "jobs@acme.test")
	if threadB.ID == threadA.ID || threadB.ApplicationID != appB {
		t.Fatalf("application B joined A's thread: %+v", threadB)
	}
	// A thread in Trash is not reused.
	if ok, _ := repo.SetEmailThreadDeleted(ctx, profileID, threadA.ID, true); !ok {
		t.Fatal("delete failed")
	}
	if again := send(&appA, nil, "jobs@acme.test"); again.ID == threadA.ID {
		t.Fatal("mail joined a thread in trash")
	}
	// An unlinked thread joined by anchored mail takes the anchor.
	loose, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "lead@acme.test", "Hi", "inbound",
		uuid.NewString(), "lead@acme.test", []string{"me@careers.test"}, "Hey", "", nil)
	if err != nil {
		t.Fatal(err)
	}
	appC := newApp("Acme C")
	if joined := send(&appC, nil, "lead@acme.test"); joined.ID != loose.ID || joined.ApplicationID != appC {
		t.Fatalf("anchored mail on the loose thread = %+v", joined)
	}
	// A job id that does not exist is dropped instead of failing the store.
	ghost := uuid.NewString()
	if th := send(nil, &ghost, "new@corp.test"); th.ID == "" || th.JobID != "" {
		t.Fatalf("ghost job thread = %+v", th)
	}
	// Another profile's application is not linked.
	otherID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, otherID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, otherID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, otherID)
	}()
	var foreignApp string
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Engineer', 'X') returning id::text`, otherID).Scan(&foreignApp); err != nil {
		t.Fatal(err)
	}
	if th := send(&foreignApp, nil, "someone@x.test"); th.ApplicationID != "" {
		t.Fatalf("linked another profile's application: %+v", th)
	}
}
