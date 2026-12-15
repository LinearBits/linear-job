package ingest

import (
	"context"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/LinearBits/linear-bits/shared/netguard"
)

// SAP SuccessFactors Recruiting Marketing career sites (careers.paramount.com,
// jobs.teradyne.com, ...) list their open roles on /search/, newest first, 25
// a page, as server-rendered HTML in one of two layouts (a table of
// "data-row"s or a list of "job-tile"s). The board token is the career site's
// host. Because that host is the employer's own domain rather than a fixed
// ATS suffix, a poll first checks the site's robots.txt allows the listing,
// refuses hosts that resolve to a private address (checked again at dial time,
// so a rebinding DNS answer cannot slip through), and follows redirects only
// within the same host.

const (
	successFactorsMaxPages = 40
	successFactorsBodyCap  = 4 << 20
)

// successFactorsPageGap paces listing pages on the employer's own site.
var successFactorsPageGap = 500 * time.Millisecond

var (
	successFactorsHostRe = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?){1,6}$`)
	successFactorsTLDRe  = regexp.MustCompile(`\.[a-z]{2,63}$`)
	sfRowStartRe         = regexp.MustCompile(`<tr class="data-row"|<li class="job-tile `)
	sfAnchorRe           = regexp.MustCompile(`(?s)<a\b([^>]*)>(.*?)</a>`)
	sfJobHrefRe          = regexp.MustCompile(`\bhref="((?:/[A-Za-z0-9_-]+)?/job/[^"]*?/(\d+)/?)"`)
	sfLocationRe         = regexp.MustCompile(`(?:class="jobLocation"|-section-location-value")[^>]*>\s*([^<]+)`)
	sfDateRe             = regexp.MustCompile(`(?:class="jobDate"|-section-date-value")[^>]*>\s*([^<]+)`)
	sfFacilityRe         = regexp.MustCompile(`class="jobFacility"[^>]*>\s*([^<]+)`)
	sfTotalRe            = regexp.MustCompile(`(?is)Results\s*<b>[^<]*</b>\s*of\s*<b>\s*([\d,.]+)\s*</b>|Showing\s+[\d,.]+\s+to\s+[\d,.]+\s+of\s+([\d,.]+)`)
	sfPostalTailRe       = regexp.MustCompile(`,\s*[0-9][0-9A-Za-z -]{2,9}$`)
	sfDateLayouts        = []string{"Jan 2, 2006", "January 2, 2006", "2 Jan 2006", "2006-01-02", "01/02/2006", "02.01.2006"}
	reservedHostSuffixes = []string{".local", ".localhost", ".internal", ".lan", ".home.arpa", ".corp", ".intranet"}
)

// lookupHostIPs resolves a career host; tests replace it.
var lookupHostIPs = func(ctx context.Context, host string) ([]net.IPAddr, error) {
	return net.DefaultResolver.LookupIPAddr(ctx, host)
}

func validSuccessFactorsToken(token string) bool {
	if !successFactorsHostRe.MatchString(token) || !successFactorsTLDRe.MatchString(token) {
		return false
	}
	for _, suffix := range reservedHostSuffixes {
		if strings.HasSuffix(token, suffix) {
			return false
		}
	}
	return true
}

var errPrivateHost = errors.New("career host resolves to a private address")

// publicIP reports whether ip is routable on the public internet via shared/netguard.
func publicIP(ip net.IP) bool {
	return netguard.IsPublicIP(ip)
}

// ensurePublicHost refuses a host that resolves to a non-public address.
func ensurePublicHost(ctx context.Context, host string) error {
	addrs, err := lookupHostIPs(ctx, host)
	if err != nil {
		return fmt.Errorf("resolve %s: %w", host, err)
	}
	if len(addrs) == 0 {
		return fmt.Errorf("resolve %s: no addresses", host)
	}
	for _, a := range addrs {
		if !publicIP(a.IP) {
			return fmt.Errorf("%s: %w", host, errPrivateHost)
		}
	}
	return nil
}

// publicDialControl refuses a connection to a non-public address. The host
// was checked before the poll, but its DNS answer can change by the time the
// transport dials (DNS rebinding), so the address is checked again here.
func publicDialControl(_, address string, _ syscall.RawConn) error {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		return err
	}
	if ip := net.ParseIP(host); ip == nil || !publicIP(ip) {
		return fmt.Errorf("dial %s: %w", address, errPrivateHost)
	}
	return nil
}

// publicOnlyTransport dials career hosts directly (no proxy, so the dialed
// address is the career host's own) and only on public addresses.
var publicOnlyTransport = func() *http.Transport {
	t := http.DefaultTransport.(*http.Transport).Clone()
	t.Proxy = nil
	t.DialContext = (&net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second, Control: publicDialControl}).DialContext
	return t
}()

func ingestRedirectPolicy(req *http.Request, via []*http.Request) error {
	if len(via) >= 5 {
		return errors.New("too many redirects")
	}
	if req.URL == nil || (req.URL.Scheme != "https" && req.URL.Scheme != "http") {
		return errors.New("redirect scheme refused")
	}
	return nil
}

// sameHostClient follows redirects only to https on the same host.
func sameHostClient(host string) *http.Client {
	transport := httpClient.Transport
	if transport == nil {
		transport = publicOnlyTransport
	}
	return &http.Client{
		Transport: transport,
		Timeout:   httpClient.Timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 5 {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "https" || !strings.EqualFold(req.URL.Hostname(), host) {
				return fmt.Errorf("redirect off %s refused", host)
			}
			return nil
		},
	}
}

func successFactorsSearchPath(start int) string {
	return "/search/?sortColumn=referencedate&sortDirection=desc&startrow=" + strconv.Itoa(start)
}

// FetchSuccessFactors reads a SuccessFactors career site's newest roles.
func FetchSuccessFactors(ctx context.Context, host string) ([]RawJob, bool, error) {
	if !validSuccessFactorsToken(host) {
		return nil, false, fmt.Errorf("successfactors token %q must be the career site's host, e.g. careers.example.com", host)
	}
	if err := ensurePublicHost(ctx, host); err != nil {
		return nil, false, err
	}
	client := sameHostClient(host)
	robots, err := fetchRobots(ctx, client, host)
	if err != nil {
		return nil, false, err
	}
	if !robotsAllowsPath(robots, successFactorsSearchPath(0)) {
		return nil, false, fmt.Errorf("robots.txt on %s disallows the job listing", host)
	}
	var out []RawJob
	seen := map[string]bool{}
	total := -1
	start := 0
	for page := 0; page < successFactorsMaxPages; page++ {
		path := successFactorsSearchPath(start)
		if !robotsAllowsPath(robots, path) {
			return out, false, nil // the site lets us read only the newest pages
		}
		body, err := getHTML(ctx, client, "https://"+host+path)
		if err != nil {
			return out, false, err
		}
		if n := parseSuccessFactorsTotal(body); n > total {
			total = n
		}
		rows := parseSuccessFactorsRows(host, body)
		added := 0
		for _, job := range rows {
			if seen[job.ExternalID] {
				continue
			}
			seen[job.ExternalID] = true
			out = append(out, job)
			added++
		}
		if added == 0 || (total >= 0 && len(out) >= total) {
			break
		}
		start += len(rows)
		if !sleepOrDone(ctx, successFactorsPageGap) {
			return out, false, ctx.Err()
		}
	}
	return out, listingComplete(total, len(out)), nil
}

func getHTML(ctx context.Context, client *http.Client, rawURL string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "text/html")
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := client.Do(req)
	if err != nil {
		return "", requestError(req.URL, err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("HTTP %d from %s", res.StatusCode, redactedURL(req.URL))
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, successFactorsBodyCap))
	return string(body), err
}

func parseSuccessFactorsTotal(body string) int {
	m := sfTotalRe.FindStringSubmatch(body)
	if len(m) != 3 {
		return -1
	}
	digits := strings.NewReplacer(",", "", ".", "").Replace(m[1] + m[2])
	n, err := strconv.Atoi(digits)
	if err != nil {
		return -1
	}
	return n
}

// parseSuccessFactorsRows reads one listing page in either layout.
func parseSuccessFactorsRows(host, body string) []RawJob {
	starts := sfRowStartRe.FindAllStringIndex(body, -1)
	var out []RawJob
	for i, s := range starts {
		end := len(body)
		if i+1 < len(starts) {
			end = starts[i+1][0]
		}
		block := body[s[0]:end]
		var href, id, title string
		for _, a := range sfAnchorRe.FindAllStringSubmatch(block, -1) {
			if !strings.Contains(a[1], "jobTitle-link") {
				continue
			}
			if h := sfJobHrefRe.FindStringSubmatch(a[1]); len(h) == 3 {
				href, id, title = h[1], h[2], htmlToText(a[2])
				break
			}
		}
		if id == "" || title == "" {
			continue
		}
		job := RawJob{
			ExternalID: id,
			Title:      title,
			ApplyURL:   "https://" + host + href,
		}
		if m := sfLocationRe.FindStringSubmatch(block); len(m) == 2 {
			location := strings.TrimSpace(html.UnescapeString(m[1]))
			job.Location = expandLocationCountryCodes(sfPostalTailRe.ReplaceAllString(location, ""))
		}
		if m := sfFacilityRe.FindStringSubmatch(block); len(m) == 2 {
			job.Department = html.UnescapeString(m[1])
		}
		if m := sfDateRe.FindStringSubmatch(block); len(m) == 2 {
			job.PostedAt = parseSuccessFactorsDate(m[1])
		}
		out = append(out, finishJob(job))
	}
	return out
}

func parseSuccessFactorsDate(raw string) time.Time {
	raw = strings.TrimSpace(html.UnescapeString(raw))
	for _, layout := range sfDateLayouts {
		if t, err := time.Parse(layout, raw); err == nil {
			return t.UTC()
		}
	}
	return time.Time{}
}
