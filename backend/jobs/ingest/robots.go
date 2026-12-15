package ingest

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
)

// robotsUserAgent is the product token ingest identifies as; a robots.txt
// group naming it wins over the "*" group.
const robotsUserAgent = "linear-pad"

type robotsRule struct {
	allow   bool
	pattern string
	re      *regexp.Regexp
}

// parseRobots returns the rules that apply to ingest: the group naming
// robotsUserAgent if there is one, otherwise the "*" group.
func parseRobots(body string) []robotsRule {
	type group struct {
		agents []string
		rules  []robotsRule
	}
	var groups []*group
	var current *group
	lastWasAgent := false
	for line := range strings.SplitSeq(body, "\n") {
		line = strings.TrimSuffix(line, "\r")
		if i := strings.IndexByte(line, '#'); i >= 0 {
			line = line[:i]
		}
		key, value, ok := strings.Cut(line, ":")
		if !ok {
			continue
		}
		key = strings.ToLower(strings.TrimSpace(key))
		value = strings.TrimSpace(value)
		switch key {
		case "user-agent":
			if current == nil || !lastWasAgent {
				current = &group{}
				groups = append(groups, current)
			}
			current.agents = append(current.agents, strings.ToLower(value))
			lastWasAgent = true
		case "allow", "disallow":
			lastWasAgent = false
			if current == nil || value == "" {
				continue // an empty Disallow allows everything
			}
			current.rules = append(current.rules, robotsRule{allow: key == "allow", pattern: value})
		default:
			lastWasAgent = false
		}
	}
	// Patterns compile only for the group that applies: a large site's
	// robots.txt holds thousands of rules for other crawlers, and compiling
	// them all cost a regexp each on every poll.
	var star []robotsRule
	for _, g := range groups {
		for _, agent := range g.agents {
			if agent == robotsUserAgent {
				return compileRobotsRules(g.rules)
			}
			if agent == "*" {
				star = append(star, g.rules...)
			}
		}
	}
	return compileRobotsRules(star)
}

const (
	// maxRobotsPatternBytes and maxRobotsWildcards bound patterns taken from
	// untrusted remote robots.txt files so pathological rules cannot cause
	// excessive regex compilation cost or state blowup.
	maxRobotsPatternBytes = 512
	maxRobotsWildcards    = 16
)

func compileRobotsRules(rules []robotsRule) []robotsRule {
	compiled := make([]robotsRule, 0, len(rules))
	for _, r := range rules {
		re, ok := robotsPatternRe(r.pattern)
		if !ok {
			continue
		}
		r.re = re
		compiled = append(compiled, r)
	}
	return compiled
}

// robotsPatternRe compiles a robots.txt path pattern: "*" matches any run of
// characters and a trailing "$" anchors the end.
func robotsPatternRe(pattern string) (*regexp.Regexp, bool) {
	if len(pattern) > maxRobotsPatternBytes {
		return nil, false
	}
	anchored := strings.HasSuffix(pattern, "$")
	pattern = strings.TrimSuffix(pattern, "$")
	for strings.Contains(pattern, "**") {
		pattern = strings.ReplaceAll(pattern, "**", "*")
	}
	parts := strings.Split(pattern, "*")
	if len(parts)-1 > maxRobotsWildcards {
		return nil, false
	}
	for i, p := range parts {
		parts[i] = regexp.QuoteMeta(p)
	}
	expr := "^" + strings.Join(parts, ".*")
	if anchored {
		expr += "$"
	}
	re, err := regexp.Compile(expr)
	if err != nil {
		return nil, false
	}
	return re, true
}

// robotsAllowsPath applies the longest matching rule; a tie goes to Allow.
func robotsAllowsPath(rules []robotsRule, path string) bool {
	best := -1
	allowed := true
	for _, r := range rules {
		if !r.re.MatchString(path) {
			continue
		}
		if n := len(r.pattern); n > best || (n == best && r.allow) {
			best, allowed = n, r.allow
		}
	}
	return allowed
}

// fetchRobots reads https://{host}/robots.txt and returns the rules that
// apply to ingest. A missing robots.txt (4xx) allows everything (no rules); a
// server error or an unreachable host is an error, so the poll waits for next
// time.
func fetchRobots(ctx context.Context, client *http.Client, host string) ([]robotsRule, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://"+host+"/robots.txt", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "linear-pad/1.0 (+https://linearbits.com)")
	res, err := client.Do(req)
	if err != nil {
		return nil, requestError(req.URL, err)
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode >= 200 && res.StatusCode < 300:
		body, err := io.ReadAll(io.LimitReader(res.Body, 512<<10))
		if err != nil {
			return nil, err
		}
		return parseRobots(string(body)), nil
	case res.StatusCode >= 400 && res.StatusCode < 500:
		return nil, nil
	default:
		return nil, fmt.Errorf("HTTP %d from %s", res.StatusCode, redactedURL(req.URL))
	}
}
