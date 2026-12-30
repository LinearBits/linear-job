package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestMailThreadActions(t *testing.T) {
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

	newThread := func(subject, label string) (string, int64) {
		t.Helper()
		thread, msg, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "hr@acme.test", subject, "inbound",
			uuid.NewString(), "hr@acme.test", []string{"me@careers.test"}, "Hello   there.\nMore text.", "", json.RawMessage(`{}`))
		if err != nil {
			t.Fatal(err)
		}
		if label != "" {
			if _, err := repo.SetEmailMessageLabel(ctx, msg.ID, profileID, label); err != nil {
				t.Fatal(err)
			}
		}
		return thread.ID, msg.ID
	}
	interviewID, _ := newThread("Interview at Acme", "interview")
	rejectionID, rejectionMsg := newThread("Update on your application", "rejection")

	inbox, total, err := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Folder: "inbox"}, 50, 0)
	if err != nil || total != 2 || len(inbox) != 2 {
		t.Fatalf("inbox = %d/%d, err = %v", len(inbox), total, err)
	}
	if inbox[0].Preview != "Hello there. More text." || inbox[0].Label == "" || inbox[0].UnreadCount != 1 {
		t.Fatalf("thread row = %+v", inbox[0])
	}
	if only, _, _ := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Label: "interview"}, 50, 0); len(only) != 1 || only[0].ID != interviewID {
		t.Fatalf("label filter = %+v", only)
	}

	// Archive: out of the inbox, into Archived, and read.
	if ok, err := repo.SetEmailThreadArchived(ctx, profileID, rejectionID, true); err != nil || !ok {
		t.Fatalf("archive = %v, %v", ok, err)
	}
	if ok, _ := repo.SetEmailThreadArchived(ctx, otherID, interviewID, true); ok {
		t.Fatal("another profile archived the thread")
	}
	inbox, _, _ = repo.ListEmailThreads(ctx, profileID, MailThreadFilter{}, 50, 0)
	archived, _, _ := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Folder: "archived"}, 50, 0)
	if len(inbox) != 1 || len(archived) != 1 || !archived[0].Archived || archived[0].UnreadCount != 0 {
		t.Fatalf("after archive inbox=%+v archived=%+v", inbox, archived)
	}
	if unread, _ := repo.CountEmailUnread(ctx, profileID); unread != 1 {
		t.Fatalf("unread after archive = %d", unread)
	}
	// New mail revives it.
	if err := repo.ReviveEmailThread(ctx, profileID, rejectionID); err != nil {
		t.Fatal(err)
	}
	if inbox, _, _ = repo.ListEmailThreads(ctx, profileID, MailThreadFilter{}, 50, 0); len(inbox) != 2 {
		t.Fatalf("revived thread missing: %+v", inbox)
	}

	// Delete hides the thread and its messages; restore brings them back.
	if ok, err := repo.SetEmailThreadDeleted(ctx, profileID, interviewID, true); err != nil || !ok {
		t.Fatalf("delete = %v, %v", ok, err)
	}
	if inbox, _, _ = repo.ListEmailThreads(ctx, profileID, MailThreadFilter{}, 50, 0); len(inbox) != 1 {
		t.Fatalf("deleted thread still listed: %+v", inbox)
	}
	if msgs, _ := repo.SearchEmailMessages(ctx, profileID, "", "interview", 50, 0); len(msgs) != 0 {
		t.Fatalf("deleted thread's messages still searchable: %+v", msgs)
	}
	if ok, _ := repo.SetEmailThreadDeleted(ctx, profileID, interviewID, false); !ok {
		t.Fatal("restore failed")
	}
	if msgs, _ := repo.SearchEmailMessages(ctx, profileID, "", "interview", 50, 0); len(msgs) != 1 {
		t.Fatalf("restored messages = %+v", msgs)
	}

	// Linking to an application the profile owns, and not to anyone else's.
	var appID, otherApp string
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Engineer', 'Acme') returning id::text`, profileID).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `insert into jobs.jobtrace_applications (profile_id, status, job_title, job_company)
values ($1::uuid, 'applied', 'Engineer', 'Other') returning id::text`, otherID).Scan(&otherApp); err != nil {
		t.Fatal(err)
	}
	if ok, _ := repo.LinkEmailThreadApplication(ctx, profileID, interviewID, otherApp); ok {
		t.Fatal("linked to another profile's application")
	}
	if ok, err := repo.LinkEmailThreadApplication(ctx, profileID, interviewID, appID); err != nil || !ok {
		t.Fatalf("link = %v, %v", ok, err)
	}
	if th, _ := repo.GetEmailThread(ctx, interviewID, profileID); th == nil || th.ApplicationID != appID {
		t.Fatalf("linked thread = %+v", th)
	}

	// Messages: only the owner, only on visible threads.
	if m, _ := repo.GetEmailMessage(ctx, profileID, rejectionMsg); m == nil || m.Label != "rejection" {
		t.Fatalf("message = %+v", m)
	}
	if m, _ := repo.GetEmailMessage(ctx, otherID, rejectionMsg); m != nil {
		t.Fatal("another profile read the message")
	}

	// Forwarding settings: everything by default, then only chosen labels.
	if !repo.ShouldForwardLabel(ctx, profileID, "newsletter") {
		t.Fatal("default must forward everything")
	}
	handler := NewHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID}}, nil, nil, nil, nil)
	put := func(body string) int {
		rec := httptest.NewRecorder()
		handler.handlePutMailForwarding(rec, httptest.NewRequest(http.MethodPut, "/api/jobs/mail/forwarding", bytes.NewBufferString(body)))
		return rec.Code
	}
	if code := put(`{"forwardAll":false,"labels":["made_up"]}`); code != http.StatusBadRequest {
		t.Fatalf("unknown label accepted: %d", code)
	}
	if code := put(`{"forwardAll":false,"labels":["interview","offer","interview"]}`); code != http.StatusOK {
		t.Fatalf("save = %d", code)
	}
	if s, _ := repo.GetMailForwardSettings(ctx, profileID); s.ForwardAll || len(s.Labels) != 2 {
		t.Fatalf("saved settings = %+v", s)
	}
	if repo.ShouldForwardLabel(ctx, profileID, "newsletter") || !repo.ShouldForwardLabel(ctx, profileID, "offer") {
		t.Fatal("forwarding ignores the chosen labels")
	}

	// Handler: folder and label parameters reach the list.
	rec := httptest.NewRecorder()
	handler.handleListMailThreads(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/mail/threads?label=rejection", nil))
	var listed struct {
		Threads []EmailThread `json:"threads"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &listed); err != nil || rec.Code != http.StatusOK || len(listed.Threads) != 1 || listed.Threads[0].ID != rejectionID {
		t.Fatalf("handler list = %d %s", rec.Code, rec.Body.String())
	}

	// Tags: the candidate's tag wins over the classifier until cleared.
	tagThread := func(threadID, body string) (int, string) {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/jobs/mail/threads/"+threadID+"/label", bytes.NewBufferString(body))
		req.SetPathValue("id", threadID)
		handler.handleLabelMailThread(rec, req)
		return rec.Code, rec.Body.String()
	}
	if code, _ := tagThread(rejectionID, `{"label":"made_up"}`); code != http.StatusBadRequest {
		t.Fatalf("unknown tag accepted: %d", code)
	}
	if code, out := tagThread(rejectionID, `{"label":"Offer"}`); code != http.StatusOK || out != `{"label":"offer","labelSource":"user"}`+"\n" {
		t.Fatalf("tag = %d %q", code, out)
	}
	if only, _, _ := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Label: "offer"}, 50, 0); len(only) != 1 || only[0].ID != rejectionID || only[0].LabelSource != "user" {
		t.Fatalf("offer filter = %+v", only)
	}
	if only, _, _ := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Label: "rejection"}, 50, 0); len(only) != 0 {
		t.Fatalf("tagged thread still filed under its old label: %+v", only)
	}
	if ok, _ := repo.SetEmailThreadLabel(ctx, otherID, rejectionID, "interview"); ok {
		t.Fatal("another profile tagged the thread")
	}
	if code, out := tagThread(rejectionID, `{"label":""}`); code != http.StatusOK || out != `{"label":"rejection","labelSource":"auto"}`+"\n" {
		t.Fatalf("clear tag = %d %q", code, out)
	}

	// A thread of mail the candidate only sent has no label until tagged.
	sent, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "lead@corp.test", "Coffee chat?", "outbound",
		uuid.NewString(), "me@careers.test", []string{"lead@corp.test"}, "Hi!", "", json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if label, source, _ := repo.EmailThreadLabel(ctx, profileID, sent.ID); label != "" || source != "" {
		t.Fatalf("outbound-only thread label = %q/%q", label, source)
	}
	if ok, err := repo.SetEmailThreadLabel(ctx, profileID, sent.ID, "recruiter"); err != nil || !ok {
		t.Fatalf("tag outbound thread = %v, %v", ok, err)
	}
	if label, source, _ := repo.EmailThreadLabel(ctx, profileID, sent.ID); label != "recruiter" || source != "user" {
		t.Fatalf("outbound-only thread tag = %q/%q", label, source)
	}
	if rows, _, _ := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Label: "recruiter"}, 50, 0); len(rows) != 1 || rows[0].Preview != "You: Hi!" {
		t.Fatalf("outbound-only thread row = %+v", rows)
	}

	// Reply threading reads the inbound Message-IDs, oldest first.
	if _, err := repo.AppendEmailMessageToThread(ctx, interviewID, profileID, "Re: Interview at Acme", "inbound", uuid.NewString(),
		"hr@acme.test", []string{"me@careers.test"}, "Tuesday?", "", json.RawMessage(`{"message_id":"<m2@acme.test>"}`)); err != nil {
		t.Fatal(err)
	}
	if ids, err := repo.EmailThreadReplyIDs(ctx, profileID, interviewID); err != nil || len(ids) != 1 || ids[0] != "<m2@acme.test>" {
		t.Fatalf("reply ids = %v, %v", ids, err)
	}
	if ids, _ := repo.EmailThreadReplyIDs(ctx, otherID, interviewID); len(ids) != 0 {
		t.Fatalf("another profile read reply ids: %v", ids)
	}
}
