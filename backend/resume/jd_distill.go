package resume

import (
	"crypto/sha256"
	"encoding/hex"
	"math"
	"regexp"
	"sort"
	"strings"

	"github.com/LinearBits/linear-job/internal/resumefocus"
)

// TailorFingerprint captures the normalized semantic signature of a tailoring
// target (role, focus, canonical tech skills, and requirement tokens) so
// identical JDs with boilerplate/whitespace noise hit the exact cache and
// closely similar roles (≥85% overlap) can reuse an existing tailoring at 0 tokens.
type TailorFingerprint struct {
	RoleTokens []string `json:"roleTokens,omitempty"`
	Skills     []string `json:"skills,omitempty"`
	ReqTokens  []string `json:"reqTokens,omitempty"`
	Focus      string   `json:"focus,omitempty"`
}

// DistilledJD holds the boilerplate-stripped, token-compressed job description
// along with savings telemetry and its canonical cache fingerprint.
type DistilledJD struct {
	Text                 string
	OriginalTokens       int
	DistilledTokens      int
	SavedTokens          int
	CanonicalFingerprint string
	Fingerprint          TailorFingerprint
}

var (
	jdBoilerplateSectionRe = regexp.MustCompile(`(?i)^(about\s+(us|the\s+company|our\s+company)|who\s+we\s+are|why\s+(join|work\s+at|choose)|benefits(\s*&\s*perks|\s+and\s+perks)?|perks(\s*&\s*benefits)?|what\s+we\s+offer|our\s+(culture|values|mission|benefits)|equal\s+opportunity|diversity|inclusion|eeo\b|legal\s+notice|accommodation|compensation\s+&\s+benefits|pay\s+transparency)\b`)
	jdBoilerplateLineRe    = regexp.MustCompile(`(?i)(equal\s+opportunity\s+employer|without\s+regard\s+to\s+race|protected\s+veteran|reasonable\s+accommodation|e-?verify|background\s+check|401\s*\(?k\)?|medical,?\s+dental|dental\s+and\s+vision|parental\s+leave|unlimited\s+pto|flexible\s+pto|commuter\s+benefits|wellness\s+stipend|stock\s+options\s+and\s+equity|base\s+salary\s+range\s+for\s+this\s+position|actual\s+compensation\s+may\s+vary|we\s+celebrate\s+diversity|applicants\s+with\s+disabilities|california\s+consumer\s+privacy|right\s+to\s+work\s+in\s+the)`)
	jdHighSignalSectionRe  = regexp.MustCompile(`(?i)^(what\s+you('ll|\s+will)\s+(do|build|own)|responsibilities|requirements?|qualifications?|what\s+you\s+bring|what\s+we('re|\s+are)\s+looking\s+for|must\s+have|nice\s+to\s+have|preferred|technical\s+skills|tech\s+stack|your\s+impact|the\s+role|role\s+overview)\b`)
	jdMultiSpaceRe         = regexp.MustCompile(`[ \t]+`)
)

// canonicalTechAliases maps common tech spellings to canonical encyclopedia ids
// so "k8s", "postgres", "golang", "ts", etc. match cleanly across postings.
var canonicalTechAliases = map[string]string{
	"golang":        "go",
	"go":            "go",
	"rust":          "rust",
	"python":        "python",
	"typescript":    "typescript",
	"ts":            "typescript",
	"javascript":    "javascript",
	"js":            "javascript",
	"java":          "java",
	"kotlin":        "kotlin",
	"scala":         "scala",
	"swift":         "swift",
	"c++":           "cpp",
	"cpp":           "cpp",
	"c#":            "csharp",
	"csharp":        "csharp",
	".net":          "dotnet",
	"ruby":          "ruby",
	"rails":         "rails",
	"php":           "php",
	"elixir":        "elixir",
	"sql":           "sql",
	"react":         "react",
	"reactjs":       "react",
	"next.js":       "nextjs",
	"nextjs":        "nextjs",
	"vue":           "vue",
	"vuejs":         "vue",
	"angular":       "angular",
	"svelte":        "svelte",
	"node":          "nodejs",
	"node.js":       "nodejs",
	"nodejs":        "nodejs",
	"django":        "django",
	"fastapi":       "fastapi",
	"flask":         "flask",
	"spring":        "spring",
	"springboot":    "spring",
	"graphql":       "graphql",
	"grpc":          "grpc",
	"rest":          "rest",
	"postgres":      "postgresql",
	"postgresql":    "postgresql",
	"pg":            "postgresql",
	"mysql":         "mysql",
	"mariadb":       "mysql",
	"mongodb":       "mongodb",
	"mongo":         "mongodb",
	"redis":         "redis",
	"memcached":     "memcached",
	"kafka":         "kafka",
	"rabbitmq":      "rabbitmq",
	"nats":          "nats",
	"pulsar":        "pulsar",
	"elasticsearch": "elasticsearch",
	"opensearch":    "elasticsearch",
	"clickhouse":    "clickhouse",
	"cassandra":     "cassandra",
	"dynamodb":      "dynamodb",
	"snowflake":     "snowflake",
	"bigquery":      "bigquery",
	"spark":         "spark",
	"airflow":       "airflow",
	"dbt":           "dbt",
	"flink":         "flink",
	"aws":           "aws",
	"gcp":           "gcp",
	"azure":         "azure",
	"kubernetes":    "kubernetes",
	"k8s":           "kubernetes",
	"docker":        "docker",
	"terraform":     "terraform",
	"ansible":       "ansible",
	"helm":          "helm",
	"prometheus":    "prometheus",
	"grafana":       "grafana",
	"datadog":       "datadog",
	"opentelemetry": "opentelemetry",
	"otel":          "opentelemetry",
	"ci/cd":         "ci-cd",
	"cicd":          "ci-cd",
	"pytorch":       "pytorch",
	"tensorflow":    "tensorflow",
	"llm":           "llms",
	"llms":          "llms",
	"rag":           "rag",
	"nlp":           "nlp",
	"microservices": "microservices",
	"distributed":   "distributed-systems",
	"oauth":         "oauth",
	"oauth2":        "oauth",
	"linux":         "linux",
	"nginx":         "nginx",
	"envoy":         "envoy",
	"cloudflare":    "cloudflare",
	"tailwind":      "tailwind",
	"tailwindcss":   "tailwind",
}

var jdTokenSplitRe = regexp.MustCompile(`[A-Za-z0-9][A-Za-z0-9.+#/-]*`)

var jdStopWords = map[string]bool{
	"the": true, "and": true, "for": true, "with": true, "that": true, "this": true,
	"you": true, "your": true, "our": true, "will": true, "have": true, "from": true,
	"are": true, "who": true, "can": true, "all": true, "not": true, "but": true,
	"use": true, "using": true, "work": true, "working": true, "team": true, "teams": true,
	"role": true, "experience": true, "years": true, "strong": true, "ability": true,
	"skills": true, "build": true, "building": true, "help": true, "across": true,
	"within": true, "into": true, "more": true, "high": true, "new": true, "best": true,
	"plus": true, "preferred": true, "required": true, "must": true, "nice": true,
	"including": true, "such": true, "well": true, "good": true, "great": true,
	"looking": true, "seeking": true, "join": true, "company": true, "position": true,
}

// DistillJobDescription strips EEO/benefits/culture boilerplate from a raw job
// posting, compresses redundant phrasing, and extracts a canonical fingerprint
// (skills + requirement tokens + role) for exact & similarity cache lookups.
func DistillJobDescription(focus, targetRole, rawJD string, maxRunes int) DistilledJD {
	if maxRunes <= 0 {
		maxRunes = 2400
	}
	rawTrimmed := strings.TrimSpace(rawJD)
	origTokens := estimateTokens(rawTrimmed)

	distilledText := compressJDText(rawTrimmed, maxRunes)
	distilledTokens := estimateTokens(distilledText)
	saved := origTokens - distilledTokens
	if saved < 0 {
		saved = 0
	}

	fp := buildTailorFingerprint(focus, targetRole, distilledText)
	canonical := canonicalFingerprintHash(fp)

	return DistilledJD{
		Text:                 distilledText,
		OriginalTokens:       origTokens,
		DistilledTokens:      distilledTokens,
		SavedTokens:          saved,
		CanonicalFingerprint: canonical,
		Fingerprint:          fp,
	}
}

func compressJDText(raw string, maxRunes int) string {
	if raw == "" {
		return ""
	}
	raw = strings.ReplaceAll(raw, "\r\n", "\n")
	raw = strings.ReplaceAll(raw, "\r", "\n")
	lines := strings.Split(raw, "\n")

	kept := make([]string, 0, len(lines))
	seen := make(map[string]bool, len(lines))
	skipSection := false

	for _, line := range lines {
		clean := strings.TrimSpace(jdMultiSpaceRe.ReplaceAllString(line, " "))
		if clean == "" {
			continue
		}
		headerProbe := strings.TrimRight(strings.TrimLeft(clean, "#*-•▪► "), ":")
		if len([]rune(headerProbe)) <= 64 {
			if jdBoilerplateSectionRe.MatchString(headerProbe) {
				skipSection = true
				continue
			}
			if jdHighSignalSectionRe.MatchString(headerProbe) {
				skipSection = false
			} else if skipSection && looksLikeJDHeading(clean, headerProbe) {
				skipSection = false
			}
		}
		if skipSection {
			continue
		}
		if jdBoilerplateLineRe.MatchString(clean) {
			continue
		}
		normKey := strings.ToLower(clean)
		if seen[normKey] {
			continue
		}
		seen[normKey] = true
		kept = append(kept, clean)
	}

	// If aggressive filtering stripped everything (e.g. a one-sentence blurb),
	// fall back to normalized whitespace text so we never drop the entire JD.
	if len(kept) == 0 {
		collapsed := strings.TrimSpace(jdMultiSpaceRe.ReplaceAllString(raw, " "))
		return clampRunes(collapsed, maxRunes)
	}

	joined := strings.Join(kept, "\n")
	return clampRunes(joined, maxRunes)
}

func looksLikeJDHeading(clean, probe string) bool {
	if probe == "" || strings.ContainsAny(probe, ".?!") {
		return false
	}
	if strings.HasPrefix(clean, "#") || strings.HasSuffix(clean, ":") {
		return true
	}
	words := strings.Fields(probe)
	if len(words) == 0 || len(words) > 6 {
		return false
	}
	upperCount := 0
	for _, w := range words {
		if r := []rune(w); len(r) > 0 && r[0] >= 'A' && r[0] <= 'Z' {
			upperCount++
		}
	}
	return upperCount >= (len(words)+1)/2
}

func buildTailorFingerprint(focus, targetRole, distilledJD string) TailorFingerprint {
	combined := strings.TrimSpace(strings.Join([]string{focus, targetRole, distilledJD}, "\n"))
	rawMatches := jdTokenSplitRe.FindAllString(combined, -1)

	skillSet := make(map[string]bool)
	reqSet := make(map[string]bool)
	for _, tok := range rawMatches {
		low := strings.ToLower(strings.Trim(tok, ".,;:()[]{}"))
		if low == "" {
			continue
		}
		if canon, ok := canonicalTechAliases[low]; ok {
			skillSet[canon] = true
			reqSet[canon] = true
			continue
		}
		if len(low) >= 3 && !jdStopWords[low] {
			reqSet[low] = true
		}
	}

	// Also fold in resumefocus semantic terms so multi-word domains align.
	for _, term := range resumefocus.TokenizeSemanticTerms(distilledJD) {
		if len(term) >= 3 && !jdStopWords[term] {
			reqSet[term] = true
		}
	}

	roleSet := make(map[string]bool)
	for _, tok := range jdTokenSplitRe.FindAllString(targetRole, -1) {
		low := strings.ToLower(strings.Trim(tok, ".,;:()[]{}"))
		if len(low) >= 2 && !jdStopWords[low] {
			roleSet[low] = true
		}
	}

	skills := sortedSetKeys(skillSet)
	reqs := sortedSetKeys(reqSet)
	roles := sortedSetKeys(roleSet)
	if len(reqs) > 64 {
		reqs = reqs[:64]
	}

	return TailorFingerprint{
		RoleTokens: roles,
		Skills:     skills,
		ReqTokens:  reqs,
		Focus:      strings.ToLower(strings.TrimSpace(focus)),
	}
}

func canonicalFingerprintHash(fp TailorFingerprint) string {
	parts := []string{
		"fp2",
		fp.Focus,
		strings.Join(fp.RoleTokens, ","),
		strings.Join(fp.Skills, ","),
		strings.Join(fp.ReqTokens, ","),
	}
	sum := sha256.Sum256([]byte(strings.Join(parts, "|")))
	return hex.EncodeToString(sum[:])
}

func sortedSetKeys(m map[string]bool) []string {
	out := make([]string, 0, len(m))
	for k := range m {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func jaccardSets(a, b []string) float64 {
	if len(a) == 0 && len(b) == 0 {
		return 1.0
	}
	if len(a) == 0 || len(b) == 0 {
		return 0.0
	}
	setA := make(map[string]bool, len(a))
	for _, x := range a {
		setA[x] = true
	}
	inter := 0
	union := len(setA)
	seenB := make(map[string]bool, len(b))
	for _, y := range b {
		if seenB[y] {
			continue
		}
		seenB[y] = true
		if setA[y] {
			inter++
		} else {
			union++
		}
	}
	if union == 0 {
		return 0
	}
	return float64(inter) / float64(union)
}

// ComputeTailorSimilarity scores how closely two job tailoring targets overlap
// (0.0–1.0). A score >= 0.85 qualifies for aggressive 0-token auto-reuse on the
// same base résumé revision.
func ComputeTailorSimilarity(a, b TailorFingerprint) float64 {
	// Require a non-trivial signal floor so 1-word inputs don't collide falsely.
	if len(a.ReqTokens)+len(a.Skills) < 2 || len(b.ReqTokens)+len(b.Skills) < 2 {
		return 0
	}
	if a.Focus != "" && b.Focus != "" && !strings.EqualFold(strings.TrimSpace(a.Focus), strings.TrimSpace(b.Focus)) {
		return 0
	}

	reqSim := jaccardSets(a.ReqTokens, b.ReqTokens)
	roleSim := jaccardSets(a.RoleTokens, b.RoleTokens)

	hasSkillsA := len(a.Skills) > 0
	hasSkillsB := len(b.Skills) > 0
	if hasSkillsA || hasSkillsB {
		skillSim := jaccardSets(a.Skills, b.Skills)
		// Guard against swapping core tech stacks (e.g. Go vs Rust).
		if skillSim < 0.75 {
			return math.Min(0.69, 0.55*skillSim+0.25*reqSim+0.20*roleSim)
		}
		score := 0.55*skillSim + 0.25*reqSim + 0.20*roleSim
		if len(a.RoleTokens) == 0 && len(b.RoleTokens) == 0 {
			score = 0.65*skillSim + 0.35*reqSim
		}
		return score
	}

	if len(a.RoleTokens) == 0 && len(b.RoleTokens) == 0 {
		return reqSim
	}
	return 0.72*reqSim + 0.28*roleSim
}
