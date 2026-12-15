package ingest

import (
	"net/mail"
	"net/url"
	"strings"
)

func extractMailto(applyURL string) string {
	raw := strings.TrimSpace(applyURL)
	if raw == "" {
		return ""
	}
	if !strings.HasPrefix(strings.ToLower(raw), "mailto:") {
		return ""
	}
	u, err := url.Parse(raw)
	if err != nil {
		return ""
	}
	addr := strings.TrimSpace(u.Opaque)
	if addr == "" {
		addr = strings.TrimPrefix(u.Path, "/")
	}
	if i := strings.IndexAny(addr, "?&"); i >= 0 {
		addr = addr[:i]
	}
	addr, err = url.QueryUnescape(addr)
	if err != nil {
		return ""
	}
	parsed, err := mail.ParseAddress(strings.TrimSpace(addr))
	if err != nil {
		return ""
	}
	return strings.ToLower(strings.TrimSpace(parsed.Address))
}
