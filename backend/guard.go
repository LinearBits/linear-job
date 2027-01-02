package jobhub

import (
	"context"
	"net/http"
	"slices"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/logging"

	"github.com/LinearBits/linear-job/jobs"
	"github.com/LinearBits/linear-job/resume"
)

const adminPreviewMessage = "Jobs is in admin preview"

type guardedRouter struct {
	mux   httproute.Router
	guard func(http.HandlerFunc) http.HandlerFunc
}

func (g guardedRouter) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	g.mux.HandleFunc(pattern, withJobsScope(g.guard(handler)))
}

func withJobsScope(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		next(w, r.WithContext(logging.WithScope(r.Context(), logging.ScopeJobs)))
	}
}

func (g guardedRouter) Handle(pattern string, handler http.Handler) {
	g.HandleFunc(pattern, handler.ServeHTTP)
}

func (g guardedRouter) WithRouteOptions(opts ...httproute.Option) httproute.Router {
	g.mux = httproute.With(g.mux, opts...)
	return g
}

var jobsModuleRoutes = []struct {
	prefix string
	key    jobcontract.FeatureFlagKey
}{
	{"/api/resumes", jobcontract.FlagJobsResumes},
	{"/api/public/resumes", jobcontract.FlagJobsResumes},

	{"/api/jobs/ai-apply", jobcontract.FlagJobsAiApply},
	{"/api/jobs/apply-preferences", jobcontract.FlagJobsAiApply},
	{"/api/jobs/email-apply-operations", jobcontract.FlagJobsAiApply},

	{"/api/jobs/mail", jobcontract.FlagJobsInbox},
	{"/api/jobs/inbox", jobcontract.FlagJobsInbox},
	{"/api/jobs/apply-inbox", jobcontract.FlagJobsInbox},
	{"/api/jobs/first-party", jobcontract.FlagJobsInbox},

	{"/api/jobs/interview-events", jobcontract.FlagJobsInterviews},
	{"/api/jobs/mock-interviews", jobcontract.FlagJobsInterviews},
	{"/api/jobs/prep", jobcontract.FlagJobsInterviews},
	{"/api/jobs/interviews", jobcontract.FlagJobsInterviews},
	{"/api/jobs/interview-pad", jobcontract.FlagJobsInterviews},

	{"/api/jobs/offers", jobcontract.FlagJobsMarket},
	{"/api/jobs/offer-shares", jobcontract.FlagJobsMarket},
	{"/api/public/offer-shares", jobcontract.FlagJobsMarket},

	{"/api/jobs/answers", jobcontract.FlagJobsWritingKit},
	{"/api/jobs/cover-letters", jobcontract.FlagJobsWritingKit},
	{"/api/jobs/kits", jobcontract.FlagJobsWritingKit},

	{"/api/employer", jobcontract.FlagJobsHiring},
	{"/api/jobs/employer", jobcontract.FlagJobsHiring},

	{"/api/extension", jobcontract.FlagJobsExtension},
	{"/api/extension/v1/ai-apply", jobcontract.FlagJobsAiApply},
	{"/api/extension/v1/inbox", jobcontract.FlagJobsInbox},
	{"/api/extension/v1/resumes", jobcontract.FlagJobsResumes},
	{"/api/extension/v1/cover-letters", jobcontract.FlagJobsWritingKit},
	{"/api/extension/v1/answers", jobcontract.FlagJobsWritingKit},

	{"/api/mcp", jobcontract.FlagJobsConnectors},
	{"/api/oauth", jobcontract.FlagJobsConnectors},
	{"/.well-known/oauth-", jobcontract.FlagJobsConnectors},
	{"/api/jobs/telegram", jobcontract.FlagJobsConnectors},
	{"/api/telegram", jobcontract.FlagJobsConnectors},
}

// jobsModuleRoutePatterns gate routes a prefix cannot name because a wildcard
// segment sits before the module-specific tail. A "{...}" segment matches any
// single segment; the segment count must match exactly. The candidate
// notification stream stays ungated: it carries every module's notices.
var jobsModuleRoutePatterns = []struct {
	pattern string
	key     jobcontract.FeatureFlagKey
}{
	{"/api/jobs/{id}/apply", jobcontract.FlagJobsHiring},
	{"/api/jobs/jobs/{id}/apply", jobcontract.FlagJobsHiring},
	{"/api/jobs/applications/{applicationId}/messages/reply", jobcontract.FlagJobsHiring},
	{"/api/jobs/applications/{id}/apply-by-email", jobcontract.FlagJobsAiApply},
	{"/api/jobs/applications/{id}/offer", jobcontract.FlagJobsMarket},
	{"/api/jobs/applications/{id}/prep", jobcontract.FlagJobsInterviews},
	{"/api/jobs/applications/{id}/prep-from-session", jobcontract.FlagJobsInterviews},
	{"/api/jobs/applications/{id}/dossier", jobcontract.FlagJobsInterviews},
}

func routePatternMatches(pattern, path string) bool {
	want := strings.Split(pattern, "/")
	got := strings.Split(path, "/")
	if len(want) != len(got) {
		return false
	}
	for i, segment := range want {
		if strings.HasPrefix(segment, "{") && strings.HasSuffix(segment, "}") {
			if got[i] == "" {
				return false
			}
			continue
		}
		if segment != got[i] {
			return false
		}
	}
	return true
}

// moduleFlagsFor returns every module flag guarding pattern: a route nested in
// two modules (the extension's AI Apply runner) closes when either is off.
func moduleFlagsFor(pattern string) []jobcontract.FeatureFlagKey {
	path := pattern
	if _, rest, found := strings.Cut(pattern, " "); found {
		path = rest
	}
	var keys []jobcontract.FeatureFlagKey
	for _, route := range jobsModuleRoutes {
		matched := path == route.prefix || strings.HasPrefix(path, route.prefix+"/")
		if strings.HasSuffix(route.prefix, "-") {
			matched = strings.HasPrefix(path, route.prefix)
		}
		if matched && !slices.Contains(keys, route.key) {
			keys = append(keys, route.key)
		}
	}
	for _, route := range jobsModuleRoutePatterns {
		if routePatternMatches(route.pattern, path) && !slices.Contains(keys, route.key) {
			keys = append(keys, route.key)
		}
	}
	return keys
}

func (h *Hub) moduleGuard(pattern string, next http.HandlerFunc) http.HandlerFunc {
	keys := moduleFlagsFor(pattern)
	if len(keys) == 0 {
		return next
	}
	return func(w http.ResponseWriter, r *http.Request) {
		for _, key := range keys {
			if !jobcontract.FlagEnabled(r.Context(), h.flags, key) {
				w.Header().Set("Retry-After", "60")
				httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "feature temporarily unavailable")
				return
			}
		}
		next(w, r)
	}
}

func (h *Hub) moduleActive(key jobcontract.FeatureFlagKey) func(context.Context) bool {
	return func(ctx context.Context) bool {
		return h.active(ctx) && jobcontract.FlagEnabled(ctx, h.flags, key)
	}
}

type memberRouter struct {
	mux httproute.Router
	hub *Hub
}

func (m memberRouter) HandleFunc(pattern string, handler func(http.ResponseWriter, *http.Request)) {
	guard := m.hub.memberGuard
	if jobs.IsConnectorRoute(pattern) || jobs.IsPublicRoute(pattern) || resume.IsPublicRoute(pattern) {
		guard = m.hub.releaseGuard
	}
	m.mux.HandleFunc(pattern, withJobsScope(guard(m.hub.moduleGuard(pattern, m.hub.memberOnlyGuard(pattern, handler)))))
}

// Impersonation is for support and debugging. It never reads or answers the
// member's correspondence (Apply Inbox mail, the Jobs inbox, employer
// messages), and it never accepts or declines a hiring-team seat for them, so
// these routes refuse an impersonated session.
const (
	privateMailRefusal = "the member's mail stays private while impersonating"
	ownSessionRefusal  = "change this from the member's own session, not while impersonating"
)

var (
	memberOnlyPrefixes = map[string]string{
		"/api/jobs/mail":                     privateMailRefusal,
		"/api/jobs/inbox":                    privateMailRefusal,
		"/api/jobs/first-party/messages":     privateMailRefusal,
		"/api/jobs/notifications/stream":     privateMailRefusal,
		"/api/employer/notifications/stream": privateMailRefusal,
	}
	memberOnlyPatterns = map[string]string{
		"/api/jobs/applications/{applicationId}/messages/reply":                                  privateMailRefusal,
		"/api/employer/organizations/{orgId}/messages":                                           privateMailRefusal,
		"/api/employer/organizations/{orgId}/messages/{threadId}":                                privateMailRefusal,
		"/api/employer/organizations/{orgId}/messages/{threadId}/reply":                          privateMailRefusal,
		"/api/employer/organizations/{orgId}/applicants/{submissionId}/resume":                   privateMailRefusal,
		"/api/employer/organizations/{orgId}/applicants/{submissionId}/notes":                    privateMailRefusal,
		"/api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards":               privateMailRefusal,
		"/api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards/{scorecardId}": privateMailRefusal,
		"/api/employer/organizations/{orgId}/hiring-insights":                                    privateMailRefusal,
		"/api/resumes/{id}/source":                                                               privateMailRefusal,
		"/api/resumes/{id}/export":                                                               privateMailRefusal,
		"/api/resumes/{id}/export-to-storage":                                                    privateMailRefusal,
		"/api/resumes/{id}/variants/{variantID}/export":                                          privateMailRefusal,
		"/api/resumes/{id}/variants/{variantID}/export-to-storage":                               privateMailRefusal,
		"/api/jobs/{id}/apply":                                                                   ownSessionRefusal,
		"/api/jobs/jobs/{id}/apply":                                                              ownSessionRefusal,
		"PUT /api/jobs/employer/{orgId}/erp-link":                                                ownSessionRefusal,
		"DELETE /api/jobs/employer/{orgId}/erp-link":                                             ownSessionRefusal,
		"POST /api/jobs/employer/{orgId}/erp-link/sync":                                          ownSessionRefusal,
		"/api/employer/invitations/{memberId}/accept":                                            ownSessionRefusal,
		"/api/employer/invitations/{memberId}/decline":                                           ownSessionRefusal,
	}
)

// memberOnlyRefusal is the refusal an impersonated session gets on the route,
// or "" when impersonation may use it.
func memberOnlyRefusal(pattern string) string {
	method := ""
	path := pattern
	if m, rest, found := strings.Cut(pattern, " "); found {
		method = m
		path = rest
	}
	for prefix, message := range memberOnlyPrefixes {
		if path == prefix || strings.HasPrefix(path, prefix+"/") {
			return message
		}
	}
	for p, message := range memberOnlyPatterns {
		if wantMethod, wantPath, hasMethod := strings.Cut(p, " "); hasMethod {
			if method == wantMethod && routePatternMatches(wantPath, path) {
				return message
			}
			continue
		}
		if routePatternMatches(p, path) {
			return message
		}
	}
	return ""
}

func (h *Hub) memberOnlyGuard(pattern string, next http.HandlerFunc) http.HandlerFunc {
	refusal := memberOnlyRefusal(pattern)
	if h.auth == nil || refusal == "" {
		return next
	}
	return func(w http.ResponseWriter, r *http.Request) {
		if h.auth.IsImpersonating(r.Context()) {
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", refusal)
			return
		}
		next(w, r)
	}
}

func (m memberRouter) Handle(pattern string, handler http.Handler) {
	m.HandleFunc(pattern, handler.ServeHTTP)
}

func (m memberRouter) WithRouteOptions(opts ...httproute.Option) httproute.Router {
	m.mux = httproute.With(m.mux, opts...)
	return m
}

func (h *Hub) connectorAudience(ctx context.Context, p *jobcontract.Profile) bool {
	if p == nil || p.IsAnonymous || p.IsSuspended() {
		return false
	}
	return jobcontract.FlagEnabled(ctx, h.flags, jobcontract.FlagJobsCustomers) || p.HasStaffEntitlements()
}

func (h *Hub) releaseGuard(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if !jobcontract.FlagEnabled(r.Context(), h.flags, jobcontract.FlagJobs) {
			w.Header().Set("Retry-After", "60")
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "feature temporarily unavailable")
			return
		}
		next(w, r)
	}
}

func (h *Hub) memberGuard(next http.HandlerFunc) http.HandlerFunc {
	return h.releaseGuard(func(w http.ResponseWriter, r *http.Request) {
		if !jobcontract.FlagEnabled(r.Context(), h.flags, jobcontract.FlagJobsCustomers) && !h.previewAudience(r) {
			httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", adminPreviewMessage)
			return
		}
		next(w, r)
	})
}

func (h *Hub) previewAudience(r *http.Request) bool {
	ctx := r.Context()
	profileID, present, ok, err := h.jobs.ExtensionTokenProfile(ctx, r)
	if present {
		if err != nil || !ok || h.profiles == nil {
			return false
		}
		p, err := h.profiles.ProfileByID(ctx, profileID)
		return err == nil && p != nil && !p.IsAnonymous && !p.IsSuspended() && p.HasStaffEntitlements()
	}
	if h.auth == nil {
		return false
	}
	p, code, _ := h.auth.ProfileFromRequest(ctx, r)
	return code == 0 && p != nil && !p.IsAnonymous && !h.auth.IsImpersonating(ctx) && p.HasStaffEntitlements()
}
