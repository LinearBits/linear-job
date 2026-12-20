package jobs

import (
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/clientip"
)

// oauthLimitKeyCap bounds the counters: callers choose part of some keys.
const oauthLimitKeyCap = 50_000

var oauthEndpointLimit = newWindowLimiter(oauthLimitKeyCap)

func allowOAuthEndpoint(bucket, key string, limit int, window time.Duration, now time.Time) bool {
	return oauthEndpointLimit.allow(bucket+":"+key, limit, window, now)
}

func isLoopbackHostname(host string) bool {
	return host == "localhost" || host == "127.0.0.1" || host == "::1"
}

// matchesRegisteredRedirectURI enforces exact matching for registered URIs and
// applies RFC 8252 section 7.3 loopback dynamic-port matching when both the
// registered and requested URIs are http:// loopback URLs on the same host,
// path, and query.
func matchesRegisteredRedirectURI(registered []string, requested string) bool {
	if !validRedirectURI(requested) {
		return false
	}
	if containsExact(registered, requested) {
		return true
	}
	reqU, err := url.Parse(requested)
	if err != nil || reqU.Scheme != "http" || !isLoopbackHostname(reqU.Hostname()) {
		return false
	}
	for _, item := range registered {
		regU, err := url.Parse(item)
		if err != nil || regU.Scheme != "http" || regU.User != nil || regU.Fragment != "" {
			continue
		}
		if regU.Hostname() == reqU.Hostname() && regU.Path == reqU.Path && regU.RawQuery == reqU.RawQuery {
			return true
		}
	}
	return false
}

// oauthClientRateLimitKey pairs client IP with client_id so clients sharing
// a corporate NAT do not exhaust each other's token/revoke quota.
func oauthClientRateLimitKey(r *http.Request, clientID string) string {
	ipKey := clientip.LimitKey(r)
	cleaned := strings.TrimSpace(clientID)
	if cleaned == "" {
		return ipKey
	}
	return ipKey + ":" + clampLen(cleaned, 120)
}
