package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

type statsCountingStore struct {
	Store
	calls int
}

func (s *statsCountingStore) Stats(context.Context) (Stats, error) {
	s.calls++
	return Stats{ActiveTotal: 42}, nil
}

// The landing hero's board totals scan every stored job; repeat visitors
// within the cache window must reuse one scan.
func TestPublicStatsShareOneScanPerWindow(t *testing.T) {
	store := &statsCountingStore{}
	h := NewHandler(store, nil, nil, nil, nil, nil)
	for i := 0; i < 5; i++ {
		rec := httptest.NewRecorder()
		h.handleStats(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/stats", nil))
		var got Stats
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &got) != nil || got.ActiveTotal != 42 {
			t.Fatalf("request %d: status %d body %s", i, rec.Code, rec.Body.String())
		}
	}
	if store.calls != 1 {
		t.Fatalf("Stats scanned %d times for 5 visits, want 1", store.calls)
	}
}
