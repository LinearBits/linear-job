package jobs

import (
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/clientip"
)

var oauthEndpointLimit = struct {
	sync.Mutex
	seen map[string][]time.Time
}{seen: map[string][]time.Time{}}

func allowOAuthEndpoint(bucket, key string, limit int, window time.Duration, now time.Time) bool {
	oauthEndpointLimit.Lock()
	defer oauthEndpointLimit.Unlock()
	if len(oauthEndpointLimit.seen) > 5000 {
		oauthEndpointLimit.seen = map[string][]time.Time{}
	}
	mapKey := bucket + ":" + key
	recent := oauthEndpointLimit.seen[mapKey][:0]
	for _, at := range oauthEndpointLimit.seen[mapKey] {
		if now.Sub(at) < window {
			recent = append(recent, at)
		}
	}
	if len(recent) >= limit {
		oauthEndpointLimit.seen[mapKey] = recent
		return false
	}
	oauthEndpointLimit.seen[mapKey] = append(recent, now)
	return true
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
