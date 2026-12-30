package jobs

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestForwardSubjectFoldsControlCharacters(t *testing.T) {
	cases := map[string]string{
		"Interview\r\ninvite":     "Fwd: Interview invite",
		"  Offer\tletter\x00 ":    "Fwd: Offer letter",
		"Fwd: already\nforwarded": "Fwd: already forwarded",
		"\r\n":                    "Fwd:",
	}
	for in, want := range cases {
		if got := forwardSubject(in); got != want {
			t.Errorf("forwardSubject(%q) = %q, want %q", in, got, want)
		}
		if strings.ContainsAny(forwardSubject(in), "\r\n") {
			t.Errorf("forwardSubject(%q) kept a line break", in)
		}
	}
}

// exportStore yields rows one at a time, as the repository does.
type exportStore struct {
	Store
	rows []MailExportRow
	fail error
}

func (s *exportStore) EachMailForExport(_ context.Context, _ string, fn func(MailExportRow) error) error {
	for _, row := range s.rows {
		if err := fn(row); err != nil {
			return err
		}
	}
	return s.fail
}

func TestExportMailStreamsRows(t *testing.T) {
	store := &exportStore{rows: []MailExportRow{
		{ReceivedAt: time.Date(2026, 11, 15, 8, 0, 0, 0, time.UTC), Direction: "inbound", From: "=cmd@x.test",
			To: []string{"me@careers.test"}, Subject: "Hello", Label: "interview", Body: "Hi there"},
	}}
	h := flagHandler(store)
	w := httptest.NewRecorder()
	h.handleExportMail(w, httptest.NewRequest(http.MethodGet, "/api/jobs/mail/export", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("status %d", w.Code)
	}
	if ct := w.Header().Get("Content-Type"); !strings.HasPrefix(ct, "text/csv") {
		t.Fatalf("content-type %q", ct)
	}
	records, err := csv.NewReader(strings.NewReader(strings.TrimPrefix(w.Body.String(), csvUTF8Mark))).ReadAll()
	if err != nil {
		t.Fatal(err)
	}
	if len(records) != 2 || records[0][0] != "Received" || records[1][2] != "'=cmd@x.test" || records[1][9] != "Hi there" {
		t.Fatalf("records %q", records)
	}
	// People read the file: categories, direction and time in their words, not keys.
	if records[1][0] != "2026-11-15 08:00 UTC" || records[1][1] != "Received" || records[1][5] != "Interview invite" {
		t.Fatalf("row not human-readable: %q", records[1])
	}
	if got := mailLabelName("assessment_invite"); got != "Assessment invite" {
		t.Fatalf("mailLabelName = %q", got)
	}
	if got := mailLabelName("brand_new_label"); got != "brand new label" {
		t.Fatalf("unknown label = %q", got)
	}
	if got := mailExportDirection("outbound"); got != "Sent" {
		t.Fatalf("direction = %q", got)
	}

	// An empty inbox still gets a header row; a failure before any row is a 500.
	w = httptest.NewRecorder()
	flagHandler(&exportStore{}).handleExportMail(w, httptest.NewRequest(http.MethodGet, "/api/jobs/mail/export", nil))
	if w.Code != http.StatusOK || !strings.HasPrefix(w.Body.String(), csvUTF8Mark+"Received,") {
		t.Fatalf("empty export: %d %q", w.Code, w.Body.String())
	}
	w = httptest.NewRecorder()
	flagHandler(&exportStore{fail: errors.New("db down")}).handleExportMail(w, httptest.NewRequest(http.MethodGet, "/api/jobs/mail/export", nil))
	if w.Code != http.StatusInternalServerError {
		t.Fatalf("failed export status %d", w.Code)
	}
}

// A snoozed archived thread comes back to the inbox; archiving ends a
// snooze; and a forwarded copy never makes a thread look sent or awaited.
func TestMailReviewFixes(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		bg := context.Background()
		_ = database.CleanProfileJobsData(bg, pool, profileID)
		_, _ = pool.Exec(bg, `delete from identity.users where id = $1::uuid`, profileID)
	}()
	repo := NewRepository(db)
	newInbound := func(subject string) string {
		t.Helper()
		thread, _, err := repo.AppendEmailMessage(ctx, profileID, nil, nil, "hr@acme.test", subject, "inbound",
			uuid.NewString(), "hr@acme.test", []string{"me@careers.test"}, "Hello from Acme.", "", nil)
		if err != nil {
			t.Fatal(err)
		}
		return thread.ID
	}
	inFolder := func(folder, id string) bool {
		t.Helper()
		threads, _, err := repo.ListEmailThreads(ctx, profileID, MailThreadFilter{Folder: folder}, 50, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, th := range threads {
			if th.ID == id {
				return true
			}
		}
		return false
	}

	// Snoozing an archived thread takes it out of Archived; once it wakes it is in the inbox.
	snoozed := newInbound("Snooze me")
	if ok, err := repo.SetEmailThreadArchived(ctx, profileID, snoozed, true); err != nil || !ok {
		t.Fatalf("archive: %v %v", ok, err)
	}
	soon := time.Now().Add(time.Hour)
	if ok, err := repo.SetEmailThreadSnoozed(ctx, profileID, snoozed, &soon); err != nil || !ok {
		t.Fatalf("snooze: %v %v", ok, err)
	}
	if inFolder("archived", snoozed) || !inFolder("snoozed", snoozed) {
		t.Fatal("a snoozed thread must leave Archived for Snoozed")
	}
	if _, err := pool.Exec(ctx, `update jobs.jobtrace_email_threads set snoozed_until = now() - interval '1 minute' where id = $1::uuid`, snoozed); err != nil {
		t.Fatal(err)
	}
	if !inFolder("inbox", snoozed) {
		t.Fatal("a woken snooze must be back in the inbox")
	}

	// Archiving a snoozed thread ends the snooze, single and bulk.
	for _, bulk := range []bool{false, true} {
		id := newInbound("Archive me")
		if _, err := repo.SetEmailThreadSnoozed(ctx, profileID, id, &soon); err != nil {
			t.Fatal(err)
		}
		if bulk {
			if _, err := repo.BulkUpdateEmailThreads(ctx, profileID, []string{id}, "archive", ""); err != nil {
				t.Fatal(err)
			}
		} else if _, err := repo.SetEmailThreadArchived(ctx, profileID, id, true); err != nil {
			t.Fatal(err)
		}
		if inFolder("snoozed", id) || !inFolder("archived", id) {
			t.Fatalf("bulk=%v: archiving must end the snooze", bulk)
		}
	}

	// A forwarded copy is a record, not mail to the employer.
	fwd := newInbound("Interview next week")
	raw, _ := json.Marshal(map[string]any{"providerId": "p1", "to": "me@personal.test", "forwardOf": 1})
	if _, err := repo.AppendEmailMessageToThread(ctx, fwd, profileID, "Fwd: Interview next week", "outbound", "p1",
		"me@careers.test", []string{"me@personal.test"}, "---------- Forwarded message ----------", "", raw); err != nil {
		t.Fatal(err)
	}
	if inFolder("awaiting", fwd) || inFolder("sent", fwd) || !inFolder("inbox", fwd) {
		t.Fatal("a forwarded copy must not file the thread under Waiting or Sent")
	}
	got, err := repo.GetEmailThread(ctx, fwd, profileID)
	if err != nil || got == nil {
		t.Fatalf("get: %v", err)
	}
	if got.LastDirection != "inbound" || strings.HasPrefix(got.Preview, "You:") {
		t.Fatalf("forward leaked into the thread summary: direction %q preview %q", got.LastDirection, got.Preview)
	}
	if got.MessageCount != 2 {
		t.Fatalf("message count %d, want the forward kept in the thread", got.MessageCount)
	}
	counts, err := repo.CountMailFolders(ctx, profileID)
	if err != nil {
		t.Fatal(err)
	}
	if counts.Awaiting != 0 || counts.Sent != 0 {
		t.Fatalf("counts %+v", counts)
	}

	// The export preserves the full stored body.
	long := newInbound("Long mail")
	if _, err := pool.Exec(ctx, `update jobs.jobtrace_email_messages set body_text = repeat('x', 40000) where thread_id = $1::uuid`, long); err != nil {
		t.Fatal(err)
	}
	maxBody := 0
	if err := repo.EachMailForExport(ctx, profileID, func(row MailExportRow) error {
		if len(row.Body) > maxBody {
			maxBody = len(row.Body)
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if maxBody != 40000 {
		t.Fatalf("longest exported body %d, want 40000", maxBody)
	}
}
