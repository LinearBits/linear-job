package jobs

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"time"
)

const telegramSummaryReleaseTimeout = 5 * time.Second

func isPermanentTelegramDeliveryError(err error) bool {
	var response telegramHTTPError
	return errors.As(err, &response) &&
		response.status >= 400 &&
		response.status < 500 &&
		response.status != http.StatusTooManyRequests
}

func releaseTelegramClaims(ctx context.Context, store telegramStore, claims []telegramDue, now time.Time) {
	if len(claims) == 0 {
		return
	}
	releaseCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), telegramSummaryReleaseTimeout)
	defer cancel()
	for _, d := range claims {
		if err := store.ReleaseTelegramSummary(releaseCtx, d, now); err != nil {
			slog.WarnContext(ctx, "jobs: telegram summary retry could not be scheduled", "profile", d.ProfileID, "error", err)
		}
	}
}

func (h *Handler) processClaimedTelegramSummaries(
	ctx context.Context,
	bot *telegramBot,
	store telegramStore,
	due []telegramDue,
	now time.Time,
) {
	for i, d := range due {
		if ctx.Err() != nil {
			releaseTelegramClaims(ctx, store, due[i:], now)
			return
		}
		p, err := h.profileByID(ctx, d.ProfileID)
		if err != nil {
			slog.WarnContext(ctx, "jobs: telegram summary profile lookup failed", "profile", d.ProfileID, "error", err)
			if ctx.Err() != nil {
				releaseTelegramClaims(ctx, store, due[i:], now)
				return
			}
			releaseTelegramClaims(ctx, store, []telegramDue{d}, now)
			continue
		}
		if !h.connectorAllowed(ctx, p) {
			continue
		}
		if err := h.sendTelegramSummary(ctx, bot, d.ProfileID, d.ChatID); err != nil {
			slog.WarnContext(ctx, "jobs: telegram summary failed", "profile", d.ProfileID, "error", err)
			if !isPermanentTelegramDeliveryError(err) {
				if ctx.Err() != nil {
					releaseTelegramClaims(ctx, store, due[i:], now)
					return
				}
				releaseTelegramClaims(ctx, store, []telegramDue{d}, now)
				continue
			}
			if ctx.Err() != nil {
				releaseTelegramClaims(ctx, store, due[i+1:], now)
				return
			}
		}
	}
}
