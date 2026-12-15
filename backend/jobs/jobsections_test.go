package jobs

import (
	"strings"
	"testing"
	"unicode/utf8"
)

const samplePosting = `Ashby is hiring a Solutions Engineer to join the Customer Engineering team, working remotely.

What you'll do:
- Design, build, and operate resilient backend services end to end
- Own critical APIs from schema through rollout and on-call
- Partner with product and design to ship customer-facing features

What we're looking for:
- 5+ years building and scaling distributed systems
- Strong background in PostgreSQL and event-driven architectures
- Experience operating services in production on AWS

Nice to have:
- Familiarity with Kubernetes
- Bachelor's degree in Computer Science

Benefits:
- Unlimited PTO
- Health insurance
`

func TestBuildJobSectionsBucketsByHeading(t *testing.T) {
	got := buildJobSections(samplePosting)

	if len(got.Responsibilities) != 3 {
		t.Fatalf("responsibilities = %d, want 3: %v", len(got.Responsibilities), got.Responsibilities)
	}
	if len(got.Requirements) != 3 {
		t.Fatalf("requirements = %d, want 3: %v", len(got.Requirements), got.Requirements)
	}
	if len(got.NiceToHave) != 2 {
		t.Fatalf("niceToHave = %d, want 2: %v", len(got.NiceToHave), got.NiceToHave)
	}
	// Benefits is an ignored section: its bullets must not spill into the
	// preceding nice-to-have bucket.
	for _, bullet := range got.NiceToHave {
		if strings.Contains(strings.ToLower(bullet), "pto") ||
			strings.Contains(strings.ToLower(bullet), "health insurance") {
			t.Fatalf("benefits bullet leaked into niceToHave: %q", bullet)
		}
	}
}

func TestExtractJobRequirementsAssignsAcceptedKinds(t *testing.T) {
	reqs := extractJobRequirements(samplePosting)
	if len(reqs) == 0 {
		t.Fatal("no requirements extracted")
	}

	// Every kind must be one of the eight a requirement verdict may carry.
	for _, req := range reqs {
		if !requirementKinds[req.Kind] {
			t.Errorf("requirement %q has kind %q, which is not one of the eight", req.Label, req.Kind)
		}
	}

	var sawRequired, sawOptional bool
	byKind := map[string]string{}
	for _, req := range reqs {
		if req.Required {
			sawRequired = true
		} else {
			sawOptional = true
		}
		byKind[req.Kind] = req.Label
	}
	if !sawRequired || !sawOptional {
		t.Errorf("want both required and optional requirements, got required=%v optional=%v", sawRequired, sawOptional)
	}
	if _, ok := byKind["experience"]; !ok {
		t.Errorf("expected an experience requirement from %q, got kinds %v", "5+ years…", byKind)
	}
	if _, ok := byKind["education"]; !ok {
		t.Errorf("expected an education requirement from the degree bullet, got kinds %v", byKind)
	}
}

func TestExtractedRequirementsCarrySkillAliases(t *testing.T) {
	reqs := extractJobRequirements(samplePosting)
	var pg *jobRequirement
	for i := range reqs {
		if strings.Contains(strings.ToLower(reqs[i].Label), "postgresql") {
			pg = &reqs[i]
			break
		}
	}
	if pg == nil {
		t.Fatal("no PostgreSQL requirement extracted")
	}
	if len(pg.Aliases) == 0 {
		t.Fatalf("PostgreSQL requirement carries no aliases: %+v", pg)
	}
}

func TestBuildRequirementVerdictsMarksUnevaluable(t *testing.T) {
	reqs := []jobRequirement{
		{Label: "PostgreSQL", Kind: "skill", Required: true, Aliases: []string{"postgresql"}},
		{Label: "8+ years of experience", Kind: "experience", Required: true},
	}
	corpus := normalizedCorpus("Built services on PostgreSQL and Redis")

	verdicts := buildRequirementVerdicts(corpus, reqs)
	if len(verdicts) != 2 {
		t.Fatalf("verdicts = %d, want 2", len(verdicts))
	}
	if !verdicts[0].Covered || verdicts[0].Basis != "literal" {
		t.Errorf("PostgreSQL verdict = %+v, want covered literal", verdicts[0])
	}
	if verdicts[0].Evidence == "" {
		t.Error("covered verdict should name the matched surface form")
	}
	// A requirement with no literal form is neither a hit nor a gap.
	if verdicts[1].Covered || verdicts[1].Basis != "unevaluable" {
		t.Errorf("years verdict = %+v, want uncovered unevaluable", verdicts[1])
	}
}

func TestBuildJobSectionsIgnoresEmptyDescription(t *testing.T) {
	if got := extractJobRequirements(""); len(got) != 0 {
		t.Fatalf("empty description produced %d requirements", len(got))
	}
}

func TestExtractJobRequirementsCachedReusesResults(t *testing.T) {
	got1 := extractJobRequirementsCached(samplePosting)
	got2 := extractJobRequirementsCached(samplePosting)
	if len(got1) == 0 {
		t.Fatal("expected non-empty requirements from sample posting")
	}
	if len(got1) != len(got2) {
		t.Fatalf("length mismatch: %d vs %d", len(got1), len(got2))
	}
	if gotEmpty := extractJobRequirementsCached("   "); len(gotEmpty) != 0 {
		t.Fatalf("whitespace description produced %d requirements", len(gotEmpty))
	}
}

func TestCleanBulletCutsOnRuneBoundary(t *testing.T) {
	long := strings.Repeat("経験", maxBulletChars)
	got := cleanBullet(long)
	if !utf8.ValidString(got) {
		t.Fatalf("cleanBullet produced invalid UTF-8: %q", got)
	}
	if n := utf8.RuneCountInString(got); n != maxBulletChars+1 {
		t.Fatalf("cleanBullet kept %d runes, want %d plus the ellipsis", n, maxBulletChars)
	}
	if short := strings.Repeat("経", 100); cleanBullet(short) != short {
		t.Fatal("a 100-rune CJK bullet under the cap was cut")
	}
}

// requirementKinds are the eight kinds a requirement verdict may carry.
var requirementKinds = map[string]bool{
	"skill": true, "experience": true, "education": true, "certification": true,
	"domain": true, "leadership": true, "clearance": true, "other": true,
}
