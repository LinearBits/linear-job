package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/egress"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/netguard"
)

const (
	urlPreviewTimeout   = 6 * time.Second
	urlPreviewMaxBytes  = 512 * 1024
	urlPreviewMaxHops   = 3
	urlPreviewRateLimit = 15
	urlPreviewRateWin   = time.Minute
	urlPreviewMaxDesc   = 800
	urlPreviewUserAgent = "LinearJobsPreview/1.0 (+https://linearbits.com/jobs)"
)

var (
	errURLPreviewBlocked = errors.New("that URL cannot be fetched")
	errURLPreviewType    = errors.New("that URL did not return an HTML page")

	jsonLDScriptRe = regexp.MustCompile(`(?is)<script[^>]+type=["']?application/ld\+json["']?[^>]*>(.*?)</script>`)
	metaTagRe      = regexp.MustCompile(`(?is)<meta\s+([^>]+)>`)
	attrPairRe     = regexp.MustCompile(`(?is)([a-zA-Z_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))`)
	htmlTitleRe    = regexp.MustCompile(`(?is)<title[^>]*>(.*?)</title>`)
	htmlTagStripRe = regexp.MustCompile(`(?is)<[^>]+>`)
)

type urlPreviewLimiter struct {
	mu      sync.Mutex
	buckets map[string][]time.Time
}

func (l *urlPreviewLimiter) allow(profileID string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.buckets == nil {
		l.buckets = make(map[string][]time.Time)
	}
	cutoff := now.Add(-urlPreviewRateWin)
	if len(l.buckets) > 2048 {
		for k, times := range l.buckets {
			if len(times) == 0 || times[len(times)-1].Before(cutoff) {
				delete(l.buckets, k)
			}
		}
	}
	kept := l.buckets[profileID][:0]
	for _, ts := range l.buckets[profileID] {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	if len(kept) >= urlPreviewRateLimit {
		l.buckets[profileID] = kept
		return false
	}
	l.buckets[profileID] = append(kept, now)
	return true
}

// URLPreviewResponse carries structured posting metadata extracted from one
// user-supplied job posting URL without storing the full third-party body.
type URLPreviewResponse struct {
	URL                string `json:"url"`
	CanonicalURL       string `json:"canonicalUrl,omitempty"`
	Source             string `json:"source"`
	Title              string `json:"title,omitempty"`
	Company            string `json:"company,omitempty"`
	Location           string `json:"location,omitempty"`
	WorkMode           string `json:"workMode,omitempty"`
	EmploymentType     string `json:"employmentType,omitempty"`
	SalaryMin          *int   `json:"salaryMin,omitempty"`
	SalaryMax          *int   `json:"salaryMax,omitempty"`
	SalaryCurrency     string `json:"salaryCurrency,omitempty"`
	PostedAt           string `json:"postedAt,omitempty"`
	DescriptionExcerpt string `json:"descriptionExcerpt,omitempty"`
}

func validatePreviewURL(raw string) (*url.URL, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || len(trimmed) > 2000 {
		return nil, errURLPreviewBlocked
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return nil, errURLPreviewBlocked
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "https" && scheme != "http" {
		return nil, errURLPreviewBlocked
	}
	if u.User != nil {
		return nil, errURLPreviewBlocked
	}
	port := u.Port()
	if port != "" && port != "80" && port != "443" {
		return nil, errURLPreviewBlocked
	}
	host := strings.ToLower(strings.TrimSuffix(u.Hostname(), "."))
	if !isPublicApplyHost(host) {
		return nil, errURLPreviewBlocked
	}
	u.Fragment = ""
	return u, nil
}

func resolvePublicIP(ctx context.Context, resolver *net.Resolver, host string) (netip.Addr, error) {
	if addr, err := netip.ParseAddr(host); err == nil {
		addr = addr.Unmap()
		if netguard.IsBlockedAddr(addr) {
			return netip.Addr{}, errURLPreviewBlocked
		}
		return addr, nil
	}
	addrs, err := resolver.LookupNetIP(ctx, "ip", host)
	if err != nil || len(addrs) == 0 {
		return netip.Addr{}, errURLPreviewBlocked
	}
	for _, raw := range addrs {
		addr := raw.Unmap()
		if netguard.IsBlockedAddr(addr) {
			// Refuse mixed public/private DNS answers to block rebinding tricks.
			return netip.Addr{}, errURLPreviewBlocked
		}
	}
	return addrs[0].Unmap(), nil
}

var defaultURLPreviewClient = newURLPreviewClient(nil)

func newURLPreviewClient(resolver *net.Resolver) *http.Client {
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	dialer := &net.Dialer{Timeout: 4 * time.Second, KeepAlive: 30 * time.Second}
	transport := &http.Transport{
		TLSHandshakeTimeout:   4 * time.Second,
		ResponseHeaderTimeout: 5 * time.Second,
		IdleConnTimeout:       60 * time.Second,
		MaxIdleConnsPerHost:   16,
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			host, port, err := net.SplitHostPort(address)
			if err != nil {
				return nil, errURLPreviewBlocked
			}
			host = strings.ToLower(strings.TrimSuffix(host, "."))
			if !isPublicApplyHost(host) {
				return nil, errURLPreviewBlocked
			}
			ip, err := resolvePublicIP(ctx, resolver, host)
			if err != nil {
				return nil, err
			}
			// Dial the validated literal IP directly so DNS cannot rebind between
			// check and connect.
			return dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		},
	}
	client := egress.NewClient(egress.Options{
		Name:      "url_preview",
		Timeout:   urlPreviewTimeout,
		Transport: transport,
	})
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= urlPreviewMaxHops {
			return errors.New("too many redirects")
		}
		if _, err := validatePreviewURL(req.URL.String()); err != nil {
			return err
		}
		req.Header.Set("User-Agent", urlPreviewUserAgent)
		return nil
	}
	return client
}

func (h *Handler) handleURLPreview(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	var body struct {
		URL string `json:"url"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	parsed, err := validatePreviewURL(body.URL)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter a valid public http(s) job posting URL.")
		return
	}
	h.bgMu.Lock()
	if h.urlPreviews == nil {
		h.urlPreviews = &urlPreviewLimiter{}
	}
	limiter := h.urlPreviews
	h.bgMu.Unlock()
	if !limiter.allow(p.ID, time.Now().UTC()) {
		w.Header().Set("Retry-After", "60")
		httputil.WriteErrForRequest(w, r, http.StatusTooManyRequests, "", "Too many link previews right now. Wait a moment and try again.")
		return
	}
	client := h.urlPreviewClient
	if client == nil {
		client = defaultURLPreviewClient
	}
	preview, err := fetchURLPreview(r.Context(), client, parsed)
	if err != nil {
		switch {
		case errors.Is(err, errURLPreviewBlocked):
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "That link cannot be previewed.")
		case errors.Is(err, errURLPreviewType):
			httputil.WriteErrForRequest(w, r, http.StatusUnprocessableEntity, "", "That link did not return an HTML job posting.")
		default:
			httputil.WriteErrForRequest(w, r, http.StatusBadGateway, "", "Could not load details from that link. You can still enter them by hand.")
		}
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, preview)
}

func fetchURLPreview(ctx context.Context, client *http.Client, target *url.URL) (URLPreviewResponse, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target.String(), nil)
	if err != nil {
		return URLPreviewResponse{}, errURLPreviewBlocked
	}
	req.Header.Set("User-Agent", urlPreviewUserAgent)
	req.Header.Set("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
	resp, err := client.Do(req)
	if err != nil {
		return URLPreviewResponse{}, err
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return URLPreviewResponse{}, fmt.Errorf("upstream status %d", resp.StatusCode)
	}
	ct := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
	if ct != "" && ct != "text/html" && ct != "application/xhtml+xml" {
		return URLPreviewResponse{}, errURLPreviewType
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, urlPreviewMaxBytes))
	if err != nil {
		return URLPreviewResponse{}, err
	}
	finalURL := target.String()
	if resp.Request != nil && resp.Request.URL != nil {
		finalURL = resp.Request.URL.String()
	}
	return parseJobPreviewHTML(string(data), finalURL), nil
}

func parseJobPreviewHTML(rawHTML, finalURL string) URLPreviewResponse {
	out := URLPreviewResponse{
		URL:    finalURL,
		Source: "meta",
	}
	for _, match := range jsonLDScriptRe.FindAllStringSubmatch(rawHTML, -1) {
		if len(match) < 2 {
			continue
		}
		payload := strings.TrimSpace(html.UnescapeString(match[1]))
		if payload == "" {
			continue
		}
		var node any
		if err := json.Unmarshal([]byte(payload), &node); err != nil {
			continue
		}
		if jp := findJobPostingNode(node); jp != nil {
			applyJobPostingLD(&out, jp)
			out.Source = "jsonld"
			break
		}
	}
	meta := parseMetaTags(rawHTML)
	if out.Title == "" {
		out.Title = firstNonBlank(meta["og:title"], meta["twitter:title"], extractHTMLTitle(rawHTML))
	}
	if out.Company == "" {
		out.Company = firstNonBlank(meta["og:site_name"], meta["twitter:site"])
	}
	if out.DescriptionExcerpt == "" {
		out.DescriptionExcerpt = cleanExcerpt(firstNonBlank(meta["og:description"], meta["description"], meta["twitter:description"]))
	}
	if out.CanonicalURL == "" {
		out.CanonicalURL = strings.TrimSpace(meta["og:url"])
	}
	out.Title = clampLen(cleanInlineText(out.Title), 180)
	out.Company = clampLen(cleanInlineText(out.Company), 140)
	out.Location = clampLen(cleanInlineText(out.Location), 160)
	out.EmploymentType = clampLen(cleanInlineText(out.EmploymentType), 80)
	return out
}

func findJobPostingNode(v any) map[string]any {
	switch t := v.(type) {
	case map[string]any:
		if hasType(t["@type"], "JobPosting") {
			return t
		}
		if graph, ok := t["@graph"]; ok {
			if found := findJobPostingNode(graph); found != nil {
				return found
			}
		}
	case []any:
		for _, item := range t {
			if found := findJobPostingNode(item); found != nil {
				return found
			}
		}
	}
	return nil
}

func hasType(raw any, want string) bool {
	switch t := raw.(type) {
	case string:
		return strings.EqualFold(strings.TrimSpace(t), want)
	case []any:
		for _, item := range t {
			if s, ok := item.(string); ok && strings.EqualFold(strings.TrimSpace(s), want) {
				return true
			}
		}
	}
	return false
}

func applyJobPostingLD(out *URLPreviewResponse, jp map[string]any) {
	out.Title = stringField(jp, "title")
	if org, ok := jp["hiringOrganization"].(map[string]any); ok {
		out.Company = stringField(org, "name")
	} else {
		out.Company = stringField(jp, "hiringOrganization")
	}
	out.EmploymentType = firstEmploymentType(jp["employmentType"])
	out.PostedAt = clampLen(stringField(jp, "datePosted"), 40)
	if u := stringField(jp, "url"); u != "" {
		out.CanonicalURL = u
	}
	if strings.EqualFold(stringField(jp, "jobLocationType"), "TELECOMMUTE") {
		out.WorkMode = "remote"
	}
	out.Location = formatLDLocation(jp["jobLocation"])
	if out.Location == "" && out.WorkMode == "remote" {
		out.Location = "Remote"
	}
	if desc := stringField(jp, "description"); desc != "" {
		out.DescriptionExcerpt = cleanExcerpt(desc)
	}
	if minVal, maxVal, currency := parseLDSalary(jp["baseSalary"]); minVal != nil || maxVal != nil {
		out.SalaryMin, out.SalaryMax, out.SalaryCurrency = minVal, maxVal, currency
	}
}

func formatLDLocation(raw any) string {
	switch loc := raw.(type) {
	case []any:
		for _, item := range loc {
			if s := formatLDLocation(item); s != "" {
				return s
			}
		}
	case map[string]any:
		addr, _ := loc["address"].(map[string]any)
		if addr == nil {
			return stringField(loc, "name")
		}
		parts := make([]string, 0, 3)
		for _, k := range []string{"addressLocality", "addressRegion", "addressCountry"} {
			v := stringField(addr, k)
			if v == "" {
				if countryMap, ok := addr[k].(map[string]any); ok {
					v = stringField(countryMap, "name")
				}
			}
			if v != "" {
				parts = append(parts, v)
			}
		}
		return strings.Join(parts, ", ")
	case string:
		return loc
	}
	return ""
}

func parseLDSalary(raw any) (*int, *int, string) {
	m, ok := raw.(map[string]any)
	if !ok {
		return nil, nil, ""
	}
	currency := strings.ToUpper(clampLen(stringField(m, "currency"), 8))
	val, _ := m["value"].(map[string]any)
	if val == nil {
		return nil, nil, currency
	}
	minVal := parseSalaryInt(val["minValue"])
	maxVal := parseSalaryInt(val["maxValue"])
	if minVal == nil && maxVal == nil {
		if single := parseSalaryInt(val["value"]); single != nil {
			minVal, maxVal = single, single
		}
	}
	return minVal, maxVal, currency
}

func parseSalaryInt(raw any) *int {
	switch v := raw.(type) {
	case float64:
		if v > 0 && v < 10_000_000 {
			n := int(v)
			return &n
		}
	case string:
		cleaned := strings.ReplaceAll(strings.TrimSpace(v), ",", "")
		if f, err := strconv.ParseFloat(cleaned, 64); err == nil && f > 0 && f < 10_000_000 {
			n := int(f)
			return &n
		}
	}
	return nil
}

func firstEmploymentType(raw any) string {
	switch v := raw.(type) {
	case string:
		return v
	case []any:
		for _, item := range v {
			if s, ok := item.(string); ok && strings.TrimSpace(s) != "" {
				return s
			}
		}
	}
	return ""
}

func parseMetaTags(rawHTML string) map[string]string {
	out := map[string]string{}
	for _, match := range metaTagRe.FindAllStringSubmatch(rawHTML, 120) {
		if len(match) < 2 {
			continue
		}
		attrs := map[string]string{}
		for _, pair := range attrPairRe.FindAllStringSubmatch(match[1], 10) {
			key := strings.ToLower(pair[1])
			val := firstNonBlank(pair[2], pair[3], pair[4])
			attrs[key] = html.UnescapeString(val)
		}
		name := strings.ToLower(strings.TrimSpace(firstNonBlank(attrs["property"], attrs["name"])))
		content := strings.TrimSpace(attrs["content"])
		if name != "" && content != "" {
			if _, exists := out[name]; !exists {
				out[name] = content
			}
		}
	}
	return out
}

func extractHTMLTitle(rawHTML string) string {
	m := htmlTitleRe.FindStringSubmatch(rawHTML)
	if len(m) < 2 {
		return ""
	}
	return html.UnescapeString(m[1])
}

func stringField(m map[string]any, key string) string {
	s, _ := m[key].(string)
	return strings.TrimSpace(s)
}

func cleanInlineText(s string) string {
	s = html.UnescapeString(htmlTagStripRe.ReplaceAllString(s, " "))
	return strings.Join(strings.Fields(s), " ")
}

func cleanExcerpt(s string) string {
	return clampLen(cleanInlineText(s), urlPreviewMaxDesc)
}
