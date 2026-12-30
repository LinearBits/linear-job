package jobhub

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/LinearBits/linear-job/internal/privateworkspace"
	"github.com/LinearBits/linear-job/privacy"
)

// Run with the same disposable TEST_DATABASE_URL used by newHubEnv. Separate
// muxes model concurrent browser tabs hitting different server processes.
func TestPrivateTrackerPostgres(t *testing.T) {
	e := newHubEnv(t)
	id := uuid.NewString()
	if _, err := e.db.Exec(e.ctx, "insert into identity.users (id) values ($1::uuid)", id); err != nil {
		t.Fatal(err)
	}
	erase := func() {
		for _, rule := range privacy.Plan().ErasureRules {
			if rule.Table != "jobs.private_follow_ups" {
				continue
			}
			if _, err := e.db.Exec(e.ctx, `delete from `+rule.Table+` where `+rule.Column+` = $1::uuid`, id); err != nil {
				t.Error(err)
			}
		}
		if _, err := e.db.Exec(e.ctx, "delete from identity.users where id = $1::uuid", id); err != nil {
			t.Error(err)
		}
	}
	t.Cleanup(erase)
	archive := configureWorkspace()
	installTracker(t, archive, testTrackerFile)
	mux := func(profileID string) *http.ServeMux {
		p := verifiedWorkspaceProfile(admin)
		p.ID = profileID
		reader := *archive
		reader.cfg.Store = &reader
		hub := New(Deps{Auth: fakeAuth{p: p}, Pool: e.db.Pool(), PrivateWorkspace: reader.cfg}, Config{})
		m := http.NewServeMux()
		hub.Register(m)
		return m
	}
	for revision := range 2 {
		responses := make(chan int, 2)
		for _, variant := range []string{"one", "two"} {
			app := mux(id)
			go func() {
				data := trackerBody(revision, strings.Replace(testTrackerState, "Private company", "Private company "+variant, 1))
				req := httptest.NewRequest(http.MethodPost, privateQueueURL, strings.NewReader(data))
				req.Header.Set("X-Jobs-Profile", id)
				req.Header.Set("Content-Type", "application/json")
				res := httptest.NewRecorder()
				app.ServeHTTP(res, req)
				responses <- res.Code
			}()
		}
		first, second := <-responses, <-responses
		if !(first == 200 && second == 409 || second == 200 && first == 409) {
			t.Fatalf("expected one writer at revision %d, got %d and %d", revision, first, second)
		}
	}
	repo := privateworkspace.NewFollowUpRepository(e.db)
	revision, ciphertext, err := repo.Load(e.ctx, id)
	if err != nil || revision != 2 || len(ciphertext) <= 28 || bytes.Contains(ciphertext, []byte("Private company")) || bytes.Contains(ciphertext, []byte("2026-11-01")) {
		t.Fatalf("expected encrypted revision 2, got revision %d, %v", revision, err)
	}
	// Bypass the HTTP read-before-write check to prove the database enforces
	// compare-and-swap on both creation and replacement.
	for _, stale := range []int64{0, 1} {
		if ok, err := repo.Replace(e.ctx, id, stale, ciphertext); err != nil || ok {
			t.Fatalf("stale write: %t, %v", ok, err)
		}
	}
	if data := trackerRequest(t, mux(id), id, privateQueueURL, "", 200); !strings.Contains(data, "Private company") {
		t.Fatal("fresh server could not reopen tracker")
	}
	if data := trackerRequest(t, mux(id), id, privateReminderURL, "", 200); data != `{"due":2,"initialized":true,"overdue":1,"revision":2}` {
		t.Fatal("server returned wrong reminder summary")
	}
	other := uuid.NewString()
	if data := trackerRequest(t, mux(other), other, privateQueueURL, "", 200); !strings.Contains(data, `"state":null`) {
		t.Fatal("another profile inherited the saved tracker")
	}
	var publicRows int
	err = e.db.QueryRow(e.ctx, `
select
 (select count(*) from jobs.jobtrace_applications where profile_id=$1::uuid)
 + (select count(*) from jobs.jobtrace_application_events where profile_id=$1::uuid)
 + (select count(*) from jobs.jobtrace_contacts where profile_id=$1::uuid)
 + (select count(*) from jobs.jobtrace_notifications where profile_id=$1::uuid)
 + (select count(*) from jobs.notification_email_outbox where profile_id=$1::uuid)`, id).Scan(&publicRows)
	if err != nil || publicRows != 0 {
		t.Fatalf("expected no ordinary records or notifications, got %d, %v", publicRows, err)
	}
	erase()
	if rev, data, err := repo.Load(e.ctx, id); err != nil || rev != 0 || data != nil {
		t.Fatalf("encrypted tracker survived profile deletion: %v", err)
	}
}
