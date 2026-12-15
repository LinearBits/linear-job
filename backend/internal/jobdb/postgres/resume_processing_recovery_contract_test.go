package postgres

import (
	"strings"
	"testing"
)

func TestRecoverStaleResumeProcessingPreservesRetryableDraft(t *testing.T) {
	for _, required := range []string{
		"parse_status = 'needs_review'",
		"parse_error = 'Resume processing was interrupted. Retry from the resume editor.'",
		"where parse_status = 'processing'",
		"updated_at < $1::timestamptz",
	} {
		if !strings.Contains(recoverStaleResumeProcessing, required) {
			t.Fatalf("stale processing recovery query is missing %q", required)
		}
	}
	for _, forbidden := range []string{"mapping =", "mapping_version =", "raw_text ="} {
		if strings.Contains(recoverStaleResumeProcessing, forbidden) {
			t.Fatalf("stale processing recovery must not rewrite the draft: found %q", forbidden)
		}
	}
}
