package ingest

import (
	"strings"
	"testing"
)

func TestParseRobots_RespectsProductAgentAndLongestMatch(t *testing.T) {
	body := `
User-agent: *
Disallow: /private/

User-agent: linear-pad
Disallow: /jobs/
Allow: /jobs/public/
Disallow: /jobs/public/secret$
`
	rules := parseRobots(body)
	if robotsAllowsPath(rules, "/jobs/123") {
		t.Fatal("expected /jobs/123 to be disallowed")
	}
	if !robotsAllowsPath(rules, "/jobs/public/123") {
		t.Fatal("expected /jobs/public/123 to be allowed by longer Allow rule")
	}
	if robotsAllowsPath(rules, "/jobs/public/secret") {
		t.Fatal("expected /jobs/public/secret to be disallowed by anchored rule")
	}
	if !robotsAllowsPath(rules, "/jobs/public/secret/extra") {
		t.Fatal("expected anchored rule not to match prefix /jobs/public/secret/extra")
	}
}

func TestRobotsPatternRe_BoundsPathologicalPatterns(t *testing.T) {
	// Consecutive wildcards collapse cleanly.
	re, ok := robotsPatternRe("/a/***///**b$")
	if !ok || re == nil {
		t.Fatal("expected collapsed wildcard pattern to compile")
	}
	if !re.MatchString("/a/foo///bar/b") {
		t.Fatal("expected collapsed wildcard pattern to match")
	}

	// Overlong pattern is skipped rather than compiled.
	if _, ok := robotsPatternRe("/" + strings.Repeat("a", maxRobotsPatternBytes+10)); ok {
		t.Fatal("expected oversized robots pattern to be rejected")
	}

	// Excess distinct wildcards are skipped rather than compiled.
	manyWildcards := strings.Repeat("/*a", maxRobotsWildcards+5)
	if _, ok := robotsPatternRe(manyWildcards); ok {
		t.Fatal("expected pattern with excessive wildcards to be rejected")
	}
}
