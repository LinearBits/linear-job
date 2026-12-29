package jobs

import (
	"encoding/json"
	"math"
	"sort"
	"strings"
	"unicode"
)

// skillAliases maps common spelling variants to a canonical lexicon token.
var skillAliases = map[string]string{
	"golang":              "go",
	"js":                  "javascript",
	"ts":                  "typescript",
	"node":                "nodejs",
	"node.js":             "nodejs",
	"reactjs":             "react",
	"react.js":            "react",
	"vuejs":               "vue",
	"vue.js":              "vue",
	"nextjs":              "next.js",
	"nuxtjs":              "nuxt",
	"nuxt.js":             "nuxt",
	"angularjs":           "angular",
	"k8s":                 "kubernetes",
	"postgres":            "postgresql",
	"psql":                "postgresql",
	"mongo":               "mongodb",
	"gcp":                 "google cloud",
	"amazon web services": "aws",
	"ms sql":              "sql server",
	"mssql":               "sql server",
	"tf":                  "terraform",
	"ci/cd":               "ci cd",
	"cicd":                "ci cd",
	"objective c":         "objective-c",
	"react-native":        "react native",
	"ml":                  "machine learning",
	"golang developer":    "go",
	"restful":             "rest",
	"restful apis":        "rest",
	"rest apis":           "rest",
	"grpc":                "grpc",
	"dotnet":              ".net",
	"asp.net":             ".net",
	"springboot":          "spring",
	"spring boot":         "spring",
	"rails":               "ruby on rails",
	"scikit learn":        "scikit-learn",
	"sklearn":             "scikit-learn",
	"tf2":                 "tensorflow",
	"html5":               "html",
	"css3":                "css",
	"kustomize":           "kubernetes",
	"gke":                 "google cloud",
	"eks":                 "aws",
	"aks":                 "azure",
	"gh actions":          "github actions",
	"github-actions":      "github actions",
	"webassembly":         "wasm",
	"prisma orm":          "prisma",
	"drizzle orm":         "drizzle",
}

// skillLexicon is the curated set of canonical tech-skill tokens the scorer
// recognises in job text. Multi-word entries are matched as n-grams.
var skillLexicon = map[string]bool{
	"go": true, "python": true, "javascript": true, "typescript": true,
	"java": true, "kotlin": true, "scala": true, "ruby": true, "php": true,
	"c": true, "c++": true, "c#": true, "rust": true, "swift": true,
	"objective-c": true, "elixir": true, "erlang": true, "haskell": true,
	"clojure": true, "dart": true, "lua": true, "perl": true, "r": true,
	"sql": true, "html": true, "css": true, "sass": true, "graphql": true,
	"rest": true, "grpc": true, "websocket": true, "websockets": true,
	"react": true, "angular": true, "vue": true, "svelte": true,
	"next.js": true, "nuxt": true, "nodejs": true, "deno": true, "bun": true,
	"express": true, "nestjs": true, "django": true, "flask": true,
	"fastapi": true, "spring": true, "laravel": true, "symfony": true,
	"ruby on rails": true, ".net": true, "react native": true,
	"flutter": true, "android": true, "ios": true, "electron": true,
	"tailwind": true, "redux": true, "webpack": true, "vite": true,
	"postgresql": true, "mysql": true, "sqlite": true, "mongodb": true,
	"redis": true, "elasticsearch": true, "cassandra": true, "dynamodb": true,
	"kafka": true, "rabbitmq": true, "sql server": true, "oracle": true,
	"snowflake": true, "bigquery": true, "clickhouse": true, "supabase": true,
	"aws": true, "azure": true, "google cloud": true, "heroku": true,
	"vercel": true, "cloudflare": true, "docker": true, "kubernetes": true,
	"terraform": true, "ansible": true, "helm": true, "jenkins": true,
	"ci cd": true, "github actions": true, "gitlab": true, "git": true,
	"linux": true, "bash": true, "nginx": true, "prometheus": true,
	"grafana": true, "datadog": true, "serverless": true, "lambda": true,
	"microservices": true, "distributed systems": true, "devops": true,
	"machine learning": true, "deep learning": true, "data science": true,
	"data engineering": true, "nlp": true, "computer vision": true,
	"tensorflow": true, "pytorch": true, "scikit-learn": true, "pandas": true,
	"numpy": true, "spark": true, "airflow": true, "dbt": true, "etl": true,
	"llm": true, "openai": true, "langchain": true, "hadoop": true,
	"tableau": true, "power bi": true, "excel": true,
	"agile": true, "scrum": true, "jira": true, "figma": true,
	"cypress": true, "playwright": true, "selenium": true, "jest": true,
	"vitest": true, "junit": true, "pytest": true, "tdd": true,
	"oauth": true, "security": true, "blockchain": true, "solidity": true,
	"unity": true, "unreal": true, "webgl": true, "three.js": true,
	"accessibility": true, "seo": true, "wordpress": true, "shopify": true,
	"salesforce": true, "sap": true, "stripe": true, "twilio": true,
	// Common board tokens that were under-matched without these entries.
	"zig": true, "nix": true, "pulumi": true, "argo": true, "argocd": true,
	"istio": true, "temporal": true, "celery": true, "prisma": true,
	"drizzle": true, "trpc": true, "zod": true, "remix": true,
	"sveltekit": true, "pinecone": true, "weaviate": true, "huggingface": true,
	"wasm": true, "sre": true, "observability": true, "opentelemetry": true,
	"duckdb": true, "neon": true, "cloudflare workers": true, "pnpm": true, "poetry": true,
}

// ambiguousShortSkills are lexicon tokens that are also ordinary English
// words ("go", "c", "r"). A bare occurrence only counts as a skill when a
// neighbouring token disambiguates it (see hasSkillContext); the unambiguous
// forms already in the lexicon/aliases ("golang", "c++", "c#") match on their
// own and are unaffected.
var ambiguousShortSkills = map[string]bool{"c": true, "r": true, "go": true}

// skillContextWords mark an adjacent token as a programming-language cue, so
// "Go developer" or "R language" reads as a skill while "plan c" and "go the
// extra mile" do not.
var skillContextWords = map[string]bool{
	"developer": true, "engineer": true, "programmer": true,
	"programming": true, "coder": true, "coding": true,
	"language": true, "backend": true, "fullstack": true,
}

// credentialWords mark the *preceding* lexicon match as naming a credential
// rather than a skill: "AWS Certified Solutions Architect" asks for a
// certification and "security clearance" for a clearance, so reporting "aws" or
// "security" as missing skills invents a requirement the posting never made.
var credentialWords = map[string]bool{
	"certified": true, "certification": true, "certifications": true,
	"certificate": true, "certificates": true, "clearance": true,
}

// namesCredential reports whether the token at next (the one just past a
// lexicon match) turns that match into a credential name.
func namesCredential(words []string, next int) bool {
	return next < len(words) && credentialWords[strings.ToLower(words[next])]
}

// isSkillNeighbor reports whether w (a token adjacent to an ambiguous short
// token) is itself a recognised skill or a language cue.
func isSkillNeighbor(w string) bool {
	if skillContextWords[strings.ToLower(w)] {
		return true
	}
	return skillLexicon[normalizeSkillToken(w)]
}

// hasSkillContext reports whether the token at index i has a disambiguating
// neighbour on either side.
func hasSkillContext(words []string, i int) bool {
	if i > 0 && isSkillNeighbor(words[i-1]) {
		return true
	}
	if i+1 < len(words) && isSkillNeighbor(words[i+1]) {
		return true
	}
	return false
}

func hasGoContext(words []string, i int) bool {
	if words[i] != "Go" {
		return false
	}
	if i > 0 {
		switch strings.ToLower(words[i-1]) {
		case "in", "with", "using", "of", "required", "preferred", "skills":
			return true
		}
	}
	if i+2 < len(words) && (words[i+1] == "and" || words[i+1] == "or") {
		return isSkillNeighbor(words[i+2])
	}
	return false
}

// normalizeSkillToken lowercases, trims and resolves aliases to canonical
// form. Leading dots survive so ".net" stays distinguishable from "net".
func normalizeSkillToken(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	s = strings.Trim(s, ",;:!?()[]{}\"'")
	s = strings.TrimRight(s, ".")
	if canon, ok := skillAliases[s]; ok {
		return canon
	}
	return s
}

// tokenizeSkillText normalizes case for literal evidence searches.
func tokenizeSkillText(text string) []string {
	return skillWords(strings.ToLower(text))
}

// Keep casing for ambiguous skill names and symbols used in tech names (+ # . / -).
func skillWords(text string) []string {
	fields := strings.FieldsFunc(text, func(r rune) bool {
		switch {
		case unicode.IsLetter(r), unicode.IsDigit(r):
			return false
		case r == '+', r == '#', r == '.', r == '/', r == '-', r == '\'':
			return false
		}
		return true
	})
	out := make([]string, 0, len(fields))
	for _, f := range fields {
		f = strings.TrimRight(f, "./-")
		f = strings.TrimLeft(f, "/-")
		if f == "" {
			continue
		}
		// Split slashed lists ("react/vue") but keep tokens like "ci/cd" whole.
		if strings.Contains(f, "/") && !skillLexicon[normalizeSkillToken(f)] && skillAliases[strings.ToLower(f)] == "" {
			out = append(out, strings.Split(f, "/")...)
			continue
		}
		out = append(out, f)
	}
	return out
}

// extractSkills scans text for lexicon skills, greedily matching the longest
// n-gram (3, then 2, then 1 word) at each position.
func extractSkills(text string, into map[string]bool) map[string]bool {
	if into == nil {
		into = make(map[string]bool)
	}
	words := skillWords(text)
	for i := 0; i < len(words); {
		matched := false
		for n := 3; n >= 1; n-- {
			if i+n > len(words) {
				continue
			}
			canon := normalizeSkillToken(strings.Join(words[i:i+n], " "))
			if !skillLexicon[canon] {
				continue
			}
			// A bare ambiguous token ("c"/"r"/"go") only counts as a skill
			// when a neighbour disambiguates it; unambiguous forms ("golang",
			// "c++") and multi-word matches are unaffected.
			if n == 1 && ambiguousShortSkills[strings.ToLower(words[i])] && !hasSkillContext(words, i) &&
				!hasGoContext(words, i) {
				continue
			}
			if namesCredential(words, i+n) {
				continue
			}
			into[canon] = true
			i += n
			matched = true
			break
		}
		if !matched {
			i++
		}
	}
	return into
}

// resumeSkillSet builds the caller's skill set from a resume mapping:
// declared skills (names + tags) plus lexicon tokens found in the summary and
// in experience and project bullet text. Summary matters: the rules-based
// parser puts the entire resume text there, so it is the only signal for
// resumes uploaded without AI parsing.
func resumeSkillSet(mapping json.RawMessage) map[string]bool {
	var m struct {
		Summary string `json:"summary"`
		Skills  []struct {
			Name string   `json:"name"`
			Tags []string `json:"tags"`
		} `json:"skills"`
		Experience []struct {
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"experience"`
		Projects []struct {
			Bullets []struct {
				Text string `json:"text"`
			} `json:"bullets"`
		} `json:"projects"`
	}
	skills := make(map[string]bool)
	if err := json.Unmarshal(mapping, &m); err != nil {
		return skills
	}
	for _, s := range m.Skills {
		if canon := normalizeSkillToken(s.Name); canon != "" {
			skills[canon] = true
		}
		extractSkills(s.Name, skills)
		for _, tag := range s.Tags {
			if canon := normalizeSkillToken(tag); canon != "" {
				skills[canon] = true
			}
		}
	}
	for _, e := range m.Experience {
		for _, b := range e.Bullets {
			extractSkills(b.Text, skills)
		}
	}
	for _, p := range m.Projects {
		for _, b := range p.Bullets {
			extractSkills(b.Text, skills)
		}
	}
	extractSkills(m.Summary, skills)
	return skills
}

// maxDeclaredSkillWords bounds how long a skills-section entry may be and still
// count as a declared skill. Off-lexicon real skills are short ("databricks",
// "ci/cd", "google cloud"); prose entries ("Team leadership and mentoring") are
// not, and length is the only signal separating them.
const maxDeclaredSkillWords = 2

// declaredSkillToken canonicalises one skills-section entry, returning "" for
// prose. Declared entries bypass the lexicon gate, so an ungated entry would
// render a whole sentence as a skill chip.
func declaredSkillToken(name string) string {
	canon := normalizeSkillToken(name)
	if canon == "" || len(tokenizeSkillText(canon)) > maxDeclaredSkillWords {
		return ""
	}
	return canon
}

// resumeDeclaredSkills returns only the tokens the résumé explicitly claims in
// its skills section (names and tags), as opposed to tokens inferred from free
// text. Declared skills are curated by the candidate, so they are trustworthy
// even when they fall outside the lexicon.
func resumeDeclaredSkills(mapping json.RawMessage) map[string]bool {
	var m struct {
		Skills []struct {
			Name string   `json:"name"`
			Tags []string `json:"tags"`
		} `json:"skills"`
	}
	declared := make(map[string]bool)
	if err := json.Unmarshal(mapping, &m); err != nil {
		return declared
	}
	for _, s := range m.Skills {
		if canon := declaredSkillToken(s.Name); canon != "" {
			declared[canon] = true
		}
		for _, tag := range s.Tags {
			if canon := declaredSkillToken(tag); canon != "" {
				declared[canon] = true
			}
		}
	}
	return declared
}

// resumeOnlySkills lists what the résumé brings that the posting never asked
// for. The lexicon gate exists to keep free-text noise ("motivated") out, so it
// applies only to inferred tokens: a declared skill survives even off-lexicon,
// otherwise a candidate's own Databricks or Pulumi is erased from their credit.
func resumeOnlySkills(resumeSkills, declared, jobSkills map[string]bool) []string {
	out := make([]string, 0, len(resumeSkills))
	for skill := range resumeSkills {
		if jobSkills[skill] {
			continue
		}
		if !declared[skill] && !skillLexicon[skill] {
			continue
		}
		out = append(out, skill)
	}
	sort.Strings(out)
	if len(out) > 10 {
		out = out[:10]
	}
	return out
}

// jobSkillSet reconstructs the posting's requirement set from a scored result;
// matched and missing together are exactly what the posting asked for.
func jobSkillSet(match MatchResult) map[string]bool {
	set := make(map[string]bool, len(match.MatchedSkills)+len(match.MissingSkills))
	for _, s := range match.MatchedSkills {
		set[s] = true
	}
	for _, s := range match.MissingSkills {
		set[s] = true
	}
	return set
}

var roleStopWords = map[string]bool{
	"a": true, "an": true, "and": true, "at": true, "for": true, "of": true, "the": true,
	"senior": true, "junior": true, "staff": true, "lead": true, "principal": true,
	"manager": true, "engineer": true, "developer": true, "architect": true,
}

func roleTerms(text string) map[string]bool {
	terms := make(map[string]bool)
	for _, token := range strings.FieldsFunc(strings.ToLower(text), func(r rune) bool {
		return !unicode.IsLetter(r) && !unicode.IsDigit(r)
	}) {
		if len(token) < 3 || roleStopWords[token] {
			continue
		}
		terms[token] = true
	}
	return terms
}

func resumeRoleTerms(mapping json.RawMessage) map[string]bool {
	var m struct {
		Experience []struct {
			Role string `json:"role"`
		} `json:"experience"`
	}
	terms := make(map[string]bool)
	if err := json.Unmarshal(mapping, &m); err != nil {
		return terms
	}
	for _, experience := range m.Experience {
		for term := range roleTerms(experience.Role) {
			terms[term] = true
		}
	}
	return terms
}

func scoreRoleAlignment(resumeRoles map[string]bool, job JobMatchData) (int, []string) {
	targetTerms := roleTerms(job.Title + " " + job.Department)
	if len(targetTerms) == 0 || len(resumeRoles) == 0 {
		return 0, []string{}
	}
	matched := make([]string, 0, len(targetTerms))
	for term := range targetTerms {
		if resumeRoles[term] {
			matched = append(matched, term)
		}
	}
	sort.Strings(matched)
	return int(math.Round(100 * float64(len(matched)) / float64(len(targetTerms)))), matched
}
