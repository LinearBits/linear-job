package mailinbound

import (
	"context"
	"log/slog"
	"strings"
)

// quotesCandidateMail reports whether a mail's In-Reply-To/References name a
// message the candidate sent on thread. Quoting an earlier inbound message
// proves nothing: its sender chose that Message-ID. Errors count as untrusted.
func (h *Handler) quotesCandidateMail(ctx context.Context, profileID, threadID string, quoted []string) bool {
	if threadID == "" || len(quoted) == 0 {
		return false
	}
	ok, err := h.repo.QuotesOutboundMessage(ctx, profileID, threadID, quoted)
	if err != nil {
		slog.WarnContext(ctx, "mailinbound: outbound reference check failed", "thread", threadID, "error", err)
		return false
	}
	return ok
}

func containsLink(text string) bool {
	lower := strings.ToLower(text)
	return strings.Contains(lower, "://") || strings.Contains(lower, "www.")
}

// fromCandidate reports whether from is the candidate's own account or vault
// email: only their forwards become applications. An apply-domain address
// never is, since aliases are handed to employers.
func normalizeMailDomain(d string) string {
	d = strings.ToLower(strings.TrimSpace(d))
	d = strings.TrimPrefix(d, "@")
	return strings.TrimSuffix(d, ".")
}

func (h *Handler) fromCandidate(ctx context.Context, profileID, from string) bool {
	from = strings.ToLower(strings.TrimSpace(from))
	at := strings.LastIndex(from, "@")
	if at <= 0 {
		return false
	}
	fromDomain := normalizeMailDomain(from[at+1:])
	if h.mail != nil {
		for _, domain := range h.mail.InboundMailDomains() {
			if norm := normalizeMailDomain(domain); norm != "" && fromDomain == norm {
				return false
			}
		}
	}
	ok, err := h.repo.IsCandidateAddress(ctx, profileID, from)
	if err != nil {
		slog.WarnContext(ctx, "mailinbound: forward sender check failed", "profile", profileID, "error", err)
		return false
	}
	return ok
}
