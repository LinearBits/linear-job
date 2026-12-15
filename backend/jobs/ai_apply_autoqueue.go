package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// handleAIApplyAutopick scores open jobs against the candidate's résumé and
// preferences now and queues the best matches for AI Apply.
func (h *Handler) handleAIApplyAutopick(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.aiApplyStore(w)
	if !ok {
		return
	}
	if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if !ensureAIApplyEnabledOrErr(w, ctx, store, p.ID) {
		return
	}
	matched, outcome, err := runAIApplyMatching(ctx, h, p.ID, true)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "matching failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"matched": matched, "queued": outcome.Queued, "sentByEmail": outcome.SentByEmail,
		"alreadyOpen": outcome.AlreadyOpen, "creditLimited": outcome.CreditLimited,
	})
}

// runAIApplyMatching runs the recommendation pass for one profile and, when
// force is set or the profile is in automatic mode, queues the matches.
func runAIApplyMatching(ctx context.Context, h *Handler, profileID string, force bool) (int, aiApplyAutoQueueResult, error) {
	matched, _, picks, err := runAutopilotMatches(ctx, h, profileID)
	if err != nil || len(picks) == 0 {
		return matched, aiApplyAutoQueueResult{}, err
	}
	return matched, h.queueAutoMatchPicks(ctx, profileID, picks, force), nil
}

type aiApplyAutoQueueResult struct {
	Queued        int
	SentByEmail   int
	AlreadyOpen   int
	CreditLimited bool
}

// queueAutoMatchPicks queues matched applications when the candidate chose
// automatic mode, the high-fit ones in hybrid mode, or every one when asked
// to now (force). Errors are logged per application.
func (h *Handler) queueAutoMatchPicks(ctx context.Context, profileID string, picks []autopilotPick, force bool) aiApplyAutoQueueResult {
	store, ok := h.repo.(aiApplyStore)
	if !ok || len(picks) == 0 {
		return aiApplyAutoQueueResult{}
	}
	// A pause made while the pass was matching stops the queueing too; only
	// the candidate's own "queue these" (force) goes ahead.
	if !force && h.autopilotPausedPersisted(ctx, profileID) {
		return aiApplyAutoQueueResult{}
	}
	settings, err := store.GetAIApplySettings(ctx, profileID)
	if err != nil || !settings.Enabled {
		return aiApplyAutoQueueResult{}
	}
	appIDs := make([]string, 0, len(picks))
	for _, pick := range picks {
		if force || autoQueuesScore(settings, pick.Score) {
			appIDs = append(appIDs, pick.AppID)
		}
	}
	if len(appIDs) == 0 {
		return aiApplyAutoQueueResult{}
	}
	p, err := h.profileByID(ctx, profileID)
	if err != nil {
		slog.Warn("jobs: AI Apply auto-queue profile lookup failed", "profile", profileID, "error", err)
		return aiApplyAutoQueueResult{}
	}
	if !h.hasEntitlement(ctx, p, jobcontract.FlagAutoApply) {
		return aiApplyAutoQueueResult{}
	}
	outcome := aiApplyAutoQueueResult{}
	grant := aiApplyGrantCache{}
	origin := "auto"
	if settings.Mode == "hybrid" {
		origin = "hybrid"
	}
	for _, appID := range appIDs {
		run, created, skip, err := h.queueAIApplyForApplicationWithOptions(ctx, store, p, appID, origin, &grant, aiApplyQueueOptions{})
		if err != nil {
			slog.Warn("jobs: AI Apply auto-queue failed", "profile", profileID, "application", appID, "error", err)
			continue
		}
		if skip != nil {
			if skip.Reason == noApplicationCreditsMessage || skip.Reason == aiApplyQueueFullMessage {
				outcome.CreditLimited = true
				break
			}
			continue
		}
		if !created && run.ID != "" {
			outcome.AlreadyOpen++
		} else if created && run.ID != "" {
			outcome.Queued++
			if run.Channel == "email" && run.Status == aiRunSubmitted {
				outcome.SentByEmail++
			}
		}
	}
	if outcome.Queued > 0 {
		parts := []string{}
		if browser := outcome.Queued - outcome.SentByEmail; browser > 0 {
			parts = append(parts, fmt.Sprintf("%d application%s queued for your browser runner", browser, pluralSuffix(browser)))
		}
		if outcome.SentByEmail > 0 {
			parts = append(parts, fmt.Sprintf("%d email application%s sent from your apply address", outcome.SentByEmail, pluralSuffix(outcome.SentByEmail)))
		}
		title := fmt.Sprintf("AI Apply: %d new application%s", outcome.Queued, pluralSuffix(outcome.Queued))
		if _, err := h.repo.CreateNotification(ctx, profileID, "ai_apply", title, strings.Join(parts, "; ")+". Check AI Apply for progress.", nil, nil); err != nil {
			slog.Warn("jobs: AI Apply queue notification failed", "profile", profileID, "error", err)
		}
	}
	return outcome
}
