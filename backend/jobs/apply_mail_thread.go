package jobs

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// releaseOutboundMail gives back the send allowOutboundMail took, for a
// message the provider refused.
func (h *Handler) releaseOutboundMail(ctx context.Context, profileID string, slot usageSlot) {
	h.releaseUsage(ctx, profileID, slot)
}

// outboundMailIdempotencyKey collapses a double-click or client retry of the
// same message within a 10-minute window into one provider delivery.
func outboundMailIdempotencyKey(profileID, scope, to, subject, text string) string {
	bucket := time.Now().UTC().Unix() / 600
	sum := sha256.Sum256([]byte(strings.Join([]string{profileID, scope, to, subject, text, strconv.FormatInt(bucket, 10)}, "\x00")))
	return "jobs-mail-" + hex.EncodeToString(sum[:16])
}

func (r *Repository) CountOutboundMailSince(ctx context.Context, profileID string, since time.Time) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	var n int
	err = r.db.Pool().QueryRow(ctx, `
		select count(*)::int from linear_job.jobtrace_email_messages
		where profile_id = $1 and direction = 'outbound' and received_at >= $2`, pid, since).Scan(&n)
	return n, err
}

func mailPageParams(r *http.Request) (limit, offset int) {
	limit = defaultLimit
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 && n <= maxLimit {
			limit = n
		}
	}
	if v := r.URL.Query().Get("offset"); v != "" {
		// Clamped to int32: every caller narrows this with int32(offset) before
		// it reaches SQL, so an offset above math.MaxInt32 wrapped negative and
		// Postgres rejected the query as a 500 — a client fault reported as a
		// server fault. Anything past the row count returns an empty page
		// regardless, so clamping loses no reachable result.
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			if n > math.MaxInt32 {
				n = math.MaxInt32
			}
			offset = n
		}
	}
	return limit, offset
}

func replySubject(subject string) string {
	subject = applymail.OneLineHeader(subject)
	if subject == "" {
		return "Re:"
	}
	if strings.HasPrefix(strings.ToLower(subject), "re:") {
		return subject
	}
	return "Re: " + subject
}

func (h *Handler) handleGetMailThread(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid thread id")
		return
	}
	thread, err := h.repo.GetEmailThread(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	// The thread carries its folder flags and label; one in Trash opens too.
	if thread == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	messages, err := h.repo.ListEmailMessages(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"thread": thread, "messages": messages})
}
