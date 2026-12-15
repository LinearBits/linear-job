package jobhub

import (
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

const (
	// routeTimeout is the budget the standalone Jobs API gave every route:
	// tailoring, cover letters, interview prep, résumé parsing and PDF export
	// call an LLM, the résumé parser or a renderer before answering.
	routeTimeout = 45 * time.Second
	// streamTimeout bounds one notification stream. The stream ends with the
	// deadline and EventSource reconnects; it stays inside the host's 79 s
	// shutdown drain.
	streamTimeout = 75 * time.Second
)

var _ jobcontract.RouteBudgeter = (*Hub)(nil)

// RouteBudgets declares the deadlines of the surface this hub mounts, so the
// host transport needs no list of Jobs URLs. Streams come first: they sit
// inside the /api/jobs/ and /api/employer/ subtrees.
func (h *Hub) RouteBudgets() httproute.Budgets {
	return httproute.Budgets{
		{Method: http.MethodGet, Path: "/api/jobs/notifications/stream", Timeout: streamTimeout, Stream: true},
		{Method: http.MethodGet, Path: "/api/employer/notifications/stream", Timeout: streamTimeout, Stream: true},
		{Method: http.MethodGet, Path: "/api/jobs/events", Timeout: streamTimeout, Stream: true},
		{Path: "/api/jobs/", Timeout: routeTimeout},
		{Path: "/api/resumes", Timeout: routeTimeout},
		{Path: "/api/resumes/", Timeout: routeTimeout},
		{Path: "/api/employer/", Timeout: routeTimeout},
		{Path: "/api/extension/v1/", Timeout: routeTimeout},
		{Path: "/api/mail/inbound/", Timeout: routeTimeout},
	}
}
