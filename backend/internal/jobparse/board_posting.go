package jobparse

import (
	"net/url"
	"regexp"
	"strings"
)

var (
	linkedInJobPathRe = regexp.MustCompile(`^/jobs/view/(?:.*-)?(\d+)/?$`)
	boardAdIDRe       = regexp.MustCompile(`^[A-Za-z0-9]+$`)
)

// jobBoard names the boards that run one site under several hosts
// (uk.linkedin.com, de.indeed.com, glassdoor.co.uk), or "".
func jobBoard(host string) string {
	switch host = "." + strings.ToLower(host); {
	case strings.HasSuffix(host, ".linkedin.com"):
		return "linkedin"
	case strings.Contains(host, ".indeed."):
		return "indeed"
	case strings.Contains(host, ".glassdoor."):
		return "glassdoor"
	}
	return ""
}

// BoardPostingID is the ad number in a LinkedIn, Indeed or Glassdoor link, so an
// ad opened inside search results and its own page compare equal. It is "" for
// any other link. Numbers are unique per board only.
func BoardPostingID(rawURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	query := parsed.Query()
	switch jobBoard(parsed.Hostname()) {
	case "linkedin":
		if match := linkedInJobPathRe.FindStringSubmatch(parsed.Path); match != nil {
			return match[1]
		}
		if strings.HasPrefix(parsed.Path, "/jobs/") {
			return query.Get("currentJobId")
		}
	case "indeed":
		if id := query.Get("jk"); id != "" {
			return id
		}
		return query.Get("vjk")
	case "glassdoor":
		if id := query.Get("jl"); id != "" {
			return id
		}
		return query.Get("jobListingId")
	}
	return ""
}

// BoardAdURL turns an ad opened beside search results into the ad's own
// address, whatever was searched for. Any other link comes back unchanged.
func BoardAdURL(rawURL string) string {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return rawURL
	}
	id := BoardPostingID(rawURL)
	if !boardAdIDRe.MatchString(id) {
		return rawURL
	}
	switch jobBoard(parsed.Hostname()) {
	case "linkedin":
		if strings.HasPrefix(parsed.Path, "/jobs/view/") {
			return rawURL
		}
		parsed.Path, parsed.RawPath, parsed.RawQuery = "/jobs/view/"+id, "", ""
	case "indeed":
		if parsed.Query().Get("jk") != "" {
			return rawURL
		}
		parsed.Path, parsed.RawPath, parsed.RawQuery = "/viewjob", "", "jk="+id
	default:
		return rawURL
	}
	return parsed.String()
}

// SameJobSite reports two links on one website: one host, one job board under
// two country hosts, or one employer's board on two hosts of an applicant system.
func SameJobSite(a, b string) bool {
	left, lerr := url.Parse(strings.TrimSpace(a))
	right, rerr := url.Parse(strings.TrimSpace(b))
	if lerr != nil || rerr != nil || left.Hostname() == "" || right.Hostname() == "" {
		return false
	}
	host := func(u *url.URL) string { return strings.TrimPrefix(strings.ToLower(u.Hostname()), "www.") }
	if host(left) == host(right) {
		return true
	}
	if board := jobBoard(left.Hostname()); board != "" {
		return board == jobBoard(right.Hostname())
	}
	x, xok := ParseATSBoardURL(a)
	y, yok := ParseATSBoardURL(b)
	return xok && yok && x.Provider == y.Provider && strings.EqualFold(x.Token, y.Token)
}
