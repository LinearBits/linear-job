package jobparse

import (
	"net/url"
	"regexp"
	"strings"
)

var linkedInJobPathRe = regexp.MustCompile(`^/jobs/view/(?:.*-)?(\d+)/?$`)

// BoardPostingID is the ad number in a LinkedIn, Indeed or Glassdoor link, so an
// ad opened inside search results and its own page compare equal. It is "" for
// any other link. Numbers are unique per site only.
func BoardPostingID(rawURL string) string {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil {
		return ""
	}
	query := parsed.Query()
	switch host := "." + strings.ToLower(parsed.Hostname()); {
	case strings.HasSuffix(host, ".linkedin.com"):
		if match := linkedInJobPathRe.FindStringSubmatch(parsed.Path); match != nil {
			return match[1]
		}
		if strings.HasPrefix(parsed.Path, "/jobs/") {
			return query.Get("currentJobId")
		}
	case strings.Contains(host, ".indeed."):
		if id := query.Get("jk"); id != "" {
			return id
		}
		return query.Get("vjk")
	case strings.Contains(host, ".glassdoor."):
		if id := query.Get("jl"); id != "" {
			return id
		}
		return query.Get("jobListingId")
	}
	return ""
}
