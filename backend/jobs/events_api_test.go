package jobs

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

type recordingEventBus struct {
	mu        sync.Mutex
	published []ApplicationChange
	profiles  []string
}

func (b *recordingEventBus) Publish(profileID string, change ApplicationChange) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.profiles = append(b.profiles, profileID)
	b.published = append(b.published, change)
}

func (b *recordingEventBus) Subscribe(string, uint64) (<-chan ApplicationEvent, []ApplicationEvent, func(), bool) {
	return nil, nil, func() {}, false
}

func (b *recordingEventBus) changes() []ApplicationChange {
	b.mu.Lock()
	defer b.mu.Unlock()
	return append([]ApplicationChange(nil), b.published...)
}

func TestEventBusDeliversToTheProfilesStreamsOnly(t *testing.T) {
	t.Parallel()
	bus := newInProcessApplicationEvents(time.Now)
	mine, _, cancelMine, ok := bus.Subscribe("p1", 0)
	if !ok {
		t.Fatal("subscribe refused")
	}
	defer cancelMine()
	theirs, _, cancelTheirs, _ := bus.Subscribe("p2", 0)
	defer cancelTheirs()
	bus.Publish("p1", ApplicationChange{ApplicationID: "a1", Status: "applied", Source: ApplicationChangeSourceWeb})
	select {
	case event := <-mine:
		if event.Seq != 1 || event.Change.ApplicationID != "a1" || event.Change.Source != "web" {
			t.Fatalf("event = %+v", event)
		}
	case <-time.After(time.Second):
		t.Fatal("no event")
	}
	select {
	case event := <-theirs:
		t.Fatalf("other profile got %+v", event)
	default:
	}
}

func TestEventBusReplaysAfterLastEventID(t *testing.T) {
	t.Parallel()
	bus := newInProcessApplicationEvents(time.Now)
	for _, id := range []string{"a1", "a2", "a3"} {
		bus.Publish("p1", ApplicationChange{ApplicationID: id})
	}
	_, replay, cancel, _ := bus.Subscribe("p1", 1)
	defer cancel()
	if len(replay) != 2 || replay[0].Change.ApplicationID != "a2" || replay[1].Seq != 3 {
		t.Fatalf("replay = %+v", replay)
	}
	_, replay, cancel2, _ := bus.Subscribe("p1", 99)
	defer cancel2()
	if len(replay) != 1 || !replay[0].Resync || replay[0].Seq != 3 || replay[0].Change.ApplicationID != "" {
		t.Fatalf("future Last-Event-ID must reset without replaying rows: %+v", replay)
	}
}

func TestApplicationEventsResyncOnReplayGap(t *testing.T) {
	now := time.Now()
	bus := newInProcessApplicationEvents(func() time.Time { return now })
	for range applicationEventReplay + 2 {
		bus.Publish("owner", ApplicationChange{ApplicationID: "row"})
	}
	_, _, keepOpen, _ := bus.Subscribe("owner", 0)
	defer keepOpen()
	for _, last := range []uint64{1, applicationEventReplay} {
		_, replay, cancel, _ := bus.Subscribe("owner", last)
		cancel()
		if len(replay) != 1 || !replay[0].Resync || replay[0].Seq != applicationEventReplay+2 {
			t.Fatalf("incomplete replay after %d: %+v", last, replay)
		}
		rec := httptest.NewRecorder()
		writeApplicationEvent(rec, replay[0])
		if !strings.Contains(rec.Body.String(), "event: application.resync\ndata: {}\n\n") {
			t.Fatalf("bad resync frame: %s", rec.Body.String())
		}
		now = now.Add(applicationEventReplayTTL + time.Second)
	}
}

func TestEventBusCapsStreamsPerProfile(t *testing.T) {
	t.Parallel()
	bus := newInProcessApplicationEvents(time.Now)
	var cancels []func()
	for range maxApplicationStreamsPerProfile {
		_, _, cancel, ok := bus.Subscribe("p1", 0)
		if !ok {
			t.Fatal("refused under the cap")
		}
		cancels = append(cancels, cancel)
	}
	if _, _, _, ok := bus.Subscribe("p1", 0); ok {
		t.Fatal("subscribed past the cap")
	}
	cancels[0]()
	cancels[0]()
	if _, _, cancel, ok := bus.Subscribe("p1", 0); !ok {
		t.Fatal("cancel did not free a slot")
	} else {
		cancel()
	}
	for _, cancel := range cancels[1:] {
		cancel()
	}
}

func TestEventBusDropsAStreamThatFallsBehind(t *testing.T) {
	t.Parallel()
	bus := newInProcessApplicationEvents(time.Now)
	events, _, cancel, _ := bus.Subscribe("p1", 0)
	defer cancel()
	for range applicationEventBuffer + 1 {
		bus.Publish("p1", ApplicationChange{ApplicationID: "a1"})
	}
	n := 0
	for range events {
		n++
	}
	if n != applicationEventBuffer {
		t.Fatalf("read %d events before close", n)
	}
}

func TestEventBusForgetsIdleProfiles(t *testing.T) {
	t.Parallel()
	now := time.Now()
	bus := newInProcessApplicationEvents(func() time.Time { return now })
	bus.Publish("p1", ApplicationChange{ApplicationID: "a1"})
	now = now.Add(10 * time.Minute)
	bus.Publish("p2", ApplicationChange{ApplicationID: "a2"})
	bus.mu.Lock()
	_, kept := bus.profiles["p1"]
	bus.mu.Unlock()
	if kept {
		t.Fatal("idle profile kept")
	}
}

func TestEventBusResyncAfterIdleEviction(t *testing.T) {
	t.Parallel()
	now := time.Now()
	bus := newInProcessApplicationEvents(func() time.Time { return now })
	bus.Publish("member", ApplicationChange{ApplicationID: "first"})
	now = now.Add(3 * applicationEventReplayTTL)
	bus.Publish("member", ApplicationChange{ApplicationID: "second"})
	_, replay, closeStream, ok := bus.Subscribe("member", 1)
	defer closeStream()
	if !ok || len(replay) != 1 || !replay[0].Resync || replay[0].Seq <= 1 {
		t.Fatalf("old cursor matched a new stream: %+v", replay)
	}
	bus.Publish("member", ApplicationChange{ApplicationID: "third"})
	_, next, cancel, _ := bus.Subscribe("member", replay[0].Seq)
	defer cancel()
	if len(next) != 1 || next[0].Change.ApplicationID != "third" {
		t.Fatalf("replay after resync: %+v", next)
	}
}

func TestApplicationEventsStreamRequiresASession(t *testing.T) {
	t.Parallel()
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{}, func(h *Handler) { h.SetApplicationEventBus(NewApplicationEventBus()) })
	if res := serve(mux, httptest.NewRequest(http.MethodGet, "/api/jobs/events", nil)); res.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d", res.Code)
	}
}

func TestApplicationEventsStreamWithoutABus(t *testing.T) {
	t.Parallel()
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()})
	if res := serve(mux, httptest.NewRequest(http.MethodGet, "/api/jobs/events", nil)); res.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d", res.Code)
	}
}

func TestApplicationEventsStreamStartsAtCurrentCursorAndResumesFromZero(t *testing.T) {
	t.Parallel()
	bus := NewApplicationEventBus()
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()}, func(h *Handler) {
		h.SetApplicationEventBus(bus)
		h.ext.streamLifetime = time.Millisecond
	})
	read := func(query string) string {
		return serve(mux, httptest.NewRequest(http.MethodGet, "/api/jobs/events"+query, nil)).Body.String()
	}
	if first := read(""); !strings.Contains(first, "id: 0\n\n") {
		t.Fatalf("missing initial cursor: %q", first)
	}
	bus.Publish(proProfile().ID, ApplicationChange{ApplicationID: "during-reconnect", Status: "saved"})
	if resumed := read("?lastEventId=0"); !strings.Contains(resumed, "during-reconnect") {
		t.Fatalf("missed first change: %q", resumed)
	}
	if fresh := read(""); !strings.Contains(fresh, "id: 1\n\n") || strings.Contains(fresh, "during-reconnect") {
		t.Fatalf("new stream should start after current changes: %q", fresh)
	}
}

func TestApplicationEventsStreamSendsChangesAndHeartbeats(t *testing.T) {
	t.Parallel()
	bus := newInProcessApplicationEvents(time.Now)
	bus.Publish(proProfile().ID, ApplicationChange{ApplicationID: "missed", Status: "saved", Source: "web"})
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()}, func(h *Handler) {
		h.SetApplicationEventBus(bus)
		h.ext.streamHeartbeat = 20 * time.Millisecond
		h.ext.streamLifetime = 2 * time.Second
	})
	server := httptest.NewServer(mux)
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/api/jobs/events", nil)
	req.Header.Set("Last-Event-ID", "0")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK || res.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("status = %d type = %q", res.StatusCode, res.Header.Get("Content-Type"))
	}
	updated := time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC)
	go func() {
		time.Sleep(50 * time.Millisecond)
		bus.Publish(proProfile().ID, ApplicationChange{ApplicationID: "a1", Status: "applied", UpdatedAt: updated, Source: "extension"})
	}()
	scanner := bufio.NewScanner(res.Body)
	var sawRetry, sawHeartbeat bool
	var id, event, data string
	for scanner.Scan() {
		line := scanner.Text()
		switch {
		case line == "retry: 3000":
			sawRetry = true
		case line == ": heartbeat":
			sawHeartbeat = true
		case strings.HasPrefix(line, "id: "):
			id = strings.TrimPrefix(line, "id: ")
		case strings.HasPrefix(line, "event: "):
			event = strings.TrimPrefix(line, "event: ")
		case strings.HasPrefix(line, "data: "):
			data = strings.TrimPrefix(line, "data: ")
		}
		if strings.Contains(data, `"a1"`) && sawHeartbeat {
			break
		}
	}
	if !sawRetry || !sawHeartbeat || event != "application.changed" || id != "2" {
		t.Fatalf("retry=%v heartbeat=%v event=%q id=%q", sawRetry, sawHeartbeat, event, id)
	}
	var change map[string]any
	if err := json.Unmarshal([]byte(data), &change); err != nil {
		t.Fatal(err)
	}
	if change["applicationId"] != "a1" || change["status"] != "applied" || change["source"] != "extension" || change["updatedAt"] != "2026-12-15T09:00:00Z" {
		t.Fatalf("data = %v", change)
	}
}

func TestApplicationEventsStreamIsCappedPerProfile(t *testing.T) {
	t.Parallel()
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()}, func(h *Handler) { h.SetApplicationEventBus(&recordingEventBus{}) })
	res := serve(mux, httptest.NewRequest(http.MethodGet, "/api/jobs/events", nil))
	if res.Code != http.StatusTooManyRequests || res.Header().Get("Retry-After") == "" {
		t.Fatalf("status = %d", res.Code)
	}
}

type resumeRecordingBus struct {
	recordingEventBus
	resumedAfter []uint64
}

func (b *resumeRecordingBus) Subscribe(_ string, lastSeq uint64) (<-chan ApplicationEvent, []ApplicationEvent, func(), bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.resumedAfter = append(b.resumedAfter, lastSeq)
	return nil, nil, func() {}, false
}

func TestApplicationEventsStreamResumesFromTheQueryOrTheHeader(t *testing.T) {
	t.Parallel()
	bus := &resumeRecordingBus{}
	mux := connectionTestMux(newConnectionTestStore(), fakeAuth{p: proProfile()}, func(h *Handler) { h.SetApplicationEventBus(bus) })
	for _, tc := range []struct {
		target, header string
		want           int
	}{
		{target: "/api/jobs/events?lastEventId=42", want: http.StatusTooManyRequests},
		{target: "/api/jobs/events", header: "7", want: http.StatusTooManyRequests},
		{target: "/api/jobs/events?lastEventId=9", header: "8", want: http.StatusTooManyRequests},
		{target: "/api/jobs/events", want: http.StatusTooManyRequests},
		{target: "/api/jobs/events?lastEventId=-1", want: http.StatusBadRequest},
		{target: "/api/jobs/events?lastEventId=abc", want: http.StatusBadRequest},
		{target: "/api/jobs/events?lastEventId=", want: http.StatusBadRequest},
	} {
		req := httptest.NewRequest(http.MethodGet, tc.target, nil)
		if tc.header != "" {
			req.Header.Set("Last-Event-ID", tc.header)
		}
		if res := serve(mux, req); res.Code != tc.want {
			t.Fatalf("%s (header %q): status = %d, want %d", tc.target, tc.header, res.Code, tc.want)
		}
	}
	bus.mu.Lock()
	defer bus.mu.Unlock()
	if got := fmt.Sprint(bus.resumedAfter); got != "[42 7 8 0]" {
		t.Fatalf("resumed after %s", got)
	}
}

func TestApplicationWritesPublishTheirSource(t *testing.T) {
	t.Parallel()
	app := &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "saved", UpdatedAt: time.Now().UTC()}
	cases := []struct {
		name   string
		req    func() *http.Request
		source string
	}{
		{"web by-url", func() *http.Request {
			return httptest.NewRequest(http.MethodPut, "/api/jobs/applications/by-url", strings.NewReader(`{"url":"https://boards.example.com/acme/jobs/7"}`))
		}, ApplicationChangeSourceWeb},
		{"extension by-url", func() *http.Request {
			return bearerRequest(http.MethodPut, "/api/extension/v1/applications/by-url", `{"url":"https://boards.example.com/acme/jobs/7"}`)
		}, ApplicationChangeSourceExtension},
		{"web patch", func() *http.Request {
			return httptest.NewRequest(http.MethodPatch, "/api/jobs/applications/"+app.ID, strings.NewReader(`{"status":"applied"}`))
		}, ApplicationChangeSourceWeb},
		{"extension patch", func() *http.Request {
			return bearerRequest(http.MethodPatch, "/api/extension/v1/applications/"+app.ID, `{"status":"applied"}`)
		}, ApplicationChangeSourceExtension},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			store := newConnectionTestStore()
			store.application = app
			if strings.Contains(tc.name, "by-url") {
				applied := *app
				applied.Status = "applied"
				store.application = &applied
			}
			bus := &recordingEventBus{}
			res := serve(connectionTestMux(store, fakeAuth{p: proProfile()}, func(h *Handler) { h.SetApplicationEventBus(bus) }), tc.req())
			if res.Code != http.StatusOK {
				t.Fatalf("status = %d: %s", res.Code, res.Body.String())
			}
			changes := bus.changes()
			if len(changes) != 1 || changes[0].ApplicationID != app.ID || changes[0].Status != "applied" || changes[0].Source != tc.source {
				t.Fatalf("published %+v", changes)
			}
			if tc.source == ApplicationChangeSourceExtension && (len(store.attributed) != 1 || store.attributed[0] != app.ID+":"+store.conn.ID) {
				t.Fatalf("attributed %v", store.attributed)
			}
			if tc.name == "extension patch" && (len(store.tokenEvents) != 1 || store.tokenEvents[0] != app.ID+":"+store.conn.ID+":stage_change:saved>applied") {
				t.Fatalf("timeline events %v", store.tokenEvents)
			}
			if tc.source == ApplicationChangeSourceWeb && len(store.attributed)+len(store.tokenEvents) != 0 {
				t.Fatalf("web write attributed to a connection: %v %v", store.attributed, store.tokenEvents)
			}
		})
	}
}

func TestPublishApplicationChangeReadsTheCurrentStage(t *testing.T) {
	t.Parallel()
	store := newConnectionTestStore()
	store.application = &Application{ID: "33333333-3333-3333-3333-333333333333", Status: "interview"}
	bus := &recordingEventBus{}
	h := newTestHandler(store, fakeAuth{}, nil, nil, nil, nil)
	var publisher ApplicationChangePublisher = h
	publisher.PublishApplicationChange(context.Background(), proProfile().ID, store.application.ID, ApplicationChangeSourceAIApply)
	h.SetApplicationEventBus(bus)
	publisher.PublishApplicationChange(context.Background(), proProfile().ID, store.application.ID, ApplicationChangeSourceAIApply)
	changes := bus.changes()
	if len(changes) != 1 || changes[0].Status != "interview" || changes[0].Source != "ai-apply" || bus.profiles[0] != proProfile().ID {
		t.Fatalf("published %+v", changes)
	}
}
