package jobs

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"syscall"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/netguard"
)

func (h *Handler) handleUpdateSavedSearchFeed(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	var body struct {
		EnableFeed  bool `json:"enableFeed"`
		RotateToken bool `json:"rotateToken"`
		// nil (key omitted) keeps the stored webhook; "" clears it.
		WebhookURL *string `json:"webhookUrl"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	// A feed URL or webhook keeps publishing the member's matches after the
	// impersonation ends; turning either off stays allowed.
	newWebhook := body.WebhookURL != nil && strings.TrimSpace(*body.WebhookURL) != ""
	if (body.EnableFeed || body.RotateToken || newWebhook) && h.refuseCredentialWhileImpersonating(w, r) {
		return
	}
	var webhookURL string
	if body.WebhookURL == nil {
		existing, err := store.GetSavedSearchWebhook(r.Context(), id)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		webhookURL = existing
	} else {
		webhookURL = strings.TrimSpace(*body.WebhookURL)
		if webhookURL != "" {
			if err := validatePublicHTTPURL(webhookURL, true); err != nil {
				httputil.WriteErr(w, http.StatusBadRequest, err.Error())
				return
			}
		}
	}
	token := ""
	if body.EnableFeed || body.RotateToken {
		var err error
		token, err = randomHexToken(24)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "token generation failed")
			return
		}
	}
	// Saving with the feed on keeps its current URL unless the caller rotates.
	keepExisting := body.EnableFeed && !body.RotateToken
	cfg, found, err := store.UpdateSavedSearchFeedSettings(r.Context(), id, p.ID, token, webhookURL, keepExisting)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "saved search not found")
		return
	}
	cfg.JSONFeed, cfg.RSSFeed = savedSearchFeedURLs(cfg.FeedToken)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"feed": cfg})
}

type rssFeedXML struct {
	XMLName xml.Name      `xml:"rss"`
	Version string        `xml:"version,attr"`
	Channel rssChannelXML `xml:"channel"`
}

type rssChannelXML struct {
	Title       string       `xml:"title"`
	Link        string       `xml:"link"`
	Description string       `xml:"description"`
	Items       []rssItemXML `xml:"item"`
}

type rssItemXML struct {
	Title       string `xml:"title"`
	Link        string `xml:"link"`
	GUID        string `xml:"guid"`
	PubDate     string `xml:"pubDate,omitempty"`
	Description string `xml:"description"`
}

func (h *Handler) handlePublicSavedSearchFeed(w http.ResponseWriter, r *http.Request) {
	store, ok := h.discoveryStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	raw := strings.TrimSpace(r.PathValue("feed"))
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	token := raw
	switch {
	case strings.HasSuffix(raw, ".rss"):
		token = strings.TrimSuffix(raw, ".rss")
		format = "rss"
	case strings.HasSuffix(raw, ".json"):
		token = strings.TrimSuffix(raw, ".json")
		format = "json"
	}
	if format == "" {
		format = "json"
	}
	if len(token) < 16 || len(token) > 128 {
		httputil.WriteErr(w, http.StatusNotFound, "feed not found")
		return
	}
	ss, err := store.GetSavedSearchByFeedToken(r.Context(), token)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if ss == nil {
		httputil.WriteErr(w, http.StatusNotFound, "feed not found")
		return
	}
	if p, err := h.profileByID(r.Context(), ss.ProfileID); err != nil || !h.connectorAllowed(r.Context(), p) {
		httputil.WriteErr(w, http.StatusNotFound, "feed not found")
		return
	}
	_, filter, err := normalizeSavedFilter(ss.Filter)
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid stored filter")
		return
	}
	jf := h.savedSearchJobFilter(r.Context(), ss.ProfileID, filter, ss.ResumeID, ss.MatchFloor, 50)
	jf.MutedBy = ss.ProfileID
	// Feed readers poll this public route on a timer and read only the jobs
	// (RSS) or the jobs and total (JSON); facets and role counts were a dozen
	// catalog aggregates thrown away on every poll.
	if format == "rss" {
		jf.SkipAggregates = true
	} else {
		jf.CountOnly = true
	}
	page, err := h.repo.ListJobs(r.Context(), jf)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if format == "rss" {
		// RSS readers need absolute links; a bare "/jobs/search" resolves nowhere.
		base := appBaseURL(r)
		items := make([]rssItemXML, 0, len(page.Jobs))
		for _, j := range page.Jobs {
			link := j.ApplyURL
			if link == "" {
				link = base + "/jobs/search?job=" + url.QueryEscape(j.ID)
			}
			pub := ""
			if j.PostedAt != nil {
				pub = j.PostedAt.UTC().Format(time.RFC1123Z)
			} else if !j.FirstSeenAt.IsZero() {
				pub = j.FirstSeenAt.UTC().Format(time.RFC1123Z)
			}
			desc := fmt.Sprintf("%s · %s · %s", j.CompanyName, j.Location, j.WorkMode)
			items = append(items, rssItemXML{
				Title:       j.Title + " — " + j.CompanyName,
				Link:        link,
				GUID:        j.ID,
				PubDate:     pub,
				Description: desc,
			})
		}
		feed := rssFeedXML{
			Version: "2.0",
			Channel: rssChannelXML{
				Title:       "LinearBits Jobs: " + ss.Name,
				Link:        base + "/jobs/search?savedSearch=" + url.QueryEscape(ss.SearchID),
				Description: "Saved search feed for " + ss.Name,
				Items:       items,
			},
		}
		payload, err := xml.MarshalIndent(feed, "", "  ")
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "marshal failed")
			return
		}
		w.Header().Set("Content-Type", "application/rss+xml; charset=utf-8")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(xml.Header))
		_, _ = w.Write(payload)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"search": ss.Name,
		"total":  page.Total,
		"jobs":   page.Jobs,
	})
}

// deliverSavedSearchWebhook posts newly matched jobs to a user-configured HTTPS
// webhook using an SSRF-safe dialer. Best-effort with a strict 5s timeout.
func (h *Handler) deliverSavedSearchWebhook(ctx context.Context, ss SavedSearch, jobs []JobSummary) {
	store, ok := h.discoveryStore()
	if !ok || len(jobs) == 0 {
		return
	}
	if p, err := h.profileByID(ctx, ss.ProfileID); err != nil || !h.connectorAllowed(ctx, p) {
		return
	}
	webhookURL, err := store.GetSavedSearchWebhook(ctx, ss.ID)
	if err != nil || strings.TrimSpace(webhookURL) == "" {
		return
	}
	if err := validatePublicHTTPURL(webhookURL, true); err != nil {
		slog.Warn("jobs: blocked unsafe saved-search webhook url", "search", ss.ID, "error", err)
		return
	}
	capped := jobs
	if len(capped) > 25 {
		capped = capped[:25]
	}
	payload := map[string]any{
		"event":      "saved_search.matches",
		"searchId":   ss.ID,
		"searchName": ss.Name,
		"count":      len(jobs),
		"jobs":       capped,
		"sentAt":     time.Now().UTC(),
	}
	switch savedSearchWebhookFormat(webhookURL) {
	case "slack":
		payload = map[string]any{"text": savedSearchWebhookChatText(ss, jobs)}
	case "discord":
		payload = map[string]any{"content": savedSearchWebhookChatText(ss, jobs)}
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		return
	}
	reqCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, webhookURL, bytes.NewReader(bodyBytes))
	if err != nil {
		return
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("User-Agent", "LinearBits-Jobs-Webhook/1.0")
	resp, err := ssrfSafeHTTPClient().Do(req)
	if err != nil {
		slog.Warn("jobs: saved-search webhook delivery failed", "search", ss.ID, "error", err)
		return
	}
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	_ = resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		slog.Warn("jobs: saved-search webhook rejected delivery", "search", ss.ID, "status", resp.StatusCode)
	}
}

func savedSearchWebhookChatText(ss SavedSearch, jobs []JobSummary) string {
	return savedSearchWebhookText(fmt.Sprintf("*LinearBits Saved Search: %s* (%d new matching roles)", ss.Name, len(jobs)), jobs)
}

func randomHexToken(nBytes int) (string, error) {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

func isPublicIPAddr(ip net.IP) bool {
	return netguard.IsPublicIP(ip)
}

var errUnsafePublicURL = errors.New("url host resolves to a private or disallowed address")

func validatePublicHTTPURL(raw string, requireHTTPS bool) error {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || !u.IsAbs() {
		return errors.New("valid absolute url required")
	}
	scheme := strings.ToLower(u.Scheme)
	if requireHTTPS && scheme != "https" {
		return errors.New("webhook url must use https")
	}
	if scheme != "https" && scheme != "http" {
		return errors.New("url must use http or https")
	}
	host := strings.TrimSpace(u.Hostname())
	if host == "" || strings.EqualFold(host, "localhost") || strings.HasSuffix(strings.ToLower(host), ".local") || strings.HasSuffix(strings.ToLower(host), ".internal") {
		return errUnsafePublicURL
	}
	if ip := net.ParseIP(host); ip != nil && !isPublicIPAddr(ip) {
		return errUnsafePublicURL
	}
	ips, err := net.LookupIP(host)
	if err == nil && len(ips) > 0 {
		for _, ip := range ips {
			if !isPublicIPAddr(ip) {
				return errUnsafePublicURL
			}
		}
	}
	return nil
}

var sharedSSRFSafeHTTPClient = newSSRFSafeHTTPClient()

func ssrfSafeHTTPClient() *http.Client {
	return sharedSSRFSafeHTTPClient
}

func newSSRFSafeHTTPClient() *http.Client {
	dialer := &net.Dialer{
		Timeout: 4 * time.Second,
		Control: func(network, address string, c syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return errUnsafePublicURL
			}
			ip := net.ParseIP(host)
			if !isPublicIPAddr(ip) {
				return errUnsafePublicURL
			}
			return nil
		},
	}
	return &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			DialContext:         dialer.DialContext,
			MaxIdleConns:        64,
			IdleConnTimeout:     30 * time.Second,
			TLSHandshakeTimeout: 4 * time.Second,
		},
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			return validatePublicHTTPURL(req.URL.String(), true)
		},
	}
}
