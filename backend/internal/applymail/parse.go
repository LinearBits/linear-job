package applymail

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	sharedmail "github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/textutil"
)

const MaxExtensionURLLength = 4096

var (
	forwardHeader  = regexp.MustCompile(`(?im)^\s*(From|Subject|Date|Sent):\s*(.+)$`)
	forwardMarker  = regexp.MustCompile(`(?i)forwarded message`)
	forwardRole    = regexp.MustCompile(`(?im)^\s*(?:job title|position|role):\s*(.{1,300})$`)
	forwardCompany = regexp.MustCompile(`(?im)^\s*(?:company|employer):\s*(.{1,300})$`)
	roleAtCompany  = regexp.MustCompile(`(?i)^(?:re:\s*)?(?:(?:interview|application|assessment|opportunity)(?: invitation| request)? (?:for|regarding)\s+)?(.{2,180}?)\s+(?:at|@)\s+(.{2,120})$`)
	forwardedLink  = regexp.MustCompile(`https?://[^\s<>"']+`)
)

// ClampLen truncates s to max runes, leaving it unchanged if already short enough.
func ClampLen(s string, max int) string { return textutil.TruncateRunes(s, max) }

// OneLineHeader collapses CR, LF and other control characters to spaces.
func OneLineHeader(s string) string { return sharedmail.OneLineHeader(s) }

// InterviewStartText formats an interview start timestamp in its own IANA zone
// (falling back to UTC when empty or invalid).
func InterviewStartText(start time.Time, zone string) string {
	loc := time.UTC
	if z := strings.TrimSpace(zone); z != "" {
		if l, err := time.LoadLocation(z); err == nil {
			loc = l
		}
	}
	return start.In(loc).Format("Mon, Jan 2, 2006 at 3:04 PM MST")
}

func CanonicalizeExtensionURL(raw string) (string, error) {
	if len(raw) == 0 || len(raw) > MaxExtensionURLLength {
		return "", errors.New("invalid url")
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Hostname() == "" {
		return "", errors.New("invalid url")
	}
	parsed.User = nil
	parsed.Fragment = ""
	parsed.Scheme = strings.ToLower(parsed.Scheme)
	hostname := strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www.")
	port := parsed.Port()
	if (parsed.Scheme == "https" && port == "443") || (parsed.Scheme == "http" && port == "80") {
		port = ""
	}
	if port != "" {
		parsed.Host = net.JoinHostPort(hostname, port)
	} else if strings.Contains(hostname, ":") {
		parsed.Host = "[" + hostname + "]"
	} else {
		parsed.Host = hostname
	}
	query := parsed.Query()
	for key, vals := range query {
		lower := strings.ToLower(key)
		publicJobToken := extensionPublicJobToken(parsed, lower, vals)
		if !publicJobToken && (strings.HasPrefix(lower, "utm_") || strings.Contains(lower, "token") || extensionTrackingParam(lower) || extensionSensitiveParam(lower)) {
			query.Del(key)
		}
	}
	parsed.RawQuery = query.Encode()
	if parsed.Path == "" {
		parsed.Path = "/"
	} else if parsed.Path != "/" {
		parsed.Path = strings.TrimRight(parsed.Path, "/")
	}
	return parsed.String(), nil
}

func extensionPublicJobToken(parsed *url.URL, key string, vals []string) bool {
	if parsed == nil || key != "token" || len(vals) != 1 {
		return false
	}
	host := strings.ToLower(parsed.Hostname())
	greenhouseHost := host == "greenhouse.io" || host == "grnh.se" || strings.HasSuffix(host, ".greenhouse.io") || strings.HasSuffix(host, ".grnh.se")
	if !greenhouseHost {
		return false
	}
	if strings.TrimSuffix(strings.ToLower(parsed.EscapedPath()), "/") != "/embed/job_app" || strings.TrimSpace(parsed.Query().Get("for")) == "" {
		return false
	}
	token := vals[0]
	if token == "" {
		return false
	}
	for _, r := range token {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func extensionTrackingParam(key string) bool {
	switch key {
	case "fbclid", "gclid", "mc_cid", "mc_eid", "gh_src", "lever-source":
		return true
	default:
		return false
	}
}

func extensionSensitiveParam(key string) bool {
	switch key {
	case "access_token", "api_key", "apikey", "auth", "authorization", "candidate_id", "email", "id_token", "invite_token", "jwt", "refresh_token", "secret", "session", "session_id", "sessionid", "signature", "token":
		return true
	default:
		return false
	}
}

func ParseForwardedApplication(subject, body string) (ForwardedApplication, bool) {
	var out ForwardedApplication
	if len(body) > 256<<10 {
		// Cut on a character boundary: a half rune in a parsed subject is
		// invalid UTF-8 that Postgres rejects on every webhook retry.
		cut := 256 << 10
		for cut > 0 && !utf8.RuneStart(body[cut]) {
			cut--
		}
		body = body[:cut]
	}
	// Found in body itself: an offset into strings.ToLower(body) is not an
	// offset into body once a rune lowercases to a longer encoding ("Ⱥ" is 2
	// bytes, "ⱥ" 3), and slicing body with it panicked on such inbound mail.
	marker := -1
	if loc := forwardMarker.FindStringIndex(body); loc != nil {
		marker = loc[0]
	}
	isForward := strings.HasPrefix(strings.ToLower(strings.TrimSpace(subject)), "fwd:") || strings.HasPrefix(strings.ToLower(strings.TrimSpace(subject)), "fw:")
	if marker >= 0 {
		body = body[marker:]
	} else if !isForward {
		return out, false
	}
	for _, match := range forwardHeader.FindAllStringSubmatch(body, -1) {
		switch strings.ToLower(match[1]) {
		case "from":
			if out.Sender == "" {
				if address, err := mail.ParseAddress(strings.TrimSpace(match[2])); err == nil {
					out.Sender = strings.ToLower(address.Address)
				}
			}
		case "subject":
			if out.Subject == "" {
				out.Subject = strings.TrimSpace(match[2])
			}
		case "date", "sent":
			if out.Date == "" {
				out.Date = strings.TrimSpace(match[2])
			}
		}
	}
	out.Subject = ClampLen(out.Subject, 500)
	out.Date = ClampLen(out.Date, 200)
	if out.Sender == "" || out.Subject == "" {
		return out, false
	}
	if m := forwardRole.FindStringSubmatch(body); len(m) > 1 {
		out.Title = strings.TrimSpace(m[1])
	}
	if m := forwardCompany.FindStringSubmatch(body); len(m) > 1 {
		out.Company = strings.TrimSpace(m[1])
	}
	if m := roleAtCompany.FindStringSubmatch(out.Subject); len(m) > 2 {
		if out.Title == "" {
			out.Title = strings.TrimSpace(m[1])
		}
		if out.Company == "" {
			out.Company = strings.TrimSpace(m[2])
		}
	}
	for _, raw := range forwardedLink.FindAllString(body, 40) {
		raw = strings.TrimRight(raw, ".,);]")
		u, err := url.Parse(raw)
		if err != nil || u.User != nil || u.Hostname() == "" {
			continue
		}
		host := strings.ToLower(u.Hostname())
		path := strings.ToLower(u.Path)
		if strings.HasSuffix(host, ".greenhouse.io") || strings.HasSuffix(host, ".lever.co") || strings.HasSuffix(host, ".ashbyhq.com") || strings.Contains(path, "/jobs/") || strings.Contains(path, "/careers/") || ((host == "linearbits.com" || host == "www.linearbits.com") && strings.HasPrefix(path, "/jobs")) {
			if normalized, normalizeErr := CanonicalizeExtensionURL(u.String()); normalizeErr == nil {
				out.URL = normalized
			}
			break
		}
	}
	// The outer sender/date/subject change on every forward; the original does not.
	seed := out.Sender + "\n" + out.Subject + "\n" + out.Date
	if out.Date == "" {
		seed += "\n" + strings.TrimSpace(body)
	}
	digest := sha256.Sum256([]byte(seed))
	out.Fingerprint = hex.EncodeToString(digest[:])
	return out, true
}
