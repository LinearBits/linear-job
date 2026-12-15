package jobs

import (
	"testing"
	"time"
)

func TestFirstEnrichmentBumpThrottlesRepeatViews(t *testing.T) {
	now := time.Now()
	id := "bump-test-" + now.Format(time.RFC3339Nano)
	if !firstEnrichmentBump(id, now) {
		t.Fatal("first view did not bump")
	}
	if firstEnrichmentBump(id, now.Add(time.Minute)) {
		t.Fatal("a view a minute later bumped again")
	}
	if !firstEnrichmentBump(id, now.Add(enrichmentBumpInterval+time.Second)) {
		t.Fatal("a view after the interval did not bump")
	}
}
