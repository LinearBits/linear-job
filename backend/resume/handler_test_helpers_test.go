package resume

import (
	"github.com/LinearBits/linear-job/access/accesstest"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

// newTestHandler is NewHandler on a catalog where the paid plans hold AI
// résumé tools, the shape the source service's plan table had.
func newTestHandler(repo Store, profiles ProfileStore, auth profile.Authenticator, ai *resumeopenai.Client) *Handler {
	h := NewHandler(repo, profiles, auth, ai)
	h.SetEntitlementEngine(accesstest.Engine())
	return h
}
