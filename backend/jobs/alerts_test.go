package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type candidateScoreAlertStore struct {
	*fakeAlertStore
	requested []string
}

type emptyMatchingResumeSource struct{ richResumeSource }

func (emptyMatchingResumeSource) ResumeMappingForOwner(context.Context, string, string) (json.RawMessage, bool, error) {
	return json.RawMessage(`{}`), true, nil
}

func TestSavedSearchDoesNotConsumeJobsBeforeResumeSkillsAreAvailable(t *testing.T) {
	store := &candidateScoreAlertStore{fakeAlertStore: newFakeAlertStore()}
	h := &Handler{repo: store, resumes: emptyMatchingResumeSource{}}
	_, err := h.scoreAndFloor(context.Background(), SavedSearch{ResumeID: testResumeID, MatchFloor: 60}, []JobSummary{{ID: "pending"}})
	if err == nil || len(store.requested) > 0 {
		t.Fatalf("unready resume was scored as a permanent mismatch: error=%v requested=%v", err, store.requested)
	}
}

func (s *candidateScoreAlertStore) ListJobsForMatch(_ context.Context, ids []string) ([]JobMatchData, error) {
	s.requested = ids
	return []JobMatchData{{ID: "older-job", Title: "Go Engineer", Description: "Go, PostgreSQL and Docker."}}, nil
}

func TestSavedSearchScoresTheExactUnscoredCandidates(t *testing.T) {
	store := &candidateScoreAlertStore{fakeAlertStore: newFakeAlertStore()}
	h := &Handler{repo: store, resumes: richResumeSource{}}
	ss := SavedSearch{ResumeID: testResumeID, ProfileID: testProfileID, MatchFloor: 60}
	out, err := h.scoreAndFloor(context.Background(), ss, []JobSummary{{ID: "older-job"}})
	if err != nil || len(out) != 1 || out[0].MatchScore == nil || *out[0].MatchScore < 60 {
		t.Fatalf("unscored backlog candidate was lost: %+v, error=%v", out, err)
	}
	if len(store.requested) != 1 || store.requested[0] != "older-job" {
		t.Fatalf("scored unrelated board rows: %v", store.requested)
	}
}

func TestDispatchHoldsUnscoredCandidatesWithoutAdvancingWatermark(t *testing.T) {
	store := newFakeAlertStore()
	ss := instantSearch("s1")
	ss.ResumeID, ss.MatchFloor = "r1", 60
	store.due = []SavedSearch{ss}
	store.jobs = []JobSummary{jobSeen("unscored", 20), jobSeen("scored", 10)}
	score := 90
	store.jobs[1].MatchScore = &score
	h := &Handler{repo: store}
	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(store.hits) != 0 || !store.due[0].CursorAt.Equal(ss.CursorAt) {
		t.Fatalf("unavailable scoring lost pending jobs: hits=%v cursor=%v", store.hits, store.due[0].CursorAt)
	}
}

func TestSavedSearchWithoutScoreFloorKeepsUnscoredCandidates(t *testing.T) {
	h := &Handler{}
	got, err := h.scoreAndFloor(context.Background(), SavedSearch{ResumeID: "r1"}, []JobSummary{{ID: "unscored"}})
	if err != nil || len(got) != 1 || got[0].ID != "unscored" {
		t.Fatalf("unscored job was hidden despite no floor: %+v %v", got, err)
	}
}

// fakeAlertStore is an in-memory Store + savedSearchStore for the dispatcher.
// It simulates the hit-ledger dedupe and cursor/cadence persistence so multi-pass
// idempotency and daily-cap behavior can be asserted without a database.
type fakeAlertStore struct {
	Store // embedded: any unimplemented Store method panics if hit

	due        []SavedSearch
	jobs       []JobSummary
	hits       map[string]*int // "searchID|jobID" -> score
	notifs     int
	lastFilter JobFilter
}

func newFakeAlertStore() *fakeAlertStore {
	return &fakeAlertStore{hits: map[string]*int{}}
}

// --- Store methods the dispatcher touches ---

func (s *fakeAlertStore) ListJobs(ctx context.Context, f JobFilter) (JobsPage, error) {
	s.lastFilter = f
	jobs := s.jobs
	if f.SeenAfter != nil {
		jobs = nil
		for _, job := range s.jobs {
			if afterSavedSearchCursor(job, *f.SeenAfter, f.SeenAfterID) {
				jobs = append(jobs, job)
			}
		}
	}
	return JobsPage{Jobs: jobs, Total: int64(len(jobs)), Limit: int(f.Limit)}, nil
}

func (s *fakeAlertStore) CreateNotification(ctx context.Context, profileID, kind, title, body string, jobID, applicationID *string) (Notification, error) {
	s.notifs++
	return Notification{}, nil
}

// --- savedSearchStore methods ---

// ListDueSavedSearches ignores cursor/limit and always returns the full due
// set: every test's due list is far smaller than any real batch cap, so the
// dispatcher's batch loop always exhausts it in one call, same as before
// pagination was added.
func (s *fakeAlertStore) ListDueSavedSearches(ctx context.Context, cursor string, limit int) ([]SavedSearch, error) {
	return s.due, nil
}

func (s *fakeAlertStore) InsertSavedSearchHit(ctx context.Context, searchID, jobID string, score *int) (bool, error) {
	key := searchID + "|" + jobID
	if _, ok := s.hits[key]; ok {
		return false, nil // dedupe: already alerted
	}
	s.hits[key] = score
	return true, nil
}

func (s *fakeAlertStore) CountSavedSearchHitsSince(ctx context.Context, searchID string, since time.Time) (int, error) {
	n := 0
	for k := range s.hits {
		if len(k) >= len(searchID) && k[:len(searchID)] == searchID {
			n++
		}
	}
	return n, nil
}

func (s *fakeAlertStore) MarkSavedSearchAlerted(ctx context.Context, id string, cursor time.Time, jobID string) error {
	now := time.Now().UTC()
	for i := range s.due {
		if s.due[i].ID == id {
			s.due[i].CursorAt = cursor
			s.due[i].CursorJobID = jobID
			s.due[i].LastAlertAt = &now
		}
	}
	return nil
}

func (s *fakeAlertStore) CreateSavedSearch(context.Context, SavedSearchInput) (SavedSearch, error) {
	return SavedSearch{}, nil
}
func (s *fakeAlertStore) GetSavedSearch(context.Context, string, string) (*SavedSearch, error) {
	return nil, nil
}
func (s *fakeAlertStore) ListSavedSearches(context.Context, string) ([]SavedSearch, error) {
	return nil, nil
}
func (s *fakeAlertStore) UpdateSavedSearch(context.Context, SavedSearchInput) (*SavedSearch, error) {
	return nil, nil
}
func (s *fakeAlertStore) DeleteSavedSearch(context.Context, string, string) (bool, error) {
	return false, nil
}
func (s *fakeAlertStore) CountSavedSearches(context.Context, string) (int, error) { return 0, nil }
func (s *fakeAlertStore) ListActiveSavedSearchCompanies(context.Context) ([]string, error) {
	return nil, nil
}
func (s *fakeAlertStore) ListActiveSavedSearchResumes(context.Context) ([]string, error) {
	return nil, nil
}

func jobSeen(id string, minutesAgo int) JobSummary {
	return JobSummary{
		ID:          id,
		Title:       "Role " + id,
		CompanyName: "Acme",
		FirstSeenAt: time.Now().Add(-time.Duration(minutesAgo) * time.Minute),
	}
}

func instantSearch(id string) SavedSearch {
	return SavedSearch{
		ID:        id,
		ProfileID: "profile-1",
		Name:      "watch",
		Filter:    []byte(`{}`),
		Channels:  []string{"inbox"},
		Cadence:   "instant",
		Timezone:  "UTC",
		// cursor in the past so all jobs are candidates on the first pass.
		CursorAt: time.Now().Add(-24 * time.Hour),
		Active:   true,
	}
}

// Two passes over the same new jobs produce one hit row per job and one
// notification — never a double-notify.
func TestDispatchIdempotency(t *testing.T) {
	store := newFakeAlertStore()
	store.due = []SavedSearch{instantSearch("s1")}
	store.jobs = []JobSummary{jobSeen("j1", 30), jobSeen("j2", 20)}
	h := &Handler{repo: store}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("pass 1: %v", err)
	}
	if len(store.hits) != 2 {
		t.Fatalf("pass 1 hits = %d, want 2", len(store.hits))
	}
	if store.notifs != 1 {
		t.Fatalf("pass 1 notifications = %d, want 1", store.notifs)
	}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("pass 2: %v", err)
	}
	if len(store.hits) != 2 {
		t.Errorf("pass 2 created duplicate hits: %d, want 2", len(store.hits))
	}
	if store.notifs != 1 {
		t.Errorf("pass 2 double-notified: %d, want 1", store.notifs)
	}
}

// The daily cap truncates alerts and holds the remainder across passes.
func TestDispatchDailyCap(t *testing.T) {
	store := newFakeAlertStore()
	ss := instantSearch("s1")
	ss.DailyCap = 1
	store.due = []SavedSearch{ss}
	// Three candidates; oldest is alerted first (FIFO), newer two are withheld.
	store.jobs = []JobSummary{jobSeen("j1", 30), jobSeen("j2", 20), jobSeen("j3", 10)}
	h := &Handler{repo: store}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("pass 1: %v", err)
	}
	if len(store.hits) != 1 {
		t.Fatalf("daily cap not enforced: hits = %d, want 1", len(store.hits))
	}
	// The oldest job is the one alerted.
	if _, ok := store.hits["s1|j1"]; !ok {
		t.Errorf("FIFO violated: expected oldest job j1 to be alerted, hits=%v", store.hits)
	}

	// Second pass: cap already spent for the day -> still 1 hit.
	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("pass 2: %v", err)
	}
	if len(store.hits) != 1 {
		t.Errorf("cap leaked across passes: hits = %d, want 1", len(store.hits))
	}
}

// A search inside its quiet window holds every hit — nothing is alerted or
// dropped, and the cursor is not advanced.
func TestDispatchQuietHoursHold(t *testing.T) {
	store := newFakeAlertStore()
	ss := instantSearch("s1")
	// [0,24) mutes every hour, so the pass is held regardless of wall clock.
	qs, qe := 0, 24
	ss.QuietStart, ss.QuietEnd = &qs, &qe
	cursorBefore := ss.CursorAt
	store.due = []SavedSearch{ss}
	store.jobs = []JobSummary{jobSeen("j1", 30)}
	h := &Handler{repo: store}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("dispatch: %v", err)
	}
	if len(store.hits) != 0 {
		t.Errorf("quiet hours did not hold: hits = %d, want 0", len(store.hits))
	}
	if store.notifs != 0 {
		t.Errorf("quiet hours notified: %d, want 0", store.notifs)
	}
	if !store.due[0].CursorAt.Equal(cursorBefore) {
		t.Errorf("quiet hours advanced the cursor: %v -> %v", cursorBefore, store.due[0].CursorAt)
	}
}

// The ghost-risk filter from the saved filter is carried into the ListJobs query,
// so alerting reuses the board's stale-posting guard rather than reintroducing it.
func TestDispatchGhostGuardWired(t *testing.T) {
	store := newFakeAlertStore()
	ss := instantSearch("s1")
	ss.Filter = []byte(`{"ghostRisk":"fresh"}`)
	store.due = []SavedSearch{ss}
	store.jobs = []JobSummary{jobSeen("j1", 30)}
	h := &Handler{repo: store}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("dispatch: %v", err)
	}
	if store.lastFilter.GhostRisk != "fresh" {
		t.Errorf("ghost guard not wired into ListJobs: %q", store.lastFilter.GhostRisk)
	}
}

// A stored display sort must not shape the alert scan: the scan is capped at
// alertsScanCap and the watermark is first_seen_at, so under sort=company a
// brand-new job at a late-alphabet company past the cap could never alert.
// The dispatcher forces the scan to first_seen while the stored filter keeps
// its display sort for the preview endpoint.
func TestDispatchScanSortsByFirstSeen(t *testing.T) {
	store := newFakeAlertStore()
	ss := instantSearch("s1")
	ss.Filter = []byte(`{"sort":"company"}`)
	store.due = []SavedSearch{ss}
	store.jobs = []JobSummary{jobSeen("j-zz", 5)}
	h := &Handler{repo: store}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("dispatch: %v", err)
	}
	if store.lastFilter.Sort != "first_seen" {
		t.Errorf("scan sort = %q, want first_seen", store.lastFilter.Sort)
	}
	if _, ok := store.hits["s1|j-zz"]; !ok {
		t.Errorf("new job not alerted under stored company sort: hits=%v", store.hits)
	}
}

// Alerted jobs past the email row cap already have hit rows (they never
// re-alert), so the digest folds them into Withheld alongside the daily-cap
// holds — the email totals must reconcile with the in-app notification.
func TestDigestWithheldIncludesTruncated(t *testing.T) {
	ss := instantSearch("s1")
	jobs := make([]JobSummary, alertsMaxDigestJobs+7)
	for i := range jobs {
		jobs[i] = jobSeen(fmt.Sprintf("j%02d", i), i+1)
	}
	data := buildSavedSearchDigest("https://app.test", ss, jobs, 3)
	if len(data.Jobs) != alertsMaxDigestJobs {
		t.Fatalf("digest rows = %d, want %d", len(data.Jobs), alertsMaxDigestJobs)
	}
	if data.Withheld != 10 {
		t.Errorf("withheld = %d, want 10 (3 daily-cap + 7 truncated)", data.Withheld)
	}
}

// A digest under the row cap adds nothing to the daily-cap withheld count.
func TestDigestWithheldUnchangedUnderCap(t *testing.T) {
	ss := instantSearch("s1")
	jobs := []JobSummary{jobSeen("j1", 10), jobSeen("j2", 5)}
	data := buildSavedSearchDigest("https://app.test", ss, jobs, 2)
	if len(data.Jobs) != 2 {
		t.Fatalf("digest rows = %d, want 2", len(data.Jobs))
	}
	if data.Withheld != 2 {
		t.Errorf("withheld = %d, want 2", data.Withheld)
	}
}

// An unscored candidate (no stored score, no résumé mapping to score it) is
// dropped by the floor — never alerted as if it scored zero.
func TestScoreAndFloorDropsUnscored(t *testing.T) {
	h := &Handler{} // no resumes source -> cannot score inline
	score90 := 90
	ss := SavedSearch{ResumeID: "r1", MatchFloor: 60}
	cands := []JobSummary{
		{ID: "scored", MatchScore: &score90},
		{ID: "unscored", MatchScore: nil},
	}
	out, err := h.scoreAndFloor(context.Background(), ss, cands)
	if err != nil {
		t.Fatalf("scoreAndFloor: %v", err)
	}
	if len(out) != 1 || out[0].ID != "scored" {
		t.Errorf("unscored job leaked past the floor: %+v", out)
	}
}

func TestDispatchCursorAdvancesWhenAllHitsAlreadyRecorded(t *testing.T) {
	store := newFakeAlertStore()
	ss := instantSearch("s1")
	initialCursor := ss.CursorAt
	store.due = []SavedSearch{ss}
	newest := jobSeen("j-seen", 5)
	store.hits["s1|j-seen"] = nil // simulate pre-existing hit row
	store.jobs = []JobSummary{newest}
	h := &Handler{repo: store}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("dispatch: %v", err)
	}
	if !store.due[0].CursorAt.Equal(newest.FirstSeenAt) || !store.due[0].CursorAt.After(initialCursor) {
		t.Fatalf("cursor stalled on deduped hit: got=%v want=%v", store.due[0].CursorAt, newest.FirstSeenAt)
	}
}

// A job whose ingest transaction committed after the cursor passed its
// first_seen_at still alerts, and the cursor never moves backwards.
func TestDispatchAlertsLateCommittedJobBehindCursor(t *testing.T) {
	store := newFakeAlertStore()
	ss := instantSearch("s1")
	ss.CursorAt = time.Now().Add(-time.Minute).UTC()
	store.due = []SavedSearch{ss}
	store.hits["s1|j-old"] = nil
	store.jobs = []JobSummary{jobSeen("j-old", 4), jobSeen("j-late", 3), jobSeen("j-ancient", 60)}
	h := &Handler{repo: store}

	if err := h.DispatchSavedSearchAlerts(context.Background()); err != nil {
		t.Fatalf("dispatch: %v", err)
	}
	if _, ok := store.hits["s1|j-late"]; !ok {
		t.Fatal("late-committed job behind the cursor was never alerted")
	}
	if _, ok := store.hits["s1|j-ancient"]; ok {
		t.Fatal("job outside the late-commit window was re-scanned")
	}
	if store.notifs != 1 {
		t.Fatalf("notifications = %d, want 1", store.notifs)
	}
	if !store.due[0].CursorAt.Equal(ss.CursorAt) {
		t.Fatalf("cursor moved backwards: got=%v want=%v", store.due[0].CursorAt, ss.CursorAt)
	}
}

func TestParseSavedSearchBodyClampsZeroDailyCapToOne(t *testing.T) {
	zero := 0
	in, code, msg := (&Handler{}).buildSavedSearchInput(
		context.Background(),
		&profile.Profile{ID: "p1"},
		savedSearchBody{DailyCap: &zero},
		SavedSearchInput{DailyCap: 20},
	)
	if code != 0 {
		t.Fatalf("parse failed (%d): %s", code, msg)
	}
	if in.DailyCap != 1 {
		t.Fatalf("dailyCap = %d, want 1", in.DailyCap)
	}
}
