package jobs

import (
	"sync"
	"time"
)

// Where an application change came from, as application.changed reports it.
const (
	ApplicationChangeSourceExtension = "extension"
	ApplicationChangeSourceWeb       = "web"
	ApplicationChangeSourceAIApply   = "ai-apply"
	ApplicationChangeSourceMail      = "mail"
	ApplicationChangeSourceInterview = "interview"
)

const (
	maxApplicationStreamsPerProfile = 8
	applicationEventBuffer          = 32
	applicationEventReplay          = 32
	applicationEventReplayTTL       = 2 * time.Minute
	applicationEventSweepEvery      = time.Minute
)

// ApplicationChange is the data of one application.changed event.
type ApplicationChange struct {
	ApplicationID string    `json:"applicationId"`
	Status        string    `json:"status"`
	UpdatedAt     time.Time `json:"updatedAt"`
	Source        string    `json:"source"`
}

// ApplicationEvent is a change numbered within its profile, so a stream that
// reconnects with Last-Event-ID gets what it missed.
type ApplicationEvent struct {
	Seq    uint64
	Change ApplicationChange
	// Resync replaces a partial replay when the requested cursor is too old.
	Resync bool
}

// ApplicationEventBus fans application changes out to a profile's open event
// streams. NewApplicationEventBus is in-process and serves one API instance;
// running several instances needs an implementation of this interface over a
// shared channel (Postgres LISTEN/NOTIFY, Redis) instead.
type ApplicationEventBus interface {
	Publish(profileID string, change ApplicationChange)
	// Subscribe opens a stream for profileID. replay holds the remembered
	// changes after lastSeq. ok is false when the profile has too many streams
	// open. The events channel closes when the stream fell too far behind; the
	// client reconnects and replays.
	Subscribe(profileID string, lastSeq uint64) (events <-chan ApplicationEvent, replay []ApplicationEvent, cancel func(), ok bool)
}

type inProcessApplicationEvents struct {
	mu          sync.Mutex
	now         func() time.Time
	profiles    map[string]*profileApplicationEvents
	swept       time.Time
	cursorFloor uint64
}

type profileApplicationEvents struct {
	seq     uint64
	recent  []rememberedApplicationEvent
	subs    map[chan ApplicationEvent]struct{}
	touched time.Time
}

type rememberedApplicationEvent struct {
	event ApplicationEvent
	at    time.Time
}

// NewApplicationEventBus returns the in-process bus.
func NewApplicationEventBus() ApplicationEventBus {
	return newInProcessApplicationEvents(time.Now)
}

func newInProcessApplicationEvents(now func() time.Time) *inProcessApplicationEvents {
	return &inProcessApplicationEvents{now: now, profiles: map[string]*profileApplicationEvents{}}
}

func (b *inProcessApplicationEvents) Publish(profileID string, change ApplicationChange) {
	if profileID == "" || (change.ApplicationID == "" && change.Source != ApplicationChangeSourceInterview) {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.now()
	b.sweep(now)
	state := b.state(profileID, now)
	state.seq++
	event := ApplicationEvent{Seq: state.seq, Change: change, Resync: change.ApplicationID == ""}
	state.recent = append(state.recent, rememberedApplicationEvent{event: event, at: now})
	if len(state.recent) > applicationEventReplay {
		state.recent = append(state.recent[:0], state.recent[len(state.recent)-applicationEventReplay:]...)
	}
	for ch := range state.subs {
		select {
		case ch <- event:
		default:
			delete(state.subs, ch)
			close(ch)
		}
	}
}

func (b *inProcessApplicationEvents) Subscribe(profileID string, lastSeq uint64) (<-chan ApplicationEvent, []ApplicationEvent, func(), bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	now := b.now()
	b.sweep(now)
	state := b.state(profileID, now)
	if len(state.subs) >= maxApplicationStreamsPerProfile {
		return nil, nil, nil, false
	}
	var replay []ApplicationEvent
	if lastSeq < state.seq {
		for _, remembered := range state.recent {
			if remembered.event.Seq > lastSeq && now.Sub(remembered.at) <= applicationEventReplayTTL {
				replay = append(replay, remembered.event)
			}
		}
	}
	// A replay can be incomplete even within the TTL after a bulk import.
	// A future cursor can also outlive a server restart. Either case needs
	// a fresh read, and a cursor from which the next reconnect can resume.
	if lastSeq != state.seq && (len(replay) == 0 || replay[0].Seq != lastSeq+1) {
		replay = []ApplicationEvent{{Seq: state.seq, Resync: true}}
	}
	ch := make(chan ApplicationEvent, applicationEventBuffer)
	state.subs[ch] = struct{}{}
	cancel := func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		if _, open := state.subs[ch]; open {
			delete(state.subs, ch)
			close(ch)
		}
		state.touched = b.now()
	}
	return ch, replay, cancel, true
}

func (b *inProcessApplicationEvents) state(profileID string, now time.Time) *profileApplicationEvents {
	state, ok := b.profiles[profileID]
	if !ok {
		state = &profileApplicationEvents{seq: b.cursorFloor, subs: map[chan ApplicationEvent]struct{}{}}
		b.profiles[profileID] = state
	}
	state.touched = now
	return state
}

// sweep forgets profiles with no open stream whose last change is older than
// the replay window.
func (b *inProcessApplicationEvents) sweep(now time.Time) {
	if now.Sub(b.swept) < applicationEventSweepEvery {
		return
	}
	b.swept = now
	for id, state := range b.profiles {
		if len(state.subs) == 0 && now.Sub(state.touched) > applicationEventReplayTTL {
			// Leave a gap so an old cursor cannot collide with a recreated stream.
			b.cursorFloor = max(b.cursorFloor, state.seq+1)
			delete(b.profiles, id)
		}
	}
}
