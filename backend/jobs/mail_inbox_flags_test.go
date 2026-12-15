package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
)

const flagThreadID = "11111111-1111-4111-8111-111111111111"

// flagStore records what the flag, summary and signature endpoints pass on.
type flagStore struct {
	Store
	found      bool
	starred    *bool
	snoozed    *time.Time
	snoozeHit  bool
	bulkIDs    []string
	bulkAction string
	bulkLabel  string
	summaryIDs []string
	signature  string
}

func (s *flagStore) SetEmailThreadStarred(_ context.Context, _, _ string, starred bool) (bool, error) {
	s.starred = &starred
	return s.found, nil
}

func (s *flagStore) SetEmailThreadSnoozed(_ context.Context, _, _ string, until *time.Time) (bool, error) {
	s.snoozed, s.snoozeHit = until, true
	return s.found, nil
}

func (s *flagStore) MarkEmailThreadUnread(context.Context, string, string) (bool, int, error) {
	return s.found, 1, nil
}

func (s *flagStore) PurgeEmailThread(context.Context, string, string) (bool, error) {
	return s.found, nil
}

func (s *flagStore) BulkUpdateEmailThreads(_ context.Context, _ string, ids []string, action, label string) (int, error) {
	s.bulkIDs, s.bulkAction, s.bulkLabel = ids, action, label
	return len(ids), nil
}

func (s *flagStore) CountMailFolders(context.Context, string) (MailFolderCounts, error) {
	return MailFolderCounts{Inbox: 3, Unread: 1, Labels: map[string]int{"interview": 2}}, nil
}

func (s *flagStore) SummarizeApplicationMail(_ context.Context, _ string, ids []string) ([]ApplicationMailSummary, error) {
	s.summaryIDs = ids
	return []ApplicationMailSummary{}, nil
}

func (s *flagStore) GetMailSignature(context.Context, string) (string, error) {
	return s.signature, nil
}

func (s *flagStore) PutMailSignature(_ context.Context, _ string, sig string) (string, error) {
	s.signature = sig
	return sig, nil
}

func flagHandler(repo Store) *Handler {
	return NewHandler(repo, fakeAuth{p: &profile.Profile{ID: testProfileID}}, nil, nil, nil, nil)
}

func callMail(h http.HandlerFunc, method, target, threadID, body string) *httptest.ResponseRecorder {
	var reader *bytes.Reader
	if body != "" {
		reader = bytes.NewReader([]byte(body))
	}
	var req *http.Request
	if reader != nil {
		req = httptest.NewRequest(method, target, reader)
	} else {
		req = httptest.NewRequest(method, target, nil)
	}
	if threadID != "" {
		req.SetPathValue("id", threadID)
	}
	rec := httptest.NewRecorder()
	h(rec, req)
	return rec
}

func TestMailFlagEndpointsValidateBeforeStore(t *testing.T) {
	bare := flagHandler(&sendMailStore{})
	for name, fn := range map[string]http.HandlerFunc{
		"star": bare.handleStarMailThread, "snooze": bare.handleSnoozeMailThread,
		"unread": bare.handleUnreadMailThread, "purge": bare.handlePurgeMailThread,
	} {
		if rec := callMail(fn, http.MethodPost, "/x", "not-a-uuid", `{}`); rec.Code != http.StatusBadRequest {
			t.Errorf("%s with a bad id = %d, want 400", name, rec.Code)
		}
		if rec := callMail(fn, http.MethodPost, "/x", flagThreadID, `{"until":""}`); rec.Code != http.StatusServiceUnavailable {
			t.Errorf("%s without a store = %d, want 503", name, rec.Code)
		}
	}
	for name, fn := range map[string]http.HandlerFunc{
		"counts": bare.handleMailCounts, "applications": bare.handleMailApplications, "signature": bare.handleGetMailSignature,
	} {
		if rec := callMail(fn, http.MethodGet, "/x", "", ""); rec.Code != http.StatusServiceUnavailable {
			t.Errorf("%s without a store = %d, want 503", name, rec.Code)
		}
	}
}

func TestStarMailThread(t *testing.T) {
	store := &flagStore{found: true}
	h := flagHandler(store)
	if rec := callMail(h.handleStarMailThread, http.MethodPost, "/x", flagThreadID, ""); rec.Code != http.StatusNoContent || store.starred == nil || !*store.starred {
		t.Fatalf("star without a body = %d, starred %v", rec.Code, store.starred)
	}
	if rec := callMail(h.handleStarMailThread, http.MethodPost, "/x", flagThreadID, `{"starred":false}`); rec.Code != http.StatusNoContent || *store.starred {
		t.Fatalf("unstar = %d, starred %v", rec.Code, *store.starred)
	}
	if rec := callMail(h.handleStarMailThread, http.MethodPost, "/x", flagThreadID, `{"starred":`); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad json = %d", rec.Code)
	}
	store.found = false
	if rec := callMail(h.handleStarMailThread, http.MethodPost, "/x", flagThreadID, `{}`); rec.Code != http.StatusNotFound {
		t.Fatalf("missing thread = %d, want 404", rec.Code)
	}
}

func TestArchiveMailThreadAcceptsNoBody(t *testing.T) {
	store := &archiveStore{}
	h := flagHandler(store)
	if rec := callMail(h.handleArchiveMailThread, http.MethodPost, "/x", flagThreadID, ""); rec.Code != http.StatusNoContent || !store.archived {
		t.Fatalf("archive without a body = %d (archived %v)", rec.Code, store.archived)
	}
}

type archiveStore struct {
	mailThreadStore
	Store
	archived bool
}

func (s *archiveStore) SetEmailThreadArchived(_ context.Context, _, _ string, archived bool) (bool, error) {
	s.archived = archived
	return true, nil
}

func TestSnoozeMailThread(t *testing.T) {
	store := &flagStore{found: true}
	h := flagHandler(store)
	now := time.Now().UTC()
	for _, tc := range []struct {
		body string
		want int
	}{
		{`{}`, http.StatusBadRequest},
		{`{"until":"tomorrow"}`, http.StatusBadRequest},
		{`{"until":"` + now.Add(-time.Minute).Format(time.RFC3339) + `"}`, http.StatusBadRequest},
		{`{"until":"` + now.Add(367*24*time.Hour).Format(time.RFC3339) + `"}`, http.StatusBadRequest},
	} {
		store.snoozeHit = false
		if rec := callMail(h.handleSnoozeMailThread, http.MethodPost, "/x", flagThreadID, tc.body); rec.Code != tc.want || store.snoozeHit {
			t.Errorf("snooze %s = %d (stored %v), want %d", tc.body, rec.Code, store.snoozeHit, tc.want)
		}
	}
	wake := now.Add(2 * time.Hour).Truncate(time.Second)
	body := `{"until":"` + wake.Format("2006-01-02T15:04:05.000Z07:00") + `"}`
	if rec := callMail(h.handleSnoozeMailThread, http.MethodPost, "/x", flagThreadID, body); rec.Code != http.StatusNoContent || store.snoozed == nil || !store.snoozed.Equal(wake) {
		t.Fatalf("snooze = %d, until %v want %v", rec.Code, store.snoozed, wake)
	}
	if rec := callMail(h.handleSnoozeMailThread, http.MethodPost, "/x", flagThreadID, `{"until":""}`); rec.Code != http.StatusNoContent || store.snoozed != nil {
		t.Fatalf("wake = %d, until %v", rec.Code, store.snoozed)
	}
	store.found = false
	if rec := callMail(h.handleSnoozeMailThread, http.MethodPost, "/x", flagThreadID, `{"until":""}`); rec.Code != http.StatusNotFound {
		t.Fatalf("missing thread = %d, want 404", rec.Code)
	}
}

func TestUnreadAndPurgeMailThread(t *testing.T) {
	store := &flagStore{found: true}
	h := flagHandler(store)
	if rec := callMail(h.handleUnreadMailThread, http.MethodPost, "/x", flagThreadID, ""); rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"updated":1}` {
		t.Fatalf("unread = %d %s", rec.Code, rec.Body.String())
	}
	if rec := callMail(h.handlePurgeMailThread, http.MethodPost, "/x", flagThreadID, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("purge = %d", rec.Code)
	}
	store.found = false
	if rec := callMail(h.handleUnreadMailThread, http.MethodPost, "/x", flagThreadID, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("unread on a missing thread = %d", rec.Code)
	}
	if rec := callMail(h.handlePurgeMailThread, http.MethodPost, "/x", flagThreadID, ""); rec.Code != http.StatusNotFound {
		t.Fatalf("purge outside trash = %d", rec.Code)
	}
}

func TestBulkMailThreads(t *testing.T) {
	store := &flagStore{}
	h := flagHandler(store)
	tooMany := make([]string, maxMailBulkIDs+1)
	for i := range tooMany {
		tooMany[i] = flagThreadID
	}
	big, _ := json.Marshal(map[string]any{"ids": tooMany, "action": "read"})
	for _, body := range []string{
		string(big),
		`{"ids":["nope"],"action":"read"}`,
		`{"ids":["` + flagThreadID + `"],"action":"explode"}`,
		`{"ids":["` + flagThreadID + `"],"action":"label","label":"made_up"}`,
		`{"ids":`,
	} {
		store.bulkAction = ""
		if rec := callMail(h.handleBulkMailThreads, http.MethodPost, "/x", "", body); rec.Code != http.StatusBadRequest || store.bulkAction != "" {
			t.Errorf("bulk %.60s = %d, want 400", body, rec.Code)
		}
	}
	upper := strings.ToUpper(flagThreadID)
	rec := callMail(h.handleBulkMailThreads, http.MethodPost, "/x", "",
		`{"ids":["`+flagThreadID+`","`+upper+`"],"action":"Label","label":"Offer"}`)
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"updated":1}` {
		t.Fatalf("bulk label = %d %s", rec.Code, rec.Body.String())
	}
	if store.bulkAction != "label" || store.bulkLabel != "offer" || len(store.bulkIDs) != 1 {
		t.Fatalf("bulk passed %q %q %v", store.bulkAction, store.bulkLabel, store.bulkIDs)
	}
	if rec := callMail(h.handleBulkMailThreads, http.MethodPost, "/x", "", `{"ids":[],"action":"purge"}`); rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"updated":0}` {
		t.Fatalf("empty bulk = %d %s", rec.Code, rec.Body.String())
	}
}

func TestMailCountsAndApplications(t *testing.T) {
	store := &flagStore{}
	h := flagHandler(store)
	rec := callMail(h.handleMailCounts, http.MethodGet, "/x", "", "")
	want := `{"inbox":3,"unread":1,"starred":0,"snoozed":0,"awaiting":0,"sent":0,"archived":0,"trash":0,"labels":{"interview":2}}`
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != want {
		t.Fatalf("counts = %d %s", rec.Code, rec.Body.String())
	}
	if rec := callMail(h.handleMailApplications, http.MethodGet, "/x?ids="+flagThreadID+",bad", "", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad application id = %d", rec.Code)
	}
	ids := make([]string, 0, maxMailSummaryIDs+1)
	for i := 0; i <= maxMailSummaryIDs; i++ {
		ids = append(ids, fmt.Sprintf("00000000-0000-4000-8000-%012d", i))
	}
	if rec := callMail(h.handleMailApplications, http.MethodGet, "/x?ids="+strings.Join(ids, ","), "", ""); rec.Code != http.StatusBadRequest {
		t.Fatalf("too many application ids = %d", rec.Code)
	}
	rec = callMail(h.handleMailApplications, http.MethodGet, "/x?ids=,"+flagThreadID+","+flagThreadID, "", "")
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"applications":[]}` || len(store.summaryIDs) != 1 {
		t.Fatalf("applications = %d %s ids %v", rec.Code, rec.Body.String(), store.summaryIDs)
	}
	rec = callMail(h.handleMailApplications, http.MethodGet, "/x", "", "")
	if rec.Code != http.StatusOK || len(store.summaryIDs) != 0 {
		t.Fatalf("all applications = %d ids %v", rec.Code, store.summaryIDs)
	}
}

func TestMailSignature(t *testing.T) {
	store := &flagStore{}
	h := flagHandler(store)
	if rec := callMail(h.handlePutMailSignature, http.MethodPut, "/x", "", `{"signature":"`+strings.Repeat("é", 1001)+`"}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("long signature = %d", rec.Code)
	}
	rec := callMail(h.handlePutMailSignature, http.MethodPut, "/x", "", `{"signature":"  `+strings.Repeat("é", 1000)+`\n"}`)
	if rec.Code != http.StatusOK || store.signature != strings.Repeat("é", 1000) {
		t.Fatalf("signature = %d %q", rec.Code, store.signature)
	}
	store.signature = "Jane"
	if rec := callMail(h.handleGetMailSignature, http.MethodGet, "/x", "", ""); rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"signature":"Jane"}` {
		t.Fatalf("get signature = %d %s", rec.Code, rec.Body.String())
	}
}

func TestListMailThreadsValidatesFolderAndApplication(t *testing.T) {
	h := flagHandler(&sendMailStore{})
	for _, target := range []string{
		"/api/jobs/mail/threads?folder=spam",
		"/api/jobs/mail/threads?application=nope",
	} {
		if rec := callMail(h.handleListMailThreads, http.MethodGet, target, "", ""); rec.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", target, rec.Code)
		}
	}
}

// replyStore serves a thread that is in Trash.
type replyStore struct {
	Store
	thread EmailThread
}

func (s *replyStore) GetEmailThread(context.Context, string, string) (*EmailThread, error) {
	t := s.thread
	return &t, nil
}

func TestReplyRefusesThreadInTrash(t *testing.T) {
	p := &profile.Profile{ID: testProfileID, Email: "candidate@example.com", IsAdmin: true}
	deliverer := &testMailDeliverer{}
	svc := mail.NewService(deliverer, mail.Config{From: "LinearBits <noreply@linearbits.com>", ApplyMailDomain: "careers.linearbits.com"})
	store := &replyStore{thread: EmailThread{ID: flagThreadID, Counterpart: "hr@acme.test", Deleted: true}}
	h := NewHandler(store, fakeAuth{p: p}, nil, nil, nil, svc)
	rec := callMail(h.handleReplyMailThread, http.MethodPost, "/x", flagThreadID, `{"body":"Thanks!"}`)
	if rec.Code != http.StatusNotFound || len(deliverer.sentFrom) != 0 {
		t.Fatalf("reply to a deleted thread = %d, sends %d", rec.Code, len(deliverer.sentFrom))
	}
}

func TestParseSnoozeUntil(t *testing.T) {
	now := time.Date(2026, 11, 15, 12, 0, 0, 0, time.UTC)
	if until, msg := parseSnoozeUntil(" ", now); until != nil || msg != "" {
		t.Fatalf("blank = %v %q", until, msg)
	}
	if until, msg := parseSnoozeUntil("2026-11-15T09:00:00-05:00", now); msg != "" || until == nil || !until.Equal(now.Add(2*time.Hour)) || until.Location() != time.UTC {
		t.Fatalf("offset time = %v %q", until, msg)
	}
	if _, msg := parseSnoozeUntil(now.Format(time.RFC3339), now); msg == "" {
		t.Fatal("now must be refused")
	}
	if _, msg := parseSnoozeUntil(now.Add(maxMailSnooze).Format(time.RFC3339), now); msg != "" {
		t.Fatalf("366 days out refused: %q", msg)
	}
}

func TestMailInboxRoutesResolve(t *testing.T) {
	mux := http.NewServeMux()
	flagHandler(&sendMailStore{}).Register(mux)
	for _, tc := range []struct{ method, path, want string }{
		{http.MethodPost, "/api/jobs/mail/threads/bulk", "POST /api/jobs/mail/threads/bulk"},
		{http.MethodPost, "/api/jobs/mail/threads/" + flagThreadID + "/star", "POST /api/jobs/mail/threads/{id}/star"},
		{http.MethodPost, "/api/jobs/mail/threads/" + flagThreadID + "/snooze", "POST /api/jobs/mail/threads/{id}/snooze"},
		{http.MethodPost, "/api/jobs/mail/threads/" + flagThreadID + "/unread", "POST /api/jobs/mail/threads/{id}/unread"},
		{http.MethodPost, "/api/jobs/mail/threads/" + flagThreadID + "/purge", "POST /api/jobs/mail/threads/{id}/purge"},
		{http.MethodGet, "/api/jobs/mail/threads/" + flagThreadID, "GET /api/jobs/mail/threads/{id}"},
		{http.MethodGet, "/api/jobs/mail/counts", "GET /api/jobs/mail/counts"},
		{http.MethodGet, "/api/jobs/mail/applications", "GET /api/jobs/mail/applications"},
		{http.MethodGet, "/api/jobs/mail/signature", "GET /api/jobs/mail/signature"},
		{http.MethodPut, "/api/jobs/mail/signature", "PUT /api/jobs/mail/signature"},
	} {
		if _, got := mux.Handler(httptest.NewRequest(tc.method, tc.path, nil)); got != tc.want {
			t.Errorf("%s %s routes to %q, want %q", tc.method, tc.path, got, tc.want)
		}
	}
}
