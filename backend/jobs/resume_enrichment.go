package jobs

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

const (
	resumeEnrichmentExtraKey = "resumeEnrichment"
	resumeEnrichmentTimeout  = 15 * time.Second
	maxInferredAnswerIDs     = 120
	maxInferredTopSkills     = 15
)

// ResumeEnrichmentMetadata records structured facts and provenance derived from
// a parsed résumé mapping at zero additional LLM token cost. Stored inside
// ApplicantProfile.Extra["resumeEnrichment"] so every downstream surface
// (Answers Library, AI Apply, Preferences, Salaries, Network CRM, Launchpad,
// Learn, Interview, Extension) can reuse one parse without re-invoking the LLM.
type ResumeEnrichmentMetadata struct {
	SourceResumeID        string   `json:"sourceResumeId,omitempty"`
	MappingHash           string   `json:"mappingHash,omitempty"`
	EnrichedAt            string   `json:"enrichedAt,omitempty"`
	FirstName             string   `json:"firstName,omitempty"`
	LastName              string   `json:"lastName,omitempty"`
	Headline              string   `json:"headline,omitempty"`
	CurrentTitle          string   `json:"currentTitle,omitempty"`
	CurrentCompany        string   `json:"currentCompany,omitempty"`
	PastEmployers         []string `json:"pastEmployers,omitempty"`
	YearsOfExperience     int      `json:"yearsOfExperience,omitempty"`
	SeniorityLevel        string   `json:"seniorityLevel,omitempty"`
	RoleCategory          string   `json:"roleCategory,omitempty"`
	Country               string   `json:"country,omitempty"`
	RemoteOnly            bool     `json:"remoteOnly,omitempty"`
	HighestDegree         string   `json:"highestDegree,omitempty"`
	School                string   `json:"school,omitempty"`
	PrimaryTrack          string   `json:"primaryTrack,omitempty"`
	PrimaryCodingLanguage string   `json:"primaryCodingLanguage,omitempty"`
	TopSkills             []string `json:"topSkills,omitempty"`
	TargetTitles          []string `json:"targetTitles,omitempty"`
	SmartSearchQuery      string   `json:"smartSearchQuery,omitempty"`
	InferredFields        []string `json:"inferredFields,omitempty"`
	InferredAnswerIDs     []string `json:"inferredAnswerIds,omitempty"`
}

// ResumeEnrichmentResult reports what a Parse-Once fan-out pass populated.
type ResumeEnrichmentResult struct {
	ProfileFieldsFilled []string                 `json:"profileFieldsFilled"`
	AnswersCreated      int                      `json:"answersCreated"`
	AnswerQuestions     []string                 `json:"answerQuestions,omitempty"`
	PreferencesFilled   []string                 `json:"preferencesFilled"`
	SkippedDuplicate    bool                     `json:"skippedDuplicate,omitempty"`
	Metadata            ResumeEnrichmentMetadata `json:"metadata"`
}

// ResumeEnrichmentOptions controls which downstream targets receive fill-blank
// enrichment from a parsed résumé mapping.
type ResumeEnrichmentOptions struct {
	IncludeAnswers     bool
	IncludePreferences bool
	Force              bool
}

type inferredAnswerSeed struct {
	Category  string
	Question  string
	Answer    string
	IsDefault bool
}

type parsedResumeShape struct {
	Contact struct {
		Name     string   `json:"name"`
		Headline string   `json:"headline"`
		Tagline  string   `json:"tagline"`
		Email    string   `json:"email"`
		Phone    string   `json:"phone"`
		Location string   `json:"location"`
		Links    []string `json:"links"`
	} `json:"contact"`
	Summary string `json:"summary"`
	Skills  []struct {
		Name     string   `json:"name"`
		Category string   `json:"category"`
		Tags     []string `json:"tags"`
		Weight   float64  `json:"weight"`
	} `json:"skills"`
	Experience []struct {
		Company  string `json:"company"`
		Role     string `json:"role"`
		Location string `json:"location"`
		Start    string `json:"start"`
		End      string `json:"end"`
		Bullets  []struct {
			Text string   `json:"text"`
			Tags []string `json:"tags"`
		} `json:"bullets"`
	} `json:"experience"`
	Projects []struct {
		Name    string   `json:"name"`
		Role    string   `json:"role"`
		Link    string   `json:"link"`
		Tags    []string `json:"tags"`
		Bullets []struct {
			Text string   `json:"text"`
			Tags []string `json:"tags"`
		} `json:"bullets"`
	} `json:"projects"`
	Education []struct {
		School   string `json:"school"`
		Degree   string `json:"degree"`
		Location string `json:"location"`
		Start    string `json:"start"`
		End      string `json:"end"`
		Details  string `json:"details"`
	} `json:"education"`
	Certifications []struct {
		Name   string `json:"name"`
		Issuer string `json:"issuer"`
		Date   string `json:"date"`
		URL    string `json:"url"`
	} `json:"certifications"`
	Languages []string `json:"languages"`
}

type extractedResumeSignals struct {
	MappingHash      string
	Contact          resumeContact
	FirstName        string
	LastName         string
	Headline         string
	City             string
	Region           string
	Country          string
	EmploymentStatus string
	GPA              *float64
	GPAScale         *float64
	CurrentTitle     string
	CurrentCompany   string
	PastEmployers    []string
	YearsExperience  int
	SeniorityLevel   string
	RoleCategory     string
	HighestDegree    string
	School           string
	PrimaryTrack     string
	PrimaryLanguage  string
	TopSkills        []string
	TargetTitles     []string
	SmartSearchQuery string
	Summary          string
	TopProject       string
	Languages        []string
	Certifications   []string
	RemoteOnly       bool
}

var (
	gpaFractionRe  = regexp.MustCompile(`(?i)\bgpa\b[^0-9]{0,12}(\d+(?:\.\d+)?)\s*/\s*(\d+(?:\.\d+)?)`)
	gpaSingleRe    = regexp.MustCompile(`(?i)\bgpa\b[^0-9]{0,12}(\d+(?:\.\d+)?)`)
	yearTokenRe    = regexp.MustCompile(`\b(19[7-9]\d|20[0-3]\d)\b`)
	remoteSuffixRe = regexp.MustCompile(`(?i)\s*[\(\|•·-]\s*remote\s*\)?`)
	mmYYYYRe       = regexp.MustCompile(`^(\d{1,2})/((?:19|20)\d{2})$`)
	yyyyMMRe       = regexp.MustCompile(`^((?:19|20)\d{2})-(\d{1,2})`)
	nonAlphaRe     = regexp.MustCompile(`[^a-zA-Z]+`)
)

var monthNames = map[string]time.Month{
	"jan": time.January, "january": time.January,
	"feb": time.February, "february": time.February,
	"mar": time.March, "march": time.March,
	"apr": time.April, "april": time.April,
	"may": time.May,
	"jun": time.June, "june": time.June,
	"jul": time.July, "july": time.July,
	"aug": time.August, "august": time.August,
	"sep": time.September, "sept": time.September, "september": time.September,
	"oct": time.October, "october": time.October,
	"nov": time.November, "november": time.November,
	"dec": time.December, "december": time.December,
}

var usStateCodes = map[string]bool{
	"AL": true, "AK": true, "AZ": true, "AR": true, "CA": true, "CO": true, "CT": true, "DE": true,
	"FL": true, "GA": true, "HI": true, "ID": true, "IL": true, "IN": true, "IA": true, "KS": true,
	"KY": true, "LA": true, "ME": true, "MD": true, "MA": true, "MI": true, "MN": true, "MS": true,
	"MO": true, "MT": true, "NE": true, "NV": true, "NH": true, "NJ": true, "NM": true, "NY": true,
	"NC": true, "ND": true, "OH": true, "OK": true, "OR": true, "PA": true, "RI": true, "SC": true,
	"SD": true, "TN": true, "TX": true, "UT": true, "VT": true, "VA": true, "WA": true, "WV": true,
	"WI": true, "WY": true, "DC": true,
}

var canadaProvinceCodes = map[string]bool{
	"AB": true, "BC": true, "MB": true, "NB": true, "NL": true, "NS": true, "NT": true, "NU": true,
	"ON": true, "PE": true, "QC": true, "SK": true, "YT": true,
}

var codingLanguageCandidates = []struct {
	canonical string
	aliases   []string
}{
	{"python", []string{"python", "python3", "django", "fastapi", "flask"}},
	{"typescript", []string{"typescript", "ts", "tsx", "angular", "nestjs"}},
	{"javascript", []string{"javascript", "js", "node.js", "nodejs", "react", "next.js", "vue"}},
	{"go", []string{"go", "golang"}},
	{"java", []string{"java", "spring", "spring boot", "jvm"}},
	{"cpp", []string{"c++", "cpp"}},
	{"csharp", []string{"c#", "csharp", ".net", "dotnet"}},
	{"rust", []string{"rust"}},
	{"kotlin", []string{"kotlin"}},
	{"swift", []string{"swift"}},
	{"ruby", []string{"ruby", "rails"}},
}

func resumeMappingDigest(raw json.RawMessage) string {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return ""
	}
	sum := sha256.Sum256(trimmed)
	return hex.EncodeToString(sum[:])
}

// ExtractResumeEnrichment derives structured applicant facts, screening answer
// seeds, and targeting defaults purely from an already-parsed résumé mapping
// without calling any LLM.
func ExtractResumeEnrichment(raw json.RawMessage, now time.Time) (extractedResumeSignals, bool) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || string(trimmed) == "null" || string(trimmed) == "{}" {
		return extractedResumeSignals{}, false
	}
	var parsed parsedResumeShape
	if err := json.Unmarshal(trimmed, &parsed); err != nil {
		return extractedResumeSignals{}, false
	}

	out := extractedResumeSignals{
		MappingHash: resumeMappingDigest(trimmed),
		Contact:     contactFromResumeMapping(trimmed),
		Headline:    strings.TrimSpace(parsed.Contact.Headline),
		Summary:     strings.TrimSpace(parsed.Summary),
	}
	out.FirstName, out.LastName = splitName(out.Contact.name)
	out.City, out.Region, out.Country, out.RemoteOnly = parseResumeLocation(out.Contact.location)

	// Normalize URLs so invalid strings never cause vault validation rejections.
	if out.Contact.linkedin != "" {
		if norm, ok := normalizeProfileURL(out.Contact.linkedin); ok {
			out.Contact.linkedin = norm
		} else {
			out.Contact.linkedin = ""
		}
	}
	if out.Contact.github != "" {
		if norm, ok := normalizeProfileURL(out.Contact.github); ok {
			out.Contact.github = norm
		} else {
			out.Contact.github = ""
		}
	}
	if out.Contact.portfolio != "" {
		if norm, ok := normalizeProfileURL(out.Contact.portfolio); ok {
			out.Contact.portfolio = norm
		} else {
			out.Contact.portfolio = ""
		}
	}
	if out.Contact.email != "" && !validProfileEmail(out.Contact.email) {
		out.Contact.email = ""
	}

	// Experience: current role, employment status, past employers, years of experience, target titles.
	var spans []dateSpan
	var roleTitles []string
	var employers []string
	if out.Headline != "" {
		roleTitles = append(roleTitles, out.Headline)
	}
	for i, exp := range parsed.Experience {
		role := strings.TrimSpace(exp.Role)
		company := strings.TrimSpace(exp.Company)
		if company != "" {
			employers = append(employers, company)
		}
		if out.CurrentTitle == "" && isCurrentEndDate(exp.End) {
			out.CurrentTitle = role
			out.CurrentCompany = company
			out.EmploymentStatus = "employed"
		}
		if role != "" && i < 3 {
			roleTitles = append(roleTitles, role)
		}
		startT, okStart := parseResumeDate(exp.Start, now, false)
		endT, okEnd := parseResumeDate(exp.End, now, true)
		if okStart && okEnd && endT.After(startT) {
			spans = append(spans, dateSpan{start: startT, end: endT})
		}
	}
	out.TargetTitles = cleanStringList(roleTitles, 4)
	out.PastEmployers = cleanStringList(employers, 8)
	out.YearsExperience = mergeYearsOfExperience(spans)

	// Education: highest degree, school, GPA.
	for i, edu := range parsed.Education {
		if i == 0 {
			out.HighestDegree = strings.TrimSpace(edu.Degree)
			out.School = strings.TrimSpace(edu.School)
		}
		if out.GPA == nil {
			if g, scale, ok := extractGPAFromText(edu.Details + " " + edu.Degree); ok {
				out.GPA = &g
				out.GPAScale = &scale
			}
		}
	}

	// Skills & primary coding language.
	skillNames := make([]string, 0, len(parsed.Skills))
	langScore := map[string]float64{}
	for _, s := range parsed.Skills {
		name := strings.TrimSpace(s.Name)
		if name != "" {
			skillNames = append(skillNames, name)
		}
		weight := s.Weight
		if weight <= 0 {
			weight = 1
		}
		scoreCodingLanguage(langScore, name, weight)
		for _, tag := range s.Tags {
			scoreCodingLanguage(langScore, tag, weight*0.5)
		}
	}
	out.TopSkills = cleanStringList(skillNames, maxInferredTopSkills)
	out.PrimaryLanguage = topScoredKey(langScore)

	// Seniority level, canonical IT role category, engineering track & smart search query.
	out.SeniorityLevel = inferSeniorityLevel(out.Headline, out.CurrentTitle, out.YearsExperience)
	out.RoleCategory = servedRoleCategory("", firstNonBlank(out.Headline, out.CurrentTitle), strings.Join(out.TopSkills, " "))
	trackInput := append([]string{}, out.TargetTitles...)
	trackInput = append(trackInput, out.TopSkills...)
	out.PrimaryTrack = trackFromRoles("", trackInput)
	out.SmartSearchQuery = buildSmartSearchQuery(out.TargetTitles, out.TopSkills)

	// Top project summary.
	if len(parsed.Projects) > 0 {
		proj := parsed.Projects[0]
		name := strings.TrimSpace(proj.Name)
		if name != "" {
			var parts []string
			header := name
			if role := strings.TrimSpace(proj.Role); role != "" {
				header += " (" + role + ")"
			}
			parts = append(parts, header)
			if len(proj.Tags) > 0 {
				parts = append(parts, "Technologies: "+strings.Join(cleanStringList(proj.Tags, 6), ", ")+".")
			}
			for j, b := range proj.Bullets {
				if j >= 2 {
					break
				}
				if text := strings.TrimSpace(b.Text); text != "" {
					parts = append(parts, text)
				}
			}
			out.TopProject = strings.Join(parts, " ")
		}
	}

	out.Languages = cleanStringList(parsed.Languages, 8)
	certs := make([]string, 0, len(parsed.Certifications))
	for _, c := range parsed.Certifications {
		name := strings.TrimSpace(c.Name)
		if name == "" {
			continue
		}
		if issuer := strings.TrimSpace(c.Issuer); issuer != "" {
			certs = append(certs, name+" ("+issuer+")")
		} else {
			certs = append(certs, name)
		}
	}
	out.Certifications = cleanStringList(certs, 8)

	hasAny := out.Contact.name != "" || out.Contact.email != "" || out.Contact.phone != "" ||
		out.Contact.location != "" || out.CurrentTitle != "" || out.CurrentCompany != "" ||
		len(out.TopSkills) > 0 || out.Summary != "" || out.HighestDegree != ""
	return out, hasAny
}

func scoreCodingLanguage(scores map[string]float64, raw string, weight float64) {
	low := strings.ToLower(strings.TrimSpace(raw))
	if low == "" {
		return
	}
	for _, cand := range codingLanguageCandidates {
		for _, alias := range cand.aliases {
			if low == alias {
				scores[cand.canonical] += weight
				return
			}
		}
	}
}

func topScoredKey(scores map[string]float64) string {
	bestKey := ""
	bestVal := 0.0
	for k, v := range scores {
		if v > bestVal || (v == bestVal && (bestKey == "" || k < bestKey)) {
			bestKey = k
			bestVal = v
		}
	}
	return bestKey
}

func parseResumeLocation(loc string) (city, region, country string, remoteOnly bool) {
	loc = strings.TrimSpace(loc)
	if loc == "" {
		return "", "", "", false
	}
	low := strings.ToLower(loc)
	if low == "remote" || low == "anywhere" || low == "worldwide" {
		return "", "", "", true
	}
	// Strip parenthetical or trailing "(Remote)" / "| Remote".
	cleaned := remoteSuffixRe.ReplaceAllString(loc, "")
	cleaned = strings.TrimSpace(cleaned)
	if cleaned == "" {
		return "", "", "", true
	}
	rawParts := strings.Split(cleaned, ",")
	parts := make([]string, 0, len(rawParts))
	for _, p := range rawParts {
		if t := strings.TrimSpace(p); t != "" {
			parts = append(parts, t)
		}
	}
	switch len(parts) {
	case 0:
		return "", "", "", false
	case 1:
		return clampLen(parts[0], maxShortFieldLen), "", "", false
	case 2:
		city = clampLen(parts[0], maxShortFieldLen)
		second := parts[1]
		upper := strings.ToUpper(second)
		switch {
		case usStateCodes[upper]:
			return city, upper, "United States", false
		case canadaProvinceCodes[upper]:
			return city, upper, "Canada", false
		default:
			return city, "", clampLen(second, maxShortFieldLen), false
		}
	default:
		return clampLen(parts[0], maxShortFieldLen),
			clampLen(parts[1], maxShortFieldLen),
			clampLen(parts[len(parts)-1], maxShortFieldLen), false
	}
}

func isCurrentEndDate(end string) bool {
	low := strings.ToLower(strings.TrimSpace(end))
	switch low {
	case "present", "current", "now", "ongoing", "today":
		return true
	}
	return false
}

func parseResumeDate(raw string, now time.Time, isEnd bool) (time.Time, bool) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return time.Time{}, false
	}
	if isEnd && isCurrentEndDate(trimmed) {
		return now, true
	}
	// MM/YYYY or YYYY-MM
	if m := mmYYYYRe.FindStringSubmatch(trimmed); len(m) == 3 {
		month, _ := strconv.Atoi(m[1])
		year, _ := strconv.Atoi(m[2])
		if month >= 1 && month <= 12 {
			return time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC), true
		}
	}
	if m := yyyyMMRe.FindStringSubmatch(trimmed); len(m) == 3 {
		year, _ := strconv.Atoi(m[1])
		month, _ := strconv.Atoi(m[2])
		if month >= 1 && month <= 12 {
			return time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.UTC), true
		}
	}
	yearMatch := yearTokenRe.FindString(trimmed)
	if yearMatch == "" {
		return time.Time{}, false
	}
	year, err := strconv.Atoi(yearMatch)
	if err != nil {
		return time.Time{}, false
	}
	month := time.January
	if isEnd {
		month = time.December
	}
	for _, tok := range strings.Fields(strings.ToLower(nonAlphaRe.ReplaceAllString(trimmed, " "))) {
		if m, ok := monthNames[tok]; ok {
			month = m
			break
		}
	}
	return time.Date(year, month, 1, 0, 0, 0, 0, time.UTC), true
}

type dateSpan struct{ start, end time.Time }

func mergeYearsOfExperience(spans []dateSpan) int {
	if len(spans) == 0 {
		return 0
	}
	sort.Slice(spans, func(i, j int) bool {
		return spans[i].start.Before(spans[j].start)
	})
	merged := []dateSpan{spans[0]}
	for _, s := range spans[1:] {
		last := &merged[len(merged)-1]
		if !s.start.After(last.end) {
			if s.end.After(last.end) {
				last.end = s.end
			}
		} else {
			merged = append(merged, s)
		}
	}
	totalDays := 0.0
	for _, s := range merged {
		totalDays += s.end.Sub(s.start).Hours() / 24.0
	}
	years := int(math.Round(totalDays / 365.25))
	if years < 1 && totalDays >= 90 {
		years = 1
	}
	if years > 45 {
		years = 45
	}
	return years
}

func inferSeniorityLevel(headline, currentTitle string, years int) string {
	combined := strings.ToLower(strings.TrimSpace(headline + " " + currentTitle))
	switch {
	case strings.Contains(combined, "vp ") || strings.Contains(combined, "vice president") || strings.Contains(combined, "cto") || strings.Contains(combined, "chief "):
		return "executive"
	case strings.Contains(combined, "director"):
		return "director"
	case strings.Contains(combined, "principal") || strings.Contains(combined, "distinguished"):
		return "principal"
	case strings.Contains(combined, "staff"):
		return "staff"
	case strings.Contains(combined, "manager") || strings.Contains(combined, "head of"):
		return "manager"
	case strings.Contains(combined, "lead") || strings.Contains(combined, "tech lead"):
		return "lead"
	case strings.Contains(combined, "senior") || strings.Contains(combined, "sr.") || strings.HasPrefix(combined, "sr "):
		return "senior"
	case strings.Contains(combined, "intern"):
		return "intern"
	case strings.Contains(combined, "junior") || strings.Contains(combined, "jr.") || strings.Contains(combined, "entry"):
		return "junior"
	}
	switch {
	case years >= 10:
		return "staff"
	case years >= 5:
		return "senior"
	case years >= 2:
		return "mid"
	case years >= 1:
		return "junior"
	default:
		return ""
	}
}

func extractGPAFromText(text string) (gpa float64, scale float64, ok bool) {
	if m := gpaFractionRe.FindStringSubmatch(text); len(m) == 3 {
		g, err1 := strconv.ParseFloat(m[1], 64)
		s, err2 := strconv.ParseFloat(m[2], 64)
		if err1 == nil && err2 == nil && g > 0 && s > 0 && g <= s && s <= 100 {
			return math.Round(g*100) / 100, math.Round(s*100) / 100, true
		}
	}
	if m := gpaSingleRe.FindStringSubmatch(text); len(m) == 2 {
		g, err := strconv.ParseFloat(m[1], 64)
		if err == nil && g > 0 && g <= 4.3 {
			scale := 4.0
			if g > 4.0 {
				scale = 4.3
			}
			return math.Round(g*100) / 100, scale, true
		}
	}
	return 0, 0, false
}

func buildSmartSearchQuery(titles, skills []string) string {
	var parts []string
	if len(titles) > 0 {
		if _, label := titleFamily(titles[0]); label != "" {
			parts = append(parts, label)
		} else {
			parts = append(parts, titles[0])
		}
	}
	for i, s := range skills {
		if i >= 2 {
			break
		}
		if len(parts) > 0 && strings.Contains(strings.ToLower(parts[0]), strings.ToLower(s)) {
			continue
		}
		parts = append(parts, s)
	}
	return clampLen(strings.TrimSpace(strings.Join(parts, " ")), 100)
}
