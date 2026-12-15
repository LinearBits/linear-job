package access

import (
	"testing"

	entitlement "github.com/LinearBits/linear-bits/shared/jobcontract"
)

// The auto_apply flag gates AI Apply (matching, runs, kits): a refusal names
// the feature the member sees, not an older internal name.
func TestRefusalLabelsUseProductNames(t *testing.T) {
	if got := label(entitlement.FlagAutoApply); got != "AI Apply" {
		t.Fatalf("auto_apply label = %q, want %q", got, "AI Apply")
	}
	if got := label("some_new_flag"); got != "some new flag" {
		t.Fatalf("fallback label = %q", got)
	}
}
