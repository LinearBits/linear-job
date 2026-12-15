package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// discordWebhookPathRe is Discord's webhook path, versioned (/api/v10/…) or not.
var discordWebhookPathRe = regexp.MustCompile(`^/api(?:/v\d+)?/webhooks/`)

// savedSearchWebhookFormat picks the body a webhook host accepts: Slack and
// Discord reject a message without their own text field. It goes by the
// URL's host, so a generic receiver whose path or query merely names one of
// them still gets the JSON payload.
func savedSearchWebhookFormat(webhookURL string) string {
	u, err := url.Parse(strings.TrimSpace(webhookURL))
	if err != nil {
		return "json"
	}
	host := strings.ToLower(u.Hostname())
	switch {
	case host == "hooks.slack.com":
		return "slack"
	case (host == "discord.com" || host == "discordapp.com" || strings.HasSuffix(host, ".discord.com")) &&
		discordWebhookPathRe.MatchString(u.Path):
		return "discord"
	default:
		return "json"
	}
}

// savedSearchWebhookText is the chat message: a heading and the top three roles.
func savedSearchWebhookText(heading string, jobs []JobSummary) string {
	top := jobs
	if len(top) > 3 {
		top = top[:3]
	}
	lines := make([]string, 0, len(top)+1)
	lines = append(lines, heading)
	for _, j := range top {
		lines = append(lines, fmt.Sprintf("• %s — %s (%s)", j.Title, j.CompanyName, firstNonBlank(j.Location, "Remote/Flexible")))
	}
	return strings.Join(lines, "\n")
}

func buildSavedSearchWebhookTestPayload(search SavedSearch, jobs []JobSummary, total int64, format string) map[string]any {
	top := jobs
	if len(top) > 3 {
		top = top[:3]
	}
	summaryText := savedSearchWebhookText(fmt.Sprintf("*LinearBits Saved Search Test: %s* (%d matching active roles)", search.Name, total), jobs)

	switch strings.ToLower(strings.TrimSpace(format)) {
	case "slack":
		return map[string]any{
			"text": summaryText,
		}
	case "discord":
		return map[string]any{
			"content": summaryText,
		}
	default:
		return map[string]any{
			"event":      "saved_search.test",
			"searchId":   search.ID,
			"searchName": search.Name,
			"count":      total,
			"text":       summaryText,
			"jobs":       top,
			"sentAt":     time.Now().UTC(),
		}
	}
}

func (h *Handler) handleTestSavedSearchWebhook(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	ssStore, ok := h.savedSearchStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid saved search id")
		return
	}
	target, err := ssStore.GetSavedSearch(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "saved search lookup failed")
		return
	}
	if target == nil {
		httputil.WriteErr(w, http.StatusNotFound, "saved search not found")
		return
	}

	var body struct {
		WebhookURL string `json:"webhookUrl"`
		Format     string `json:"format"` // slack | discord | json
		DryRun     bool   `json:"dryRun"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}

	webhookURL := strings.TrimSpace(body.WebhookURL)
	if webhookURL == "" {
		if dStore, ok := h.discoveryStore(); ok {
			if existing, err := dStore.GetSavedSearchWebhook(ctx, target.ID); err == nil {
				webhookURL = strings.TrimSpace(existing)
			}
		}
	}

	_, filter, err := normalizeSavedFilter(target.Filter)
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid stored filter")
		return
	}
	jf := filter.toJobFilter(target.ResumeID, target.MatchFloor, 5)
	jf.MutedBy = p.ID
	jf.ViewerProfileID = p.ID
	page, err := h.repo.ListJobs(ctx, jf)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "preview query failed")
		return
	}

	format := strings.TrimSpace(body.Format)
	if format == "" {
		format = savedSearchWebhookFormat(webhookURL)
	}
	payload := buildSavedSearchWebhookTestPayload(*target, page.Jobs, page.Total, format)

	if body.DryRun || webhookURL == "" {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{
			"delivered":   false,
			"previewOnly": true,
			"format":      format,
			"matchCount":  page.Total,
			"payload":     payload,
		})
		return
	}

	if err := validatePublicHTTPURL(webhookURL, true); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "webhookUrl must be a valid public https URL")
		return
	}

	raw, err := json.Marshal(payload)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "marshal failed")
		return
	}
	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, webhookURL, bytes.NewReader(raw))
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid webhookUrl")
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "LinearBits-Jobs-Webhook/1.0")
	resp, err := ssrfSafeHTTPClient().Do(req)
	if err != nil {
		slog.Warn("jobs: saved-search test webhook delivery failed", "search", target.ID, "error", err)
		httputil.WriteJSON(w, http.StatusBadGateway, map[string]any{
			"delivered":  false,
			"error":      "webhook endpoint did not respond",
			"format":     format,
			"matchCount": page.Total,
			"payload":    payload,
		})
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()

	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"delivered":  resp.StatusCode >= 200 && resp.StatusCode < 300,
		"statusCode": resp.StatusCode,
		"format":     format,
		"matchCount": page.Total,
		"payload":    payload,
	})
}
