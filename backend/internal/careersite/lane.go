package careersite

import (
	"context"
	"errors"
	"net/http"
	"strconv"
	"sync"
	"time"
)

// ErrBusy says the read never got its turn: the platform asked this server to
// slow down, or others were ahead of it. The board itself can be read later.
var ErrBusy = errors.New("no turn at the hiring platform")

const (
	minPause = 5 * time.Minute
	maxPause = time.Hour
)

// platformGaps is the time between two requests to one platform. Its employers
// share the platform's limit, and every request comes from this server's
// address. Lever's robots.txt asks for a second.
var platformGaps = map[string]time.Duration{
	"ashby":      250 * time.Millisecond,
	"greenhouse": 250 * time.Millisecond,
	"lever":      time.Second,
	"rippling":   500 * time.Millisecond,
	"workable":   time.Second,
	"workday":    time.Second,
}

// lane spaces out the requests to one platform.
type lane struct {
	gap         time.Duration
	mu          sync.Mutex
	next        time.Time
	pausedUntil time.Time
}

// wait returns when it is this request's turn. It gives up at once when the
// turn would come after ctx ends.
func (l *lane) wait(ctx context.Context) error {
	l.mu.Lock()
	now := time.Now()
	if now.Before(l.pausedUntil) {
		l.mu.Unlock()
		return ErrBusy
	}
	turn := now
	if l.next.After(now) {
		turn = l.next
	}
	if deadline, ok := ctx.Deadline(); ok && turn.After(deadline) {
		l.mu.Unlock()
		return ErrBusy
	}
	l.next = turn.Add(l.gap)
	l.mu.Unlock()

	if turn.After(now) {
		timer := time.NewTimer(turn.Sub(now))
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-ctx.Done():
			return ErrBusy
		}
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	if time.Now().Before(l.pausedUntil) {
		return ErrBusy
	}
	return nil
}

// retryAfter reads a Retry-After value, which is seconds or an HTTP date.
func retryAfter(value string, now time.Time) time.Duration {
	if seconds, err := strconv.Atoi(value); err == nil {
		return time.Duration(min(seconds, 86_400)) * time.Second
	}
	if until, err := http.ParseTime(value); err == nil {
		return until.Sub(now)
	}
	return 0
}

// pause stops requests to the platform for as long as it asks, within reason.
func (l *lane) pause(header http.Header) {
	length := min(max(retryAfter(header.Get("Retry-After"), time.Now()), minPause), maxPause)
	l.mu.Lock()
	defer l.mu.Unlock()
	l.pausedUntil = time.Now().Add(length)
}
