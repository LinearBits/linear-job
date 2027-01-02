package mailinbound

import (
	"context"
	"fmt"
	"log/slog"
	"net/mail"
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/telemetry"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/applymail"
)

const (
	forwardPollInterval = 30 * time.Second
	forwardBatchLimit   = 50
	maxForwardBodyRunes = 100_000
	maxForwardAttempts  = 12
)

type emailForwardStore interface {
	ClaimEmailForward(context.Context) (*applymail.EmailForward, error)
	MarkEmailForwardDelivered(context.Context, applymail.EmailForward, string) (bool, error)
	RescheduleEmailForward(context.Context, applymail.EmailForward, time.Time, string) (bool, error)
}

type emailForwardSender interface {
	SendFrom(context.Context, sharedmail.SendParams) (*sharedmail.SendResult, error)
}

// RunForwardWorker delivers durable personal-email copies until ctx is
// canceled, skipping passes while enabled is off.
func (h *Handler) RunForwardWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil || h.mail == nil {
		return
	}
	telemetry.Event(ctx, "worker.mail_forward.lifecycle", "state", "started")
	slog.InfoContext(ctx, "mailinbound: personal forward worker started")
	if enabled.On(ctx) {
		h.runForwardPass(ctx)
	}
	ticker := time.NewTicker(forwardPollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			telemetry.Event(ctx, "worker.mail_forward.lifecycle", "state", "stopped")
			slog.InfoContext(ctx, "mailinbound: personal forward worker stopped")
			return
		case <-ticker.C:
			if enabled.On(ctx) {
				h.runForwardPass(ctx)
			}
		}
	}
}

func (h *Handler) runForwardPass(ctx context.Context) {
	runEmailForwardPass(ctx, h.repo, h.mail, time.Now)
}

func runEmailForwardPass(ctx context.Context, store emailForwardStore, sender emailForwardSender, now func() time.Time) {
	started := time.Now()
	claimed, delivered, failures := 0, 0, 0
	defer func() {
		if claimed == 0 && failures == 0 {
			return
		}
		outcome := "success"
		if failures > 0 {
			outcome = "partial_failure"
		}
		telemetry.Event(
			ctx, "worker.mail_forward.run",
			"outcome", outcome,
			"claimed", claimed,
			"delivered", delivered,
			"failures", failures,
			"durationMs", time.Since(started).Milliseconds(),
		)
	}()
	for i := 0; i < forwardBatchLimit; i++ {
		item, err := store.ClaimEmailForward(ctx)
		if err != nil {
			failures++
			telemetry.Failure(ctx, "mail.forward.delivery", err, "stage", "claim")
			slog.WarnContext(ctx, "mailinbound: forward claim failed", "error", err)
			return
		}
		if item == nil {
			return
		}
		claimed++

		providerID, err := deliverEmailForward(ctx, sender, *item)
		if err == nil {
			if ok, markErr := store.MarkEmailForwardDelivered(ctx, *item, providerID); markErr != nil || !ok {
				failures++
				telemetry.Failure(
					ctx, "mail.forward.delivery", markErr,
					"stage", "delivery_mark",
					"messageId", item.MessageID,
				)
				slog.WarnContext(ctx, "mailinbound: forward delivery mark failed", "messageId", item.MessageID, "error", markErr)
			} else {
				delivered++
				telemetry.Event(
					ctx, "mail.forward.delivery",
					"outcome", "success",
					"messageId", item.MessageID,
					"attempt", item.Attempts,
				)
			}
			continue
		}

		failures++
		deadLettered := item.Attempts >= maxForwardAttempts
		next := now().UTC().Add(emailForwardRetryDelay(item.Attempts))
		if deadLettered {
			// Terminal retry sentinel while DB ClaimJobtraceEmailForward also filters attempts < 12.
			next = time.Date(9999, 1, 1, 0, 0, 0, 0, time.UTC)
		}
		if ok, retryErr := store.RescheduleEmailForward(ctx, *item, next, err.Error()); retryErr != nil || !ok {
			slog.WarnContext(ctx, "mailinbound: forward retry schedule failed", "messageId", item.MessageID, "error", retryErr)
			continue
		}
		outcome := "retry_scheduled"
		if deadLettered {
			outcome = "dead_lettered"
		}
		telemetry.Failure(
			ctx, "mail.forward.delivery", err,
			"stage", "provider_send",
			"outcome", outcome,
			"messageId", item.MessageID,
			"attempt", item.Attempts,
		)
		slog.WarnContext(ctx, "mailinbound: personal forward failed", "messageId", item.MessageID, "attempt", item.Attempts, "outcome", outcome, "error", err)
	}
}

func deliverEmailForward(ctx context.Context, sender emailForwardSender, item applymail.EmailForward) (string, error) {
	to := strings.TrimSpace(strings.ToLower(item.ToAddress))
	parsed, err := mail.ParseAddress(to)
	if err != nil || !strings.EqualFold(strings.TrimSpace(parsed.Address), to) {
		return "", fmt.Errorf("invalid profile email")
	}
	// A copy addressed back into the apply domain would loop through the inbox.
	var domains []string
	if d, ok := sender.(interface{ InboundMailDomains() []string }); ok {
		domains = d.InboundMailDomains()
	} else if d, ok := sender.(interface{ ApplyMailDomain() string }); ok {
		domains = []string{d.ApplyMailDomain()}
	}
	toDomain := ""
	if at := strings.LastIndex(to, "@"); at > 0 {
		toDomain = normalizeMailDomain(to[at+1:])
	}
	for _, domain := range domains {
		if domain = normalizeMailDomain(domain); domain != "" && toDomain == domain {
			return "", fmt.Errorf("refusing to forward into the apply domain")
		}
	}

	subject := sanitizeForwardSubject(item.Subject)
	base := ""
	if s, ok := sender.(interface{ AppBaseURL() string }); ok {
		base = strings.TrimRight(strings.TrimSpace(s.AppBaseURL()), "/")
	}
	body := buildForwardBody(item, base)
	result, err := sender.SendFrom(ctx, sharedmail.SendParams{
		To:             to,
		Subject:        subject,
		Hero:           sharedmail.HeroJobs,
		Label:          "Career inbox",
		Text:           body,
		IdempotencyKey: fmt.Sprintf("linear-job-inbound-forward-%d", item.MessageID),
	})
	if err != nil {
		return "", err
	}
	if result == nil {
		return "", nil
	}
	return result.ProviderID, nil
}

func sanitizeForwardSubject(subject string) string {
	subject = applymail.OneLineHeader(subject)
	if subject == "" {
		subject = "New job application response"
	}
	subject = truncateRunes(subject, 240)
	return personalCopySubjectPrefix + " " + subject
}

// personalCopySubjectPrefix marks every personal copy this inbox sends.
const personalCopySubjectPrefix = "[LinearBits Jobs]"

// ownPersonalCopy reports whether an inbound mail is one of this inbox's own
// personal copies come back to it: a mailbox rule that forwards job mail to
// the apply address keeps the subject, and copying it out again would loop
// until the hourly flood cap, spending the shared send cap on every turn.
func ownPersonalCopy(subject string) bool {
	s := strings.TrimSpace(subject)
	for {
		lower := strings.ToLower(s)
		cut := ""
		for _, prefix := range []string{"fwd:", "fw:", "re:"} {
			if strings.HasPrefix(lower, prefix) {
				cut = prefix
				break
			}
		}
		if cut == "" {
			break
		}
		s = strings.TrimSpace(s[len(cut):])
	}
	return strings.HasPrefix(s, personalCopySubjectPrefix)
}

// buildForwardBody is the plain-text personal copy. With the app's base URL it
// links straight to the saved thread and to the apply-address settings.
func buildForwardBody(item applymail.EmailForward, base string) string {
	from := strings.TrimSpace(strings.NewReplacer("\r", " ", "\n", " ").Replace(item.FromAddress))
	body := strings.TrimSpace(item.BodyText)
	if body == "" {
		body = "This message did not include a plain-text body. Open the thread in LinearBits Jobs to view it."
	}
	body = truncateRunes(body, maxForwardBodyRunes)
	out := fmt.Sprintf("A response arrived at your LinearBits Jobs careers address.\n\nFrom: %s\nSubject: %s\n\n%s", from, strings.TrimSpace(item.Subject), body)
	if base == "" {
		return out + "\n\nOpen LinearBits Jobs → Pipeline → Inbox to view the saved thread."
	}
	return out + "\n\n--\nRead the saved thread: " + base + "/jobs/pipeline/inbox?thread=" + url.QueryEscape(item.ThreadID) +
		"\nCareer-address settings: " + base + "/jobs/apply/profile"
}

func truncateRunes(value string, limit int) string {
	if limit <= 0 || utf8.RuneCountInString(value) <= limit {
		return value
	}
	runes := []rune(value)
	return string(runes[:limit]) + "…"
}

func emailForwardRetryDelay(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	shift := attempt - 1
	if shift > 8 {
		shift = 8
	}
	delay := time.Minute * time.Duration(1<<shift)
	if delay > 6*time.Hour {
		return 6 * time.Hour
	}
	return delay
}
