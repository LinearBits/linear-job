package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/notify"
)

const (
	inProgressReminderTick     = 15 * time.Minute
	inProgressStaleAge         = 24 * time.Hour
	inProgressReminderCooldown = 48 * time.Hour
	inProgressReminderMaxCount = 3
	inProgressReminderBatchCap = 200
	inProgressDigestMaxLines   = 10
	inProgressReminderEvent    = "in_progress_reminder"
)

type inProgressReminderRow struct {
	ApplicationID  string
	ProfileID      string
	JobTitle       string
	JobCompany     string
	StartedAt      time.Time
	UpdatedAt      time.Time
	ClaimedAt      time.Time
	PrevRemindedAt *time.Time
	PrevCount      int
}

type inProgressReminderStore interface {
	ClaimStaleInProgressApplications(ctx context.Context, now time.Time, staleBefore, cooldownBefore time.Time, maxCount, limit int) ([]inProgressReminderRow, error)
	ReleaseInProgressReminderClaim(ctx context.Context, applicationIDs []string, prev []inProgressReminderRow) error
}

// RunInProgressReminderWorker sends one daily digest email (plus an in-app
// notification) per account listing applications left in 'in_progress' for 24h+,
// repeating at most once every 48h per job and capping at 3 nudges until the
// user finishes applying or changes stage.
func (h *Handler) RunInProgressReminderWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil {
		return
	}
	slog.InfoContext(ctx, "jobs: in-progress reminder worker started")
	if enabled.On(ctx) {
		h.runInProgressReminderPass(ctx, time.Now().UTC())
	}
	ticker := time.NewTicker(inProgressReminderTick)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			slog.InfoContext(ctx, "jobs: in-progress reminder worker stopped")
			return
		case now := <-ticker.C:
			if enabled.On(ctx) {
				h.runInProgressReminderPass(ctx, now.UTC())
			}
		}
	}
}

func (h *Handler) runInProgressReminderPass(ctx context.Context, now time.Time) {
	store := h.storesView().inProgressReminderStore
	ok := store != nil
	if !ok {
		return
	}
	rows, err := store.ClaimStaleInProgressApplications(
		ctx,
		now,
		now.Add(-inProgressStaleAge),
		now.Add(-inProgressReminderCooldown),
		inProgressReminderMaxCount,
		inProgressReminderBatchCap,
	)
	if err != nil {
		slog.WarnContext(ctx, "jobs: in-progress reminder claim failed", "error", err)
		return
	}
	for start := 0; start < len(rows); {
		if ctx.Err() != nil {
			releaseInProgressClaims(ctx, store, rows[start:])
			return
		}
		end := start + 1
		for end < len(rows) && rows[end].ProfileID == rows[start].ProfileID {
			end++
		}
		h.deliverInProgressDigest(ctx, store, rows[start:end], now)
		start = end
	}
}

func (h *Handler) deliverInProgressDigest(ctx context.Context, store inProgressReminderStore, items []inProgressReminderRow, now time.Time) {
	if len(items) == 0 {
		return
	}
	profileID := items[0].ProfileID
	subject, body := inProgressDigestText(items, now)
	delivered := false

	var appIDPtr *string
	if len(items) == 1 && items[0].ApplicationID != "" {
		appID := items[0].ApplicationID
		appIDPtr = &appID
	}
	if _, err := h.repo.CreateNotification(ctx, profileID, inProgressReminderEvent, subject, body, nil, appIDPtr); err != nil {
		slog.WarnContext(ctx, "jobs: in-progress in-app notification failed", "profile", profileID, "error", err)
	} else {
		delivered = true
	}

	if enqueuer := h.storesView().notificationEmailEnqueuer; enqueuer != nil {
		dayKey := now.UTC().Format("2006-01-02")
		digestSubject := "Finish your in-progress applications in Linear Jobs"
		queued, err := enqueuer.EnqueueNotificationEmail(ctx, notify.Params{
			ProfileID:     profileID,
			Workspace:     notify.WorkspaceCandidate,
			Event:         inProgressReminderEvent,
			DedupeKey:     "in-progress-reminder:" + profileID + ":" + dayKey + ":" + items[0].ApplicationID,
			DigestKey:     "in-progress-reminder:" + profileID + ":" + dayKey,
			DigestSubject: digestSubject,
			Subject:       subject,
			Body:          body,
		})
		if err != nil {
			slog.WarnContext(ctx, "jobs: in-progress email reminder enqueue failed", "profile", profileID, "error", err)
		} else if queued {
			delivered = true
		}
	}

	if !delivered {
		releaseInProgressClaims(ctx, store, items)
	}
}

func releaseInProgressClaims(ctx context.Context, store inProgressReminderStore, items []inProgressReminderRow) {
	ids := make([]string, len(items))
	for i, item := range items {
		ids[i] = item.ApplicationID
	}
	releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	if err := store.ReleaseInProgressReminderClaim(releaseCtx, ids, items); err != nil {
		slog.WarnContext(ctx, "jobs: in-progress reminder release failed", "profile", items[0].ProfileID, "error", err)
	}
}

func inProgressDigestText(items []inProgressReminderRow, now time.Time) (string, string) {
	subject := "Complete your in-progress application in Linear Jobs"
	if len(items) > 1 {
		subject = fmt.Sprintf("Finish %d in-progress applications in Linear Jobs", len(items))
	} else if title := strings.TrimSpace(items[0].JobTitle); title != "" {
		subject = "Finish applying: " + clampLen(title, 100)
	}
	var b strings.Builder
	b.WriteString("You started these applications and haven't marked them applied yet:\n")
	for i, item := range items {
		if i == inProgressDigestMaxLines {
			fmt.Fprintf(&b, "- and %d more in your pipeline\n", len(items)-i)
			break
		}
		role := firstNonBlank(item.JobTitle, "Role")
		if item.JobCompany != "" {
			role = fmt.Sprintf("%s at %s", role, item.JobCompany)
		}
		days := max(1, int(now.Sub(item.StartedAt).Hours()/24.0))
		dayLabel := "days"
		if days == 1 {
			dayLabel = "day"
		}
		fmt.Fprintf(&b, "- %s (in progress for %d %s)\n", clampLen(role, 160), days, dayLabel)
	}
	b.WriteString("\nOpen Linear Jobs to finish applying, mark them applied, or update their status.")
	return subject, b.String()
}
