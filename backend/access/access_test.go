package access_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/access/accesstest"
)

var (
	ctx     = context.Background()
	admin   = &jobcontract.Profile{ID: "00000000-0000-4000-8000-0000000000a1", AdminRole: jobcontract.RoleAdmin}
	free    = &jobcontract.Profile{ID: "00000000-0000-4000-8000-0000000000a2", PlanID: "free", SubscriptionStatus: "none"}
	paidPro = &jobcontract.Profile{ID: "00000000-0000-4000-8000-0000000000a3", PlanID: "pro", SubscriptionStatus: "active"}
)

func TestStaffHoldEveryJobsFeatureWhateverTheCatalog(t *testing.T) {
	for _, e := range []jobcontract.EntitlementEngine{nil, accesstest.EngineWithoutAIResume()} {
		if code, msg := access.Require(ctx, e, admin, jobcontract.FlagAIResume); code != 0 {
			t.Fatalf("admin refused AI résumé tools: %d %s", code, msg)
		}
		if got := access.MeterLimit(ctx, e, admin, jobcontract.MeterSavedSearches); got != jobcontract.Unlimited {
			t.Fatalf("admin saved-search limit = %d, want unlimited", got)
		}
	}
}

// AI tailoring has no plan grant in Pad's shipped catalog: everyone but staff
// is refused, and told it is not on any plan rather than to upgrade.
func TestFeatureNoPlanGrantsIsClosedWithAnHonestMessage(t *testing.T) {
	e := accesstest.EngineWithoutAIResume()
	code, msg := access.Require(ctx, e, paidPro, jobcontract.FlagAIResume)
	if code != http.StatusForbidden || !strings.Contains(msg, "not included in any plan") {
		t.Fatalf("pro without a plan grant: %d %q, want 403 not-in-any-plan", code, msg)
	}
}

func TestPlanGrantsDecideForMembers(t *testing.T) {
	e := accesstest.Engine()
	if code, _ := access.Require(ctx, e, paidPro, jobcontract.FlagAIResume); code != 0 {
		t.Fatalf("pro refused a granted feature: %d", code)
	}
	if code, msg := access.Require(ctx, e, free, jobcontract.FlagAIResume); code != http.StatusPaymentRequired {
		t.Fatalf("free on a paid feature: %d %q, want 402", code, msg)
	}
	if code, msg := access.Require(ctx, e, free, jobcontract.FlagAutoApply); code != http.StatusPaymentRequired {
		t.Fatalf("free on AI Apply: %d %q, want 402", code, msg)
	}
	if code, _ := access.Require(ctx, e, paidPro, jobcontract.FlagAutoApply); code != 0 {
		t.Fatalf("pro refused AI Apply: %d", code)
	}
	if got := access.MeterLimit(ctx, e, free, jobcontract.MeterSavedSearches); got != 10 {
		t.Fatalf("free saved-search limit = %d, want 10", got)
	}
	if got := access.MonthlyApplyCredits(ctx, e, paidPro); got != 200 {
		t.Fatalf("pro monthly applies = %d, want 200", got)
	}
}

func TestMissingEngineGrantsMembersNothing(t *testing.T) {
	if access.Has(ctx, nil, paidPro, jobcontract.FlagResumes) {
		t.Fatal("a member was granted a feature with no catalog to read")
	}
}
