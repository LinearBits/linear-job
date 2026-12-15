package ingest

import (
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestResightingEventAnnouncesOnlyNewOrReturnedRoles(t *testing.T) {
	for _, tc := range []struct {
		hadBefore bool
		prev      string
		kind      string
		announce  bool
	}{
		{false, "", "first_seen", true},
		{true, "active", "", false},
		{true, "gone", "resurrected", true},
		{true, "unverified", "resurrected", false},
	} {
		kind, announce := resightingEvent(tc.hadBefore, tc.prev)
		if kind != tc.kind || announce != tc.announce {
			t.Errorf("resightingEvent(%v, %q) = %q, %v; want %q, %v", tc.hadBefore, tc.prev, kind, announce, tc.kind, tc.announce)
		}
	}
}

func TestBackfillContentReadsRequirementsBeforeCutting(t *testing.T) {
	full := strings.Repeat("You will design secure systems for our federal customers. ", 12) +
		"U.S. citizenship is required. An active Top Secret clearance is required."
	rows := []contentRow{
		{id: pgtype.UUID{Bytes: [16]byte{1}, Valid: true}, title: "Engineer", description: full},
		{id: pgtype.UUID{Bytes: [16]byte{2}, Valid: true}, title: "Analyst", description: "Plain posting.", restrictions: []string{"citizenship:uk"}},
	}
	ids, descriptions, codes := backfillContent(rows, true)
	if len(ids) != 2 || codes[0] != "citizenship:us,clearance" || codes[1] != "citizenship:uk" {
		t.Fatalf("link-out codes = %q", codes)
	}
	if descriptions[0] != Excerpt(full) || strings.Contains(descriptions[0], "Top Secret") {
		t.Fatalf("link-out text not cut: %q", descriptions[0])
	}

	ids, _, codes = backfillContent([]contentRow{
		{id: pgtype.UUID{Bytes: [16]byte{3}, Valid: true}, title: "Engineer", description: "No requirements stated."},
		{id: pgtype.UUID{Bytes: [16]byte{4}, Valid: true}, title: "Engineer", description: "Must hold an active Secret clearance."},
	}, false)
	if len(ids) != 1 || ids[0].Bytes[0] != 4 || codes[0] != "clearance" {
		t.Fatalf("first-party backfill = %v %q", ids, codes)
	}
}
