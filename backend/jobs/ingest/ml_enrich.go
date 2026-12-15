package ingest

import (
	"context"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/padml"
)

var padML *padml.Client

// SetPadMLClient is retained for hub wiring compatibility. Job roles, skills,
// and ghost scores use deterministic Go lexicons and lifecycle heuristics
// rather than brittle Python classifier calls.
func SetPadMLClient(c *padml.Client) {
	padML = c
}

func scheduleMLEnrichment(_ context.Context, _ *database.DB, _, _ string, _ RawJob, _ int) {
	// Intentionally no-op: deterministic Go lexicon roles/skills and lifecycle
	// ghost heuristics computed during ingest are authoritative.
}
