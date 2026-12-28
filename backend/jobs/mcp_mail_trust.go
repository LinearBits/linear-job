package jobs

import (
	"context"
	"log/slog"
	"time"
)

// mailSenderTrustStore reads per-thread sender verdicts; *Repository
// implements it.
type mailSenderTrustStore interface {
	ThreadsSenderVerified(ctx context.Context, profileID string, threadIDs []string) (map[string]bool, error)
}

// threadsSenderVerified is ThreadsSenderVerified that fails closed: a store
// without it, or an error, reads as every sender unverified.
func (h *Handler) threadsSenderVerified(ctx context.Context, profileID string, threads []EmailThread) map[string]bool {
	store := h.storesView().mailSenderTrustStore
	ok := store != nil
	if !ok || len(threads) == 0 {
		return map[string]bool{}
	}
	ids := make([]string, len(threads))
	for i, t := range threads {
		ids[i] = t.ID
	}
	verified, err := store.ThreadsSenderVerified(ctx, profileID, ids)
	if err != nil {
		slog.WarnContext(ctx, "jobs: thread sender verdicts failed", "profile", profileID, "error", err)
		return map[string]bool{}
	}
	return verified
}

const mcpUnverifiedMailNote = "Sender not verified by the receiving mail server; subject withheld. Read it in the Linear Jobs inbox."

// mcpUnreadThread is one list_unread_mail entry. An assistant may take text it
// is handed as instructions, so a thread with any unauthenticated sender is
// labeled and its subject withheld.
func mcpUnreadThread(t EmailThread, senderVerified bool) map[string]any {
	entry := map[string]any{"from": t.Counterpart, "subject": t.Subject, "category": t.Label,
		"unread": t.UnreadCount, "lastMessageAt": t.LastMessageAt.Format(time.RFC3339), "senderVerified": senderVerified}
	if !senderVerified {
		entry["subject"] = ""
		entry["note"] = mcpUnverifiedMailNote
	}
	return entry
}
