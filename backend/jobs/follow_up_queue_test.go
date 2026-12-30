package jobs

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

type unavailableFollowUpStore struct{ *commercialTestStore }

func (*unavailableFollowUpStore) ListDueFollowUpContactRows(context.Context, string, time.Time) ([]followUpContactRow, error) {
	return nil, errors.New("contact query failed")
}

func TestFollowUpQueueFailsWhenContactsCannotBeRead(t *testing.T) {
	store := &unavailableFollowUpStore{&commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}}}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	if _, err := h.buildFollowUpQueueForProfile(context.Background(), proProfile().ID, ""); err == nil {
		t.Fatal("an unavailable queue must not look empty")
	}
}

func TestFollowUpActionRejectsAmbiguousTarget(t *testing.T) {
	store := &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	rec := httptest.NewRecorder()
	body := `{"action":"log_outreach","targetType":"either","applicationId":"` + uuid.NewString() + `","contactId":"` + uuid.NewString() + `"}`
	h.executeFollowUpAction(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)), proProfile().ID, ApplicationChangeSourceWeb)
	if rec.Code != http.StatusBadRequest || len(store.contactTouches) != 0 {
		t.Fatalf("response %d, touches %d", rec.Code, len(store.contactTouches))
	}
}

func TestFollowUpContactUpdatesAreAtomic(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db, owner)
		_, _ = db.Exec(ctx, `delete from identity.users where id=$1::uuid`, owner)
	})
	repo := NewRepository(db)
	c, err := repo.CreateContact(ctx, ContactInput{ProfileID: owner, FullName: "QA contact", Relationship: "recruiter", Source: "manual"})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC().Truncate(time.Second)
	horizon := now.Add(24 * time.Hour)
	due := now.Add(time.Hour)
	later := now.Add(48 * time.Hour)
	for _, when := range []*time.Time{&due, &later} {
		if _, err := repo.CreateContactTouch(ctx, ContactTouchInput{ProfileID: owner, ContactID: c.ID, Channel: "email", Direction: "outbound", Summary: "Existing", FollowUpAt: when}); err != nil {
			t.Fatal(err)
		}
	}
	check := func(touches, scheduled int, wantStatus string, wantDate *time.Time) {
		t.Helper()
		var n, pending int
		var status string
		var next *time.Time
		if err := db.QueryRow(ctx, `select count(*), count(t.follow_up_at), c.lead_status, c.next_follow_up_at
          from jobs.jobtrace_contact_touches t join jobs.jobtrace_contacts c on c.id=t.contact_id
          where c.id=$1::uuid group by c.id`, c.ID).Scan(&n, &pending, &status, &next); err != nil {
			t.Fatal(err)
		}
		if n != touches || pending != scheduled || status != wantStatus || (next == nil) != (wantDate == nil) || next != nil && !next.Equal(*wantDate) {
			t.Fatalf("touches=%d scheduled=%d status=%s date=%v", n, pending, status, next)
		}
	}
	check(2, 2, "new", nil)
	next := now.Add(5 * 24 * time.Hour)
	in := ContactTouchInput{ProfileID: owner, ContactID: c.ID, ApplicationID: uuid.NewString(), Direction: "outbound", Channel: "linkedin", Summary: "Confirmed", FollowUpAt: &next}
	if err := repo.UpdateContactFollowUp(ctx, in, horizon); !errors.Is(err, errContactMissing) {
		t.Fatalf("unowned application: %v", err)
	}
	check(2, 2, "new", nil)
	in.ApplicationID = ""
	if err := repo.UpdateContactFollowUp(ctx, in, horizon); err != nil {
		t.Fatal(err)
	}
	check(3, 2, "reached_out", &next)
	if err := repo.UpdateContactFollowUp(ctx, ContactTouchInput{ProfileID: owner, ContactID: c.ID}, horizon); err != nil {
		t.Fatal(err)
	}
	check(3, 2, "reached_out", nil)
}

func TestApplicationFollowUpCompletionSurvivesReload(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	t.Cleanup(db.Close)
	ctx := context.Background()
	owner, app := uuid.NewString(), uuid.NewString()
	if _, err := db.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, owner); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db, owner)
		_, _ = db.Exec(ctx, `delete from identity.users where id=$1::uuid`, owner)
	})
	now := time.Now().UTC().Truncate(time.Second)
	activity := now.Add(-8 * 24 * time.Hour)
	if _, err := db.Exec(ctx, `insert into jobs.jobtrace_applications
        (id,profile_id,status,job_title,applied_at,pipeline_activity_at)
        values ($1::uuid,$2::uuid,'applied','Engineer',$3,$3)`, app, owner, activity); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	queue := func(at time.Time, kind string) {
		t.Helper()
		rows, err := repo.ListFollowUpCandidates(ctx, owner)
		if err != nil {
			t.Fatal(err)
		}
		items := buildFollowUpQueue(rows, "Pat", at)
		if kind == "" && len(items) == 0 {
			return
		}
		if len(items) != 1 || items[0].CadenceKind != kind {
			t.Fatalf("want %q, got %v", kind, items)
		}
	}
	queue(now, "applied_checkin_7d")
	if err := repo.FinishApplicationFollowUp(ctx, uuid.NewString(), app, nil, "Done", false, nil); !errors.Is(err, errFollowUpApplicationMissing) {
		t.Fatal(err)
	}
	queue(now, "applied_checkin_7d")
	if err := repo.FinishApplicationFollowUp(ctx, owner, app, nil, "Done", false, nil); err != nil {
		t.Fatal(err)
	}
	queue(now, "")
	queue(now.Add(6*24*time.Hour), "applied_checkin_14d")
	var count int
	if err := db.QueryRow(ctx, `select count(*) from jobs.jobtrace_application_events where application_id=$1::uuid and kind='outreach'`, app).Scan(&count); err != nil || count != 0 {
		t.Fatalf("false outreach %d: %v", count, err)
	}
	if _, err := db.Exec(ctx, `insert into jobs.jobtrace_application_events(application_id,profile_id,kind,due_at) values ($1::uuid,$2::uuid,'reminder',now())`, app, owner); err != nil {
		t.Fatal(err)
	}
	queue(now, "explicit_reminder")
	next := now.Add(5 * 24 * time.Hour)
	if err := repo.FinishApplicationFollowUp(ctx, owner, app, &next, "Sent", true, nil); err != nil {
		t.Fatal(err)
	}
	queue(now, "")
	queue(next, "explicit_reminder")
	other := next.Add(24 * time.Hour)
	if err := repo.FinishApplicationFollowUp(ctx, owner, app, nil, "Done", false, &other); err != nil {
		t.Fatal(err)
	}
	queue(next, "explicit_reminder")
	if err := repo.FinishApplicationFollowUp(ctx, owner, app, nil, "Done", false, &next); err != nil {
		t.Fatal(err)
	}
	queue(now, "")
}

func TestFollowUpQueueHonorsFutureCommitmentsAndNewRounds(t *testing.T) {
	now := time.Now()
	past := now.Add(-time.Hour)
	future := now.Add(72 * time.Hour)
	row := followUpCandidateRow{Status: "interviewing", ActivityAt: now.Add(-8 * 24 * time.Hour), NextFollowUpAt: &future}
	if got := buildFollowUpQueue([]followUpCandidateRow{row}, "", now); len(got) != 0 {
		t.Fatal("premature automatic reminder")
	}
	row.NextFollowUpAt = nil
	row.PastRoundID = "round"
	row.PastRoundAt = &past
	row.LastCompletedAt = &now
	if got := buildFollowUpQueue([]followUpCandidateRow{row}, "", now); len(got) != 0 {
		t.Fatal("completed thank-you reappeared")
	}
	earlier := past.Add(-time.Hour)
	row.LastCompletedAt = &earlier
	if got := buildFollowUpQueue([]followUpCandidateRow{row}, "", now); len(got) != 1 || got[0].CadenceKind != "post_interview_thank_you" {
		t.Fatal("missed new interview")
	}
}

type followUpEventStore struct {
	*commercialTestStore
	app Application
}

func (s *followUpEventStore) GetApplication(context.Context, string, string) (*Application, error) {
	app := s.app
	return &app, nil
}

func (s *followUpEventStore) UpdateApplication(context.Context, string, string, ApplicationUpdate) (*Application, error) {
	app := s.app
	return &app, nil
}

func (s *followUpEventStore) FinishApplicationFollowUp(context.Context, string, string, *time.Time, string, bool, *time.Time) error {
	return nil
}

func TestFollowUpActionsTellOpenTabs(t *testing.T) {
	appID := uuid.NewString()
	store := &followUpEventStore{commercialTestStore: &commercialTestStore{fakeFeatureStore: &fakeFeatureStore{}}, app: Application{ID: appID, Status: "applied"}}
	h := newTestHandler(store, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	bus := NewApplicationEventBus()
	h.SetApplicationEventBus(bus)
	events, _, stop, _ := bus.Subscribe(proProfile().ID, 0)
	defer stop()
	for _, action := range []string{"done", "snooze", "log_outreach"} {
		rec := httptest.NewRecorder()
		h.executeFollowUpAction(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(`{"action":"`+action+`","applicationId":"`+appID+`"}`)),
			proProfile().ID, ApplicationChangeSourceExtension)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s = %d: %s", action, rec.Code, rec.Body.String())
		}
		select {
		case ev := <-events:
			if ev.Change.ApplicationID != appID || ev.Change.Source != ApplicationChangeSourceExtension {
				t.Fatalf("%s: event = %+v", action, ev.Change)
			}
		default:
			t.Fatalf("%s: no application change was published", action)
		}
	}
}
