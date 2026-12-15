package jobs

import (
	"testing"
	"time"
)

func TestMemberLedgerHidesOperatorNotesAndRefs(t *testing.T) {
	at := time.Date(2026, 11, 18, 9, 0, 0, 0, time.UTC)
	raw := []CreditLedgerEntry{
		{ID: 1, Delta: 3, Reason: "Refund for ticket #812 - user was angry", RefID: "admin-credit:4f1c0000-0000-0000-0000-000000000001:abcd", CreatedAt: at},
		{ID: 2, Delta: -1, Reason: "ai_apply", RefID: "run-uuid", CreatedAt: at},
		{ID: 3, Delta: 10, Reason: "monthly_grant", RefID: "calendar:2026-11", CreatedAt: at},
	}
	got := memberLedger(raw)
	if len(got) != 3 {
		t.Fatalf("len = %d, want 3", len(got))
	}
	if got[0].Reason != "admin_adjustment" {
		t.Fatalf("operator note leaked as reason %q", got[0].Reason)
	}
	if got[1].Reason != "ai_apply" || got[2].Reason != "monthly_grant" {
		t.Fatalf("known reasons changed: %q, %q", got[1].Reason, got[2].Reason)
	}
	for _, entry := range got {
		if entry.RefID != "" {
			t.Fatalf("ref id %q exposed to the member", entry.RefID)
		}
	}
	if raw[0].Reason == "admin_adjustment" || raw[0].RefID == "" {
		t.Fatal("memberLedger must not rewrite the caller's rows")
	}
	if empty := memberLedger(nil); empty == nil || len(empty) != 0 {
		t.Fatalf("nil ledger must serialize as [], got %#v", empty)
	}
}
