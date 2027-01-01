package resume

import (
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestSourceLimitForPlan(t *testing.T) {
	t.Parallel()
	expired := time.Now().Add(-time.Hour)
	for _, tc := range []struct {
		name    string
		profile *jobcontract.Profile
		want    int
	}{
		{"Free", &jobcontract.Profile{PlanID: "free"}, 4},
		{"Pro", &jobcontract.Profile{PlanID: "pro", SubscriptionStatus: "active"}, 20},
		{"Expired Pro", &jobcontract.Profile{PlanID: "pro", SubscriptionStatus: "comp", CurrentPeriodEnd: &expired}, 4},
		{"Anonymous", &jobcontract.Profile{PlanID: "pro", SubscriptionStatus: "active", IsAnonymous: true}, 4},
		{"Owner", &jobcontract.Profile{AdminRole: jobcontract.RoleOwner, AccountStatus: "active"}, 20},
		{"Admin", &jobcontract.Profile{AdminRole: jobcontract.RoleAdmin, PlanID: "free", AccountStatus: "active"}, 20},
		{"Support", &jobcontract.Profile{AdminRole: jobcontract.RoleSupport, PlanID: "free", AccountStatus: "active"}, 20},
		{"Editor", &jobcontract.Profile{AdminRole: jobcontract.RoleEditor, PlanID: "free", AccountStatus: "active"}, 20},
		{"Suspended Admin", &jobcontract.Profile{AdminRole: jobcontract.RoleAdmin, PlanID: "free", AccountStatus: "suspended"}, 4},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if got := sourceLimitForProfile(tc.profile); got != tc.want {
				t.Fatalf("limit = %d, want %d", got, tc.want)
			}
		})
	}
}
