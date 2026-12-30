package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type inboxCaptureStore struct {
	Store
	filter NotificationFilter
	page   NotificationsPage
}

func (s *inboxCaptureStore) ListNotifications(_ context.Context, _ string, filter NotificationFilter) (NotificationsPage, error) {
	s.filter = filter
	return s.page, nil
}

func TestInboxEndpointPagesOnlyUpdates(t *testing.T) {
	store := &inboxCaptureStore{page: NotificationsPage{
		Notifications: []Notification{}, Unread: 102, UnreadUpdates: 81,
		HasMore: true, Limit: 100, Offset: 30,
	}}
	h := newTestHandler(store, fakeAuth{p: &profile.Profile{ID: testProfileID}}, nil, nil, nil, nil)
	w := httptest.NewRecorder()
	h.handleListInbox(w, httptest.NewRequest(http.MethodGet, "/api/jobs/inbox?source=updates&limit=500&offset=30&q=%20old%20role%20", nil))
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", w.Code, w.Body.String())
	}
	if store.filter != (NotificationFilter{Limit: 100, Offset: 30, Search: "old role", UpdatesOnly: true}) {
		t.Fatalf("filter = %+v", store.filter)
	}
	var page NotificationsPage
	if err := json.Unmarshal(w.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	if page.UnreadUpdates != 81 || !page.HasMore || page.Offset != 30 {
		t.Fatalf("response = %+v", page)
	}
	for _, path := range []string{
		"/api/jobs/inbox?source=unknown",
		"/api/jobs/inbox?q=" + strings.Repeat("x", 121),
	} {
		w = httptest.NewRecorder()
		h.handleListInbox(w, httptest.NewRequest(http.MethodGet, path, nil))
		if w.Code != http.StatusBadRequest {
			t.Fatalf("path %s: status = %d", path, w.Code)
		}
	}
}

func TestInboxPagesAndCountsAcrossOlderRows(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	profileID := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), profileID)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id = $1::uuid`, profileID)
	}()
	if _, err := db.Pool().Exec(ctx, `
insert into jobs.jobtrace_notifications (profile_id, kind, title, body, read_at, created_at)
select $1::uuid,
  case when i % 10 = 0 and i = 20 then 'interview_request'
       when i % 10 = 0 then 'email_reply' else 'stage_change' end,
  case when i = 1 then 'Rare old role' else 'Update ' || i end,
  case when i = 20 then E'interview-event:20\nmail-thread:20'
       when i % 10 = 0 then 'mail-thread:' || i else 'Stage changed' end,
  case when i in (119, 120) then now() else null end,
  now() - (120 - i) * interval '1 minute'
from generate_series(1, 120) i`, profileID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	seen := make(map[int64]bool)
	for offset, want := range map[int]int{0: 30, 30: 30, 60: 30, 90: 18} {
		page, err := repo.ListNotifications(ctx, profileID, NotificationFilter{
			Limit: 30, Offset: offset, UpdatesOnly: true,
		})
		if err != nil || len(page.Notifications) != want {
			t.Fatalf("offset %d: rows = %d, want %d, err = %v", offset, len(page.Notifications), want, err)
		}
		if page.HasMore != (offset < 90) || page.Unread != 118 || page.UnreadUpdates != 107 {
			t.Fatalf("offset %d: page = %+v", offset, page)
		}
		for _, item := range page.Notifications {
			if seen[item.ID] {
				t.Fatalf("duplicate notification %d", item.ID)
			}
			seen[item.ID] = true
		}
	}
	if len(seen) != 108 {
		t.Fatalf("saw %d update notifications, want 108", len(seen))
	}
	match, err := repo.ListNotifications(ctx, profileID, NotificationFilter{
		Limit: 30, Search: "rare old", UpdatesOnly: true,
	})
	if err != nil || len(match.Notifications) != 1 || match.Notifications[0].Title != "Rare old role" {
		t.Fatalf("old matching update = %+v, err = %v", match.Notifications, err)
	}
}
