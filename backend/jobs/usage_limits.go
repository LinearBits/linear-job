package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// Daily limits for metered Jobs actions (migration 408). Each use is a ledger
// row, so deleting what it made does not return the quota, and the check and
// the record happen under one per-profile lock, so parallel requests cannot
// both slip under the limit.

type usageLimit struct {
	kind  string
	limit int
	noun  string
}

var (
	usageKits           = usageLimit{"kit", maxKitsPerDay, "application kits"}
	usageMockInterviews = usageLimit{"mock_interview", maxMockInterviewsPerDay, "mock interviews"}
	usageMockAnswers    = usageLimit{"mock_answer", 200, "scored mock answers"}
	usageFollowUps      = usageLimit{"follow_up", 60, "follow-up drafts"}
	usageAICoverLetters = usageLimit{"cover_letter_ai", maxKitsPerDay, "AI cover letters"}
	usageAIAnswers      = usageLimit{"answer_ai", 200, "AI answers"}
)

// usageStore is optional so handler fakes need not implement it.
type usageStore interface {
	// TakeUsage records one use and returns its ledger id, or allowed=false
	// when the limit is already reached.
	TakeUsage(ctx context.Context, profileID, kind string, limit int, since time.Time) (id int64, allowed bool, err error)
}

// usageSlot is the one ledger row a request spent; releasing it gives back
// exactly that row, never another request's. The zero slot releases nothing.
type usageSlot struct{ id int64 }

// takeUsage spends one use of limit for the last 24 hours, or writes 429 and
// returns false. Without the ledger (test fakes) it always allows.
func (h *Handler) takeUsage(w http.ResponseWriter, r *http.Request, profileID string, l usageLimit) (usageSlot, bool) {
	return h.takeUsageOr(w, r, r.Context(), profileID, l, fmt.Sprintf("You have used today's %d %s. Try again tomorrow.", l.limit, l.noun))
}

func (h *Handler) takeUsageOr(w http.ResponseWriter, r *http.Request, ctx context.Context, profileID string, l usageLimit, refusal string) (usageSlot, bool) {
	store := h.storesView().usageStore
	ok := store != nil
	if !ok {
		return usageSlot{}, true
	}
	id, allowed, err := store.TakeUsage(ctx, profileID, l.kind, l.limit, time.Now().Add(-24*time.Hour))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return usageSlot{}, false
	}
	if !allowed {
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", refusal)
		return usageSlot{}, false
	}
	return usageSlot{id: id}, true
}

// usageReleaser gives back one spent unit, for a request that took it and
// then failed on the server's side.
type usageReleaser interface {
	ReleaseUsage(ctx context.Context, profileID string, id int64) error
}

func (h *Handler) releaseUsage(ctx context.Context, profileID string, slot usageSlot) {
	store := h.storesView().usageReleaser
	ok := store != nil
	if !ok || slot.id == 0 {
		return
	}
	if err := store.ReleaseUsage(context.WithoutCancel(ctx), profileID, slot.id); err != nil {
		slog.WarnContext(ctx, "jobs: usage release failed", "profile", profileID, "usage", slot.id, "error", err)
	}
}
