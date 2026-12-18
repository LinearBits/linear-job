package jobs

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
)

type fakeTelegramSummaryStore struct {
	*featureTestStore
	telegramStore

	due             []telegramDue
	released        []string
	releaseCtxValid []bool
}

func (s *fakeTelegramSummaryStore) CountEmailUnread(context.Context, string) (int, error) {
	return 0, nil
}
func (s *fakeTelegramSummaryStore) ListApplications(context.Context, string, int, int, string, string) (ApplicationsPage, error) {
	return ApplicationsPage{}, nil
}
func (s *fakeTelegramSummaryStore) ListInterviewEvents(context.Context, string, bool) ([]InterviewEvent, error) {
	return nil, nil
}
func (s *fakeTelegramSummaryStore) ClaimTelegramSummaries(context.Context, int, time.Time) ([]telegramDue, error) {
	return s.due, nil
}
func (s *fakeTelegramSummaryStore) ReleaseTelegramSummary(ctx context.Context, due telegramDue, _ time.Time) error {
	s.released = append(s.released, due.ProfileID)
	s.releaseCtxValid = append(s.releaseCtxValid, ctx.Err() == nil)
	return nil
}

type fakeTelegramProfileStore struct {
	byID map[string]*profile.Profile
	errs map[string]error
}

func (p *fakeTelegramProfileStore) GetOpenAIKeyForProfile(context.Context, string) (string, bool, error) {
	return "", false, nil
}
func (p *fakeTelegramProfileStore) ProfileByID(_ context.Context, id string) (*profile.Profile, error) {
	if err, ok := p.errs[id]; ok {
		return nil, err
	}
	return p.byID[id], nil
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestRunTelegramSummariesReleasesOnTransportTimeout429AndTransientProfileDBError(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 18, 8, 0, 0, 0, time.UTC)

	store := &fakeTelegramSummaryStore{
		featureTestStore: &featureTestStore{},
		due: []telegramDue{
			{ProfileID: "p-timeout", ChatID: 101},
			{ProfileID: "p-db-err", ChatID: 102},
			{ProfileID: "p-suspended", ChatID: 103},
			{ProfileID: "p-403", ChatID: 104},
			{ProfileID: "p-429", ChatID: 105},
			{ProfileID: "p-ok", ChatID: 106},
		},
	}
	profiles := &fakeTelegramProfileStore{
		byID: map[string]*profile.Profile{
			"p-timeout":   {ID: "p-timeout", Email: "a@example.com"},
			"p-suspended": {ID: "p-suspended", AccountStatus: "suspended"},
			"p-403":       {ID: "p-403", Email: "b@example.com"},
			"p-429":       {ID: "p-429", Email: "c@example.com"},
			"p-ok":        {ID: "p-ok", Email: "d@example.com"},
		},
		errs: map[string]error{
			"p-db-err": errors.New("temporary postgres connection reset"),
		},
	}
	h := NewHandler(store, nil, nil, profiles, nil, nil)

	bot := &telegramBot{
		base:  "https://telegram.test",
		token: "secret-token",
		client: &http.Client{
			Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				raw, _ := io.ReadAll(req.Body)
				body := string(raw)
				switch {
				case strings.Contains(body, `"chat_id":101`):
					return nil, &url.Error{Op: "Post", URL: req.URL.String(), Err: context.DeadlineExceeded}
				case strings.Contains(body, `"chat_id":104`):
					return &http.Response{StatusCode: http.StatusForbidden, Body: io.NopCloser(strings.NewReader("blocked"))}, nil
				case strings.Contains(body, `"chat_id":105`):
					return &http.Response{StatusCode: http.StatusTooManyRequests, Body: io.NopCloser(strings.NewReader("rate limit"))}, nil
				default:
					return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"ok":true}`))}, nil
				}
			}),
		},
	}

	RunTelegramSummaries(context.Background(), h, bot, store, now)

	// Released: transport timeout (101), transient profile DB error (102), and 429 (105).
	// Not released: suspended profile (!connectorAllowed, 103), permanent 403 (104), and delivered (106).
	want := []string{"p-timeout", "p-db-err", "p-429"}
	if !reflect.DeepEqual(store.released, want) {
		t.Fatalf("released = %v, want %v", store.released, want)
	}
}

func TestRunTelegramSummariesReleasesRemainingClaimsOnMidBatchCancellation(t *testing.T) {
	t.Parallel()
	now := time.Date(2026, 12, 18, 8, 0, 0, 0, time.UTC)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	store := &fakeTelegramSummaryStore{
		featureTestStore: &featureTestStore{},
		due: []telegramDue{
			{ProfileID: "p-1", ChatID: 201},
			{ProfileID: "p-2", ChatID: 202},
			{ProfileID: "p-3", ChatID: 203},
		},
	}
	profiles := &fakeTelegramProfileStore{
		byID: map[string]*profile.Profile{
			"p-1": {ID: "p-1", Email: "1@example.com"},
			"p-2": {ID: "p-2", Email: "2@example.com"},
			"p-3": {ID: "p-3", Email: "3@example.com"},
		},
	}
	h := NewHandler(store, nil, nil, profiles, nil, nil)

	var sentChats []string
	bot := &telegramBot{
		base:  "https://telegram.test",
		token: "secret-token",
		client: &http.Client{
			Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
				raw, _ := io.ReadAll(req.Body)
				sentChats = append(sentChats, string(raw))
				// Simulate worker shutdown arriving right after p-1 is delivered.
				cancel()
				return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"ok":true}`))}, nil
			}),
		},
	}

	RunTelegramSummaries(ctx, h, bot, store, now)

	if len(sentChats) != 1 {
		t.Fatalf("sent %d messages, want 1", len(sentChats))
	}
	wantReleased := []string{"p-2", "p-3"}
	if !reflect.DeepEqual(store.released, wantReleased) {
		t.Fatalf("released = %v, want %v", store.released, wantReleased)
	}
	for i, valid := range store.releaseCtxValid {
		if !valid {
			t.Fatalf("release %d received already-cancelled context", i)
		}
	}
}
