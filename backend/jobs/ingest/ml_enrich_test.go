package ingest

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"github.com/LinearBits/linear-bits/shared/padml"
)

// Jobs ingestion uses deterministic Go lexicons and lifecycle heuristics
// instead of Python role/skills/ghost classifiers.
func TestScheduleMLEnrichmentDoesNotCallPythonClassifiers(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		http.NotFound(w, nil)
	}))
	t.Cleanup(server.Close)

	previous := padML
	SetPadMLClient(padml.New(padml.Config{BaseURL: server.URL, APIKey: "test-key"}))
	t.Cleanup(func() { padML = previous })

	scheduleMLEnrichment(
		context.Background(),
		nil,
		"e8600000-0000-4000-8000-0000000000b1",
		"e8500000-0000-4000-8000-0000000000b1",
		RawJob{ExternalID: "rc-1", Title: "Data Engineer", Description: "Pipelines in Spark."},
		0,
	)
	if calls.Load() != 0 {
		t.Fatalf("python ML classifier called %d times, want 0", calls.Load())
	}
}
