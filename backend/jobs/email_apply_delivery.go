package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/mail"

	"github.com/LinearBits/linear-job/access"
)

const (
	emailApplyPollInterval = 15 * time.Second
	emailApplyBatchLimit   = 25
)

var errEmailApplyPending = errors.New("application email delivery is pending and will retry safely")
var errEmailApplyNeedsReview = errors.New("application email delivery needs review; automatic resend stopped to prevent a duplicate")

type emailApplyReviewRequiredError struct{ OperationID string }

func (e *emailApplyReviewRequiredError) Error() string { return errEmailApplyNeedsReview.Error() }
func (e *emailApplyReviewRequiredError) Unwrap() error { return errEmailApplyNeedsReview }

// RunEmailApplyWorker delivers queued apply-by-email operations, skipping
// passes while enabled is off.
func (h *Handler) RunEmailApplyWorker(ctx context.Context, enabled access.Switch) {
	if h == nil || h.repo == nil || h.mail == nil || !h.mail.Available() {
		return
	}
	if enabled.On(ctx) {
		h.runEmailApplyPass(ctx, time.Now)
	}
	ticker := time.NewTicker(emailApplyPollInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if enabled.On(ctx) {
				h.runEmailApplyPass(ctx, time.Now)
			}
		}
	}
}

func (h *Handler) runEmailApplyPass(ctx context.Context, now func() time.Time) {
	h.drainPacedEmailRuns(ctx)
	for i := 0; i < emailApplyBatchLimit; i++ {
		op, err := h.repo.ClaimEmailApply(ctx)
		if err != nil {
			slog.WarnContext(ctx, "jobs: email apply claim failed", "error", err)
			return
		}
		if op == nil {
			return
		}
		if op.State == "needs_review" {
			slog.ErrorContext(ctx, "jobs: email apply automatic retry window expired", "operation", op.ID, "application", op.ApplicationID)
			continue
		}
		if err := h.deliverEmailApplyOperation(ctx, *op, now); err != nil {
			slog.WarnContext(ctx, "jobs: email apply delivery pending", "operation", op.ID, "application", op.ApplicationID, "error", err)
		}
	}
}

func (h *Handler) deliverEmailApplyOperation(ctx context.Context, op EmailApplyOperation, now func() time.Time) error {
	if op.State != "sent" {
		reason := emailApplyContentReviewReason(op)
		availabilityReason, err := h.applicationEligibilityReason(ctx, op.JobID, op.ProfileID)
		if err != nil {
			h.rescheduleEmailApply(ctx, op, now, err)
			return fmt.Errorf("%w: pre-send check: %w", errEmailApplyPending, err)
		}
		if availabilityReason != "" {
			reason = availabilityReason
		}
		if guard := h.storesView().emailApplySendGuardStore; guard != nil {
			guardReason, err := guard.EmailApplySendReviewReason(ctx, op)
			if err != nil {
				h.rescheduleEmailApply(ctx, op, now, err)
				return fmt.Errorf("%w: pre-send check: %w", errEmailApplyPending, err)
			}
			if guardReason != "" {
				reason = guardReason
			}
		}
		if reason != "" {
			quarantined, err := h.repo.QuarantineEmailApply(ctx, op, reason)
			if err != nil {
				return fmt.Errorf("%w: email review could not be recorded: %w", errEmailApplyPending, err)
			}
			if !quarantined {
				return fmt.Errorf("%w: email review lease changed", errEmailApplyPending)
			}
			return &emailApplyReviewRequiredError{OperationID: op.ID}
		}
		params := mail.SendParams{
			From:           op.FromAddress,
			To:             op.ToAddress,
			Subject:        op.Subject,
			HTML:           op.BodyHTML,
			Text:           op.BodyText,
			ReplyTo:        op.FromAddress,
			IdempotencyKey: op.IdempotencyKey,
		}
		if len(op.AttachmentContent) > 0 {
			params.Attachments = []mail.Attachment{{
				Filename: op.AttachmentFilename, ContentType: op.AttachmentContentType, Content: op.AttachmentContent,
			}}
		}
		result, err := h.mail.SendFrom(ctx, params)
		if err != nil {
			h.rescheduleEmailApply(ctx, op, now, err)
			return fmt.Errorf("%w: provider send: %w", errEmailApplyPending, err)
		}
		providerID := ""
		if result != nil {
			providerID = result.ProviderID
		}
		marked, err := h.repo.MarkEmailApplySent(ctx, op, providerID)
		if err != nil || !marked {
			if err == nil {
				err = fmt.Errorf("delivery lease changed")
			}
			h.rescheduleEmailApply(ctx, op, now, err)
			return fmt.Errorf("%w: provider accepted but confirmation is awaiting reconciliation", errEmailApplyPending)
		}
		op.State = "sent"
		if providerID == "" {
			providerID = "idempotency:" + op.IdempotencyKey
		}
		op.ProviderID = providerID
	}

	appID := op.ApplicationID
	jobID := op.JobID
	raw, _ := json.Marshal(map[string]any{"providerId": op.ProviderID, "to": op.ToAddress, "operationId": op.ID})
	if _, _, err := h.repo.AppendEmailMessage(
		ctx, op.ProfileID, &appID, &jobID, op.ToAddress, op.Subject, "outbound",
		op.ProviderID, op.FromAddress, []string{op.ToAddress}, op.BodyText, op.BodyHTML, raw,
	); err != nil {
		h.rescheduleEmailApply(ctx, op, now, err)
		return fmt.Errorf("%w: provider accepted; local mail record is awaiting reconciliation", errEmailApplyPending)
	}
	completed, err := h.repo.CompleteEmailApply(ctx, op)
	if err != nil || !completed {
		if err == nil {
			err = fmt.Errorf("finalization lease changed")
		}
		h.rescheduleEmailApply(ctx, op, now, err)
		return fmt.Errorf("%w: provider accepted; local finalization is awaiting reconciliation", errEmailApplyPending)
	}
	return nil
}

func emailApplyContentReviewReason(op EmailApplyOperation) string {
	if mail.IsLegacyApplyAddress(op.FromAddress) {
		return "prepared email uses a retired apply address; review provider delivery before preparing a new application from your careers address"
	}
	if strings.Contains(op.BodyText, "\nScreening answers:\n") || strings.Contains(op.BodyHTML, "Screening answers:") {
		return "prepared email includes unsolicited saved screening answers; no send attempted"
	}
	if hasUnresolvedTemplateFields(op.BodyText) || hasUnresolvedTemplateFields(op.BodyHTML) {
		return "prepared email has unfinished template fields; no send attempted"
	}
	return ""
}

func (h *Handler) rescheduleEmailApply(ctx context.Context, op EmailApplyOperation, now func() time.Time, deliveryErr error) {
	next := now().UTC().Add(emailApplyRetryDelay(op.Attempts))
	if ok, err := h.repo.RescheduleEmailApply(ctx, op, next, deliveryErr.Error()); err != nil || !ok {
		slog.WarnContext(ctx, "jobs: email apply reschedule failed", "operation", op.ID, "application", op.ApplicationID, "error", err)
	}
}

func emailApplyRetryDelay(attempt int) time.Duration {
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
