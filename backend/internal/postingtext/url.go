package postingtext

import (
	"net/url"
	"strings"
)

var trackingQueryParams = map[string]bool{
	"gh_src": true, "lever-source": true, "ref": true, "source": true,
	"src": true, "trk": true, "si": true, "fbclid": true, "gclid": true,
	"mc_cid": true, "mc_eid": true, "ref_id": true, "referrer": true,
}

// CanonicalizeApplyURL normalizes an apply URL for cross-source deduplication:
// lowercases host, drops leading "www.", removes anchors and tracking query params.
// Hash-router paths identify distinct requisitions and must remain in the key.
func CanonicalizeApplyURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return ""
	}
	host := strings.ToLower(u.Hostname())
	host = strings.TrimPrefix(host, "www.")
	q := u.Query()
	for k := range q {
		lk := strings.ToLower(k)
		if strings.HasPrefix(lk, "utm_") || trackingQueryParams[lk] {
			q.Del(k)
		}
	}
	path := strings.TrimRight(u.Path, "/")
	if path == "" {
		path = "/"
	}
	out := host + path
	if encoded := q.Encode(); encoded != "" {
		out += "?" + encoded
	}
	if strings.HasPrefix(u.Fragment, "/") || strings.HasPrefix(u.Fragment, "!/") {
		out += "#" + u.EscapedFragment()
	}
	return out
}
