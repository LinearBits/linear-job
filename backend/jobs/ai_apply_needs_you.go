package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/notify"
)

const (
	// needsYouDigestInterval spaces the "AI Apply needs you" email and
	// Telegram digests of one account.
	needsYouDigestInterval = 30 * time.Minute
	needsYouDigestAccounts = 200
	needsYouDigestLines    = 10
	// needsYouEvent is the notification-email event of the digest, on by
	// default and sent at once (notify.defaultEmailPreference).
	needsYouEvent = "ai_apply_needs_you"
)

// aiApplyNeedsYouStore is optional so handler fakes need not implement it.
type aiApplyNeedsYouStore interface {
	ClaimNeedsYouDigests(ctx context.Context, limit int) ([]needsYouRun, error)
}

type telegramLinkReader interface {
	GetTelegramLink(ctx context.Context, profileID string) (*TelegramLink, error)
}

// sendNeedsYouDigests emails, and sends on Telegram when linked, one digest
// per account of the runs that stopped to wait on the candidate since the
// last one, at most one per needsYouDigestInterval. The in-app notification
// each run already sent stays the immediate signal.
func (h *Handler) sendNeedsYouDigests(ctx context.Context) {
	store := h.storesView().aiApplyNeedsYouStore
	ok := store != nil
	if !ok {
		return
	}
	runs, err := store.ClaimNeedsYouDigests(ctx, needsYouDigestAccounts)
	if err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply needs-you digest claim failed", "error", err)
		return
	}
	// Claiming marks the runs announced, so the digests go out even when the
	// sweep is out of time or the server is shutting down.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), aiApplySweepTimeout)
	defer cancel()
	bot := telegramFromEnv()
	for start := 0; start < len(runs); {
		end := start + 1
		for end < len(runs) && runs[end].ProfileID == runs[start].ProfileID {
			end++
		}
		h.sendNeedsYouDigest(ctx, bot, runs[start:end])
		start = end
	}
}

func (h *Handler) sendNeedsYouDigest(ctx context.Context, bot *telegramBot, runs []needsYouRun) {
	profileID := runs[0].ProfileID
	subject, body := needsYouDigestText(runs)
	if enqueuer := h.storesView().notificationEmailEnqueuer; enqueuer != nil {
		if _, err := enqueuer.EnqueueNotificationEmail(ctx, notify.Params{
			ProfileID: profileID,
			Workspace: notify.WorkspaceCandidate,
			Event:     needsYouEvent,
			DedupeKey: "ai-apply-needs-you:" + runs[0].RunID + ":" + time.Now().UTC().Format("2006-01-02T15:04"),
			Subject:   subject,
			Body:      body,
		}); err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply needs-you email failed", "profile", profileID, "error", err)
		}
	}
	links := h.storesView().telegramLinkReader
	ok := links != nil
	if bot == nil || !ok {
		return
	}
	link, err := links.GetTelegramLink(ctx, profileID)
	if err != nil || link == nil || !link.Linked || link.chatID == 0 {
		return
	}
	if err := bot.send(ctx, link.chatID, subject+"\n\n"+body, nil); err != nil {
		slog.WarnContext(ctx, "jobs: AI Apply needs-you Telegram message failed", "profile", profileID, "error", err)
	}
}

// needsYouDigestText names each waiting application and what it waits on.
// Titles come from the candidate's own tracker; nothing here is mail text.
func needsYouDigestText(runs []needsYouRun) (string, string) {
	subject := "AI Apply needs you"
	if len(runs) == 1 {
		subject += ": " + clampLen(firstNonBlank(runs[0].JobTitle, "an application"), 120)
	} else {
		subject += fmt.Sprintf(" on %d applications", len(runs))
	}
	var b strings.Builder
	b.WriteString("AI Apply stopped and is waiting for you on:\n")
	for i, run := range runs {
		if i == needsYouDigestLines {
			fmt.Fprintf(&b, "- and %d more\n", len(runs)-i)
			break
		}
		role := firstNonBlank(run.JobTitle, "an application")
		if run.JobCompany != "" {
			role = role + " at " + run.JobCompany
		}
		fmt.Fprintf(&b, "- %s: %s\n", clampLen(role, 160), needsUserStepCopy([]AIApplyStep{{Step: run.LastStep}}, run.Reason))
	}
	b.WriteString("\nOpen AI Apply in Linear Jobs to finish them.")
	return subject, b.String()
}
