package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
	"time"
)

type salaryTestClock struct {
	mu  sync.Mutex
	now time.Time
}

func (c *salaryTestClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *salaryTestClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

type storedSalarySnapshot struct {
	snapshot salaryInsightsSnapshot
}

// salarySnapshotFake computes and stores snapshots in memory. Median counts
// computes, so a test can tell which compute it is looking at.
type salarySnapshotFake struct {
	Store
	clock *salaryTestClock

	mu          sync.Mutex
	calls       int
	inflight    int
	maxInflight int
	err         error
	total       int
	index       []SalaryTitleInsight
	block       chan struct{}
	loadBlock   chan struct{}
	loadCalls   int
	stored      map[string]storedSalarySnapshot
	touched     []string
	due         []SalaryInsightsFilter
	pruned      int
}

func newSalarySnapshotFake(clock *salaryTestClock) *salarySnapshotFake {
	return &salarySnapshotFake{clock: clock, total: 20, stored: map[string]storedSalarySnapshot{}}
}

func (f *salarySnapshotFake) SalaryInsightsSnapshot(
	ctx context.Context,
	filter SalaryInsightsFilter,
) (salaryInsightsSnapshot, error) {
	f.mu.Lock()
	f.calls++
	call := f.calls
	f.inflight++
	f.maxInflight = max(f.maxInflight, f.inflight)
	block, err, total, index := f.block, f.err, f.total, f.index
	f.mu.Unlock()
	defer func() {
		f.mu.Lock()
		f.inflight--
		f.mu.Unlock()
	}()
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return salaryInsightsSnapshot{}, ctx.Err()
		}
	}
	if err != nil {
		return salaryInsightsSnapshot{}, err
	}
	median := call
	return salaryInsightsSnapshot{
		Insights: SalaryInsights{
			GeneratedAt: f.clock.Now(),
			Country:     filter.Country,
			Currency:    filter.Currency,
			WindowDays:  filter.WindowDays,
			Role:        filter.Role,
			Total:       total,
			Median:      &median,
			Titles:      defaultSalaryTitles(index),
		},
		TitleIndex: index,
	}, nil
}

func (f *salarySnapshotFake) LoadSalarySnapshot(
	ctx context.Context,
	key string,
) (salaryInsightsSnapshot, time.Duration, bool, error) {
	f.mu.Lock()
	f.loadCalls++
	block := f.loadBlock
	f.mu.Unlock()
	if block != nil {
		select {
		case <-block:
		case <-ctx.Done():
			return salaryInsightsSnapshot{}, 0, false, ctx.Err()
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	stored, ok := f.stored[key]
	// Like the database: age by the clock, from when it was generated.
	return stored.snapshot, f.clock.Now().Sub(stored.snapshot.Insights.GeneratedAt), ok, nil
}

func (f *salarySnapshotFake) SaveSalarySnapshot(
	_ context.Context,
	key string,
	_ SalaryInsightsFilter,
	snapshot salaryInsightsSnapshot,
	_ time.Duration,
) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.stored[key] = storedSalarySnapshot{snapshot: snapshot}
	return nil
}

func (f *salarySnapshotFake) TouchSalarySnapshot(_ context.Context, key string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.touched = append(f.touched, key)
	return nil
}

func (f *salarySnapshotFake) ClaimDueSalarySnapshots(
	context.Context, time.Duration, time.Duration, int,
) ([]SalaryInsightsFilter, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	due := f.due
	f.due = nil
	return due, nil
}

func (f *salarySnapshotFake) PruneSalarySnapshots(context.Context, time.Duration) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.pruned++
	return 0, nil
}

func (f *salarySnapshotFake) snapshotCalls() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.calls
}

func newSalarySnapshotHandler(t *testing.T) (*Handler, *salarySnapshotFake, *salaryTestClock) {
	t.Helper()
	clock := &salaryTestClock{now: time.Date(2026, 11, 18, 12, 0, 0, 0, time.UTC)}
	fake := newSalarySnapshotFake(clock)
	handler := newTestHandler(fake, nil, nil, nil, nil, nil)
	handler.salaryCache.now = clock.Now
	return handler, fake, clock
}

func waitForSalary(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func salaryMedian(snapshot salaryInsightsSnapshot) int {
	if snapshot.Insights.Median == nil {
		return 0
	}
	return *snapshot.Insights.Median
}

var usdMarket = SalaryInsightsFilter{Currency: "USD", WindowDays: 180}

func TestSalaryTitleSearchKeyNormalizesLikeTitleKeys(t *testing.T) {
	for query, want := range map[string]string{
		"  Front-End  Engineer ": "front end engineer",
		"Engineer, Backend":      "engineer backend",
		"C++ / Go":               "c++ / go",
		"Sr. Data (Platform)":    "sr. data platform",
		"Ingénieur  Logiciel":    "ingénieur logiciel",
		" -- ":                   "",
	} {
		if got := salaryTitleSearchKey(query); got != want {
			t.Errorf("salaryTitleSearchKey(%q) = %q, want %q", query, got, want)
		}
	}
}

func salaryTitleRow(key string, samples, companies int) SalaryTitleInsight {
	return SalaryTitleInsight{Key: key, Label: key, SampleSize: samples, CompanyCount: companies}
}

func TestSearchSalaryTitlesKeepsIndexOrderAndCountsEveryMatch(t *testing.T) {
	index := []SalaryTitleInsight{
		salaryTitleRow("front end engineer", 40, 12),
		salaryTitleRow("data analyst", 30, 9),
	}
	for i := range 60 {
		index = append(index, salaryTitleRow(fmt.Sprintf("platform engineer %02d", i), 20-i/4, 3))
	}
	index = append(index, salaryTitleRow("staff front end engineer", 1, 1))

	rows, matches := searchSalaryTitles(index, "Engineer")
	if matches != 62 || len(rows) != salaryTitleListLimit {
		t.Fatalf("engineer search = %d rows of %d matches, want %d of 62", len(rows), matches, salaryTitleListLimit)
	}
	if rows[0].Key != "front end engineer" || rows[1].Key != "platform engineer 00" {
		t.Fatalf("search must keep index order, got %q, %q", rows[0].Key, rows[1].Key)
	}

	rows, matches = searchSalaryTitles(index, "front-end")
	if matches != 2 || len(rows) != 2 || rows[1].Key != "staff front end engineer" {
		t.Fatalf("front-end search = %+v (%d), want both front end titles incl. the thin one", rows, matches)
	}
	if rows, matches = searchSalaryTitles(index, " -- "); matches != 0 || len(rows) != 0 {
		t.Fatalf("punctuation-only search = %+v (%d), want nothing", rows, matches)
	}
	if rows, matches = searchSalaryTitles(index, "plumber"); matches != 0 || rows == nil {
		t.Fatalf("no-match search = %#v (%d), want an empty list", rows, matches)
	}
}

func TestDefaultSalaryTitlesKeepsPublishableRowsInIndexOrder(t *testing.T) {
	index := []SalaryTitleInsight{
		salaryTitleRow("thin", 4, 4),
		salaryTitleRow("one company", 9, 1),
		salaryTitleRow("backend engineer", 8, 3),
	}
	for i := range 60 {
		index = append(index, salaryTitleRow(fmt.Sprintf("title %02d", i), 5, 2))
	}
	rows := defaultSalaryTitles(index)
	if len(rows) != salaryTitleListLimit || rows[0].Key != "backend engineer" || rows[1].Key != "title 00" {
		t.Fatalf("default titles = %d rows starting %q, %q", len(rows), rows[0].Key, rows[1].Key)
	}
}

func TestSalarySnapshotServesStaleWhileOneRecomputeRuns(t *testing.T) {
	handler, fake, clock := newSalarySnapshotHandler(t)
	ctx := context.Background()

	first, stale, err := handler.salarySnapshot(ctx, usdMarket, time.Second, true)
	if err != nil || stale || salaryMedian(first) != 1 || fake.snapshotCalls() != 1 {
		t.Fatalf("cold read = median %d stale %v err %v calls %d", salaryMedian(first), stale, err, fake.snapshotCalls())
	}
	if _, ok := fake.stored[salaryInsightsCacheKey(salaryMarketFilter(usdMarket))]; !ok {
		t.Fatal("a computed market must be persisted")
	}
	if again, stale, _ := handler.salarySnapshot(ctx, usdMarket, time.Second, true); stale || fake.snapshotCalls() != 1 ||
		salaryMedian(again) != 1 {
		t.Fatalf("fresh read recomputed: calls %d stale %v", fake.snapshotCalls(), stale)
	}

	release := make(chan struct{})
	fake.mu.Lock()
	fake.block = release
	fake.mu.Unlock()
	clock.Advance(salarySnapshotFreshFor + time.Minute)
	for range 3 {
		started := time.Now()
		old, stale, err := handler.salarySnapshot(ctx, usdMarket, time.Second, true)
		if err != nil || !stale || salaryMedian(old) != 1 {
			t.Fatalf("stale read = median %d stale %v err %v", salaryMedian(old), stale, err)
		}
		if waited := time.Since(started); waited > 200*time.Millisecond {
			t.Fatalf("a stale read waited %v for the recompute", waited)
		}
	}
	waitForSalary(t, "the recompute to start", func() bool { return fake.snapshotCalls() == 2 })
	close(release)
	waitForSalary(t, "the refreshed snapshot", func() bool {
		snapshot, stale, err := handler.salarySnapshot(ctx, usdMarket, time.Second, true)
		return err == nil && !stale && salaryMedian(snapshot) == 2
	})
	if calls := fake.snapshotCalls(); calls != 2 {
		t.Fatalf("stale reads started %d recomputes, want 1", calls-1)
	}
}

func TestSalarySnapshotColdComputeAnswersPreparingThenServes(t *testing.T) {
	handler, fake, _ := newSalarySnapshotHandler(t)
	release := make(chan struct{})
	fake.block = release
	previous := salaryInsightsWaitBudget
	salaryInsightsWaitBudget = 20 * time.Millisecond
	t.Cleanup(func() { salaryInsightsWaitBudget = previous })
	mux := http.NewServeMux()
	handler.Register(mux)

	response := httptest.NewRecorder()
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/jobs/salary-insights", nil))
	if response.Code != http.StatusServiceUnavailable || response.Header().Get("Retry-After") != "5" {
		t.Fatalf("cold response = %d (Retry-After %q): %s",
			response.Code, response.Header().Get("Retry-After"), response.Body.String())
	}
	var body map[string]string
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || body["error"] == "" {
		t.Fatalf("cold body = %s", response.Body.String())
	}

	close(release)
	waitForSalary(t, "the first compute to land", func() bool {
		retry := httptest.NewRecorder()
		mux.ServeHTTP(retry, httptest.NewRequest(http.MethodGet, "/api/jobs/salary-insights", nil))
		return retry.Code == http.StatusOK
	})
	if calls := fake.snapshotCalls(); calls != 1 {
		t.Fatalf("retries started %d computes, want the one already running", calls)
	}
}

func TestSalarySnapshotServesStoredFiguresWhenRecomputeFails(t *testing.T) {
	handler, fake, clock := newSalarySnapshotHandler(t)
	median := 123000
	key := salaryInsightsCacheKey(salaryMarketFilter(usdMarket))
	fake.stored[key] = storedSalarySnapshot{
		snapshot: salaryInsightsSnapshot{Insights: SalaryInsights{
			GeneratedAt: clock.Now().Add(-48 * time.Hour), Currency: "USD", WindowDays: 180, Total: 9, Median: &median,
		}},
	}
	fake.err = errors.New("database is overloaded")
	mux := http.NewServeMux()
	handler.Register(mux)

	response := httptest.NewRecorder()
	mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/jobs/salary-insights", nil))
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d, want the stored figures: %s", response.Code, response.Body.String())
	}
	var body SalaryInsights
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if !body.Stale || body.Median == nil || *body.Median != median || !body.GeneratedAt.Equal(clock.Now().Add(-48*time.Hour)) {
		t.Fatalf("fallback = stale %v median %v generated %v", body.Stale, body.Median, body.GeneratedAt)
	}
	if got := response.Header().Get("Cache-Control"); got != salaryInsightsStaleCacheControl {
		t.Fatalf("stale Cache-Control = %q", got)
	}
	if fake.snapshotCalls() != 1 {
		t.Fatalf("an over-age snapshot must try one recompute first, calls = %d", fake.snapshotCalls())
	}
}

func TestSalarySnapshotUsesFreshStoredCopyAndRecordsTheVisit(t *testing.T) {
	handler, fake, clock := newSalarySnapshotHandler(t)
	median := 99000
	key := salaryInsightsCacheKey(salaryMarketFilter(usdMarket))
	fake.stored[key] = storedSalarySnapshot{
		snapshot: salaryInsightsSnapshot{Insights: SalaryInsights{
			GeneratedAt: clock.Now().Add(-time.Minute), Currency: "USD", WindowDays: 180, Total: 9, Median: &median,
		}},
	}
	snapshot, stale, err := handler.salarySnapshot(context.Background(), usdMarket, time.Second, true)
	if err != nil || stale || salaryMedian(snapshot) != median || fake.snapshotCalls() != 0 {
		t.Fatalf("stored read = median %d stale %v err %v calls %d", salaryMedian(snapshot), stale, err, fake.snapshotCalls())
	}
	waitForSalary(t, "the visit to be recorded", func() bool {
		fake.mu.Lock()
		defer fake.mu.Unlock()
		return slices.Equal(fake.touched, []string{key})
	})
	if _, _, err := handler.salarySnapshot(context.Background(), usdMarket, time.Second, true); err != nil {
		t.Fatal(err)
	}
	time.Sleep(20 * time.Millisecond)
	fake.mu.Lock()
	touches := len(fake.touched)
	fake.mu.Unlock()
	if touches != 1 {
		t.Fatalf("visits within %v wrote requested_at %d times, want 1", salarySnapshotTouchEvery, touches)
	}
}

func TestSalarySnapshotSharesColdReadsAndLetsCallersCancel(t *testing.T) {
	handler, fake, clock := newSalarySnapshotHandler(t)
	median := 99000
	fake.stored[salaryInsightsCacheKey(salaryMarketFilter(usdMarket))] = storedSalarySnapshot{
		snapshot: salaryInsightsSnapshot{Insights: SalaryInsights{GeneratedAt: clock.Now(), Median: &median}},
	}
	fake.loadBlock = make(chan struct{})
	countLoads := func() int {
		fake.mu.Lock()
		defer fake.mu.Unlock()
		return fake.loadCalls
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	abandoned := make(chan error, 1)
	go func() {
		_, _, err := handler.salarySnapshot(ctx, usdMarket, time.Second, false)
		abandoned <- err
	}()
	waitForSalary(t, "the first durable read", func() bool { return countLoads() == 1 })

	var waiters sync.WaitGroup
	for range 8 {
		waiters.Go(func() {
			snapshot, stale, err := handler.salarySnapshot(context.Background(), usdMarket, time.Second, false)
			if err != nil || stale || salaryMedian(snapshot) != median {
				t.Errorf("shared read = median %d, stale %v, err %v", salaryMedian(snapshot), stale, err)
			}
		})
	}
	defer waiters.Wait()
	defer close(fake.loadBlock)
	cancel()
	select {
	case err := <-abandoned:
		if err != context.Canceled {
			t.Errorf("abandoned read returned %v", err)
		}
	case <-time.After(time.Second):
		t.Error("caller could not leave the shared read")
	}
	time.Sleep(20 * time.Millisecond)
	if calls := countLoads(); calls != 1 {
		t.Errorf("storage received %d concurrent reads, want one", calls)
	}
}

func TestSalarySnapshotBoundsConcurrentComputes(t *testing.T) {
	handler, fake, _ := newSalarySnapshotHandler(t)
	release := make(chan struct{})
	fake.block = release
	for _, country := range []string{"Canada", "Germany", "India", "Brazil"} {
		filter := usdMarket
		filter.Country = country
		if _, _, err := handler.salarySnapshot(context.Background(), filter, time.Millisecond, true); !errors.Is(err, errSalaryInsightsPreparing) {
			t.Fatalf("%s cold read err = %v, want preparing", country, err)
		}
	}
	waitForSalary(t, "two computes to start", func() bool { return fake.snapshotCalls() == salarySnapshotComputeSlots })
	time.Sleep(30 * time.Millisecond)
	if calls := fake.snapshotCalls(); calls != salarySnapshotComputeSlots {
		t.Fatalf("%d computes ran at once, want at most %d", calls, salarySnapshotComputeSlots)
	}
	close(release)
	waitForSalary(t, "every market to compute", func() bool { return fake.snapshotCalls() == 4 })
	fake.mu.Lock()
	defer fake.mu.Unlock()
	if fake.maxInflight > salarySnapshotComputeSlots {
		t.Fatalf("max concurrent computes = %d", fake.maxInflight)
	}
}

func TestSalarySnapshotDoesNotPersistEmptyMarkets(t *testing.T) {
	handler, fake, _ := newSalarySnapshotHandler(t)
	fake.total = 0
	filter := usdMarket
	filter.Country = "Atlantis"
	if _, _, err := handler.salarySnapshot(context.Background(), filter, time.Second, true); err != nil {
		t.Fatal(err)
	}
	if len(fake.stored) != 0 {
		t.Fatalf("an empty market was persisted: %v", fake.stored)
	}
}

func TestRefreshSalarySnapshotsWarmsDefaultAndClaimedMarkets(t *testing.T) {
	handler, fake, _ := newSalarySnapshotHandler(t)
	fake.due = []SalaryInsightsFilter{{Country: "Canada", Currency: "cad", WindowDays: 365, Role: "backend"}}
	if done := handler.refreshSalarySnapshots(context.Background()); done != 2 {
		t.Fatalf("refresh pass = %d markets, want default + claimed", done)
	}
	for _, filter := range []SalaryInsightsFilter{
		defaultSalaryMarket(),
		{Country: "Canada", Currency: "CAD", WindowDays: 365, Role: "backend"},
	} {
		if _, ok := fake.stored[salaryInsightsCacheKey(filter)]; !ok {
			t.Errorf("market %+v was not refreshed; stored %v", filter, fake.stored)
		}
	}
	if fake.pruned != 1 {
		t.Fatalf("prune ran %d times, want once per pass", fake.pruned)
	}
	if len(fake.touched) != 0 {
		t.Fatalf("the refresher must not count as a visitor: %v", fake.touched)
	}
}

func TestSalaryInsightsHandlerSearchesTheWholeTitleIndex(t *testing.T) {
	handler, fake, _ := newSalarySnapshotHandler(t)
	fake.index = []SalaryTitleInsight{salaryTitleRow("software engineer", 80, 20)}
	for i := range 60 {
		fake.index = append(fake.index, salaryTitleRow(fmt.Sprintf("title %02d", i), 10, 3))
	}
	fake.index = append(fake.index, salaryTitleRow("front end developer", 2, 1))
	mux := http.NewServeMux()
	handler.Register(mux)

	get := func(path string) SalaryInsights {
		t.Helper()
		response := httptest.NewRecorder()
		mux.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		if response.Code != http.StatusOK {
			t.Fatalf("%s = %d: %s", path, response.Code, response.Body.String())
		}
		var body SalaryInsights
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body
	}
	unsearched := get("/api/jobs/salary-insights")
	if len(unsearched.Titles) != salaryTitleListLimit || unsearched.TitleQuery != "" || unsearched.TitleMatches != 0 {
		t.Fatalf("default titles = %d (query %q, matches %d)", len(unsearched.Titles), unsearched.TitleQuery, unsearched.TitleMatches)
	}
	searched := get("/api/jobs/salary-insights?titleQuery=Front-End")
	if len(searched.Titles) != 1 || searched.Titles[0].Key != "front end developer" ||
		searched.TitleMatches != 1 || searched.TitleQuery != "Front-End" {
		t.Fatalf("searched = %+v (matches %d, query %q)", searched.Titles, searched.TitleMatches, searched.TitleQuery)
	}
	if searched.Total != unsearched.Total || salaryMedianValue(searched.Median) != salaryMedianValue(unsearched.Median) {
		t.Fatal("a title search must not change the market figures")
	}
	none := get("/api/jobs/salary-insights?titleQuery=plumber")
	if len(none.Titles) != 0 || none.TitleMatches != 0 {
		t.Fatalf("no-match search = %+v", none.Titles)
	}
	if fake.snapshotCalls() != 1 {
		t.Fatalf("searches recomputed the market: %d computes", fake.snapshotCalls())
	}
}

func salaryMedianValue(value *int) int {
	if value == nil {
		return 0
	}
	return *value
}
