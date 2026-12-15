package resume

import (
	"encoding/json"
	"regexp"
	"strings"
	"unicode"

	"github.com/LinearBits/linear-job/internal/resumedates"
)

var (
	emailRe = regexp.MustCompile(`(?i)\b[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}\b`)
	// Candidate phones: require separators, parens, or a leading +, so bare years
	// like 2015-2019 and metrics like 1000000 are not treated as phone numbers.
	phoneRe = regexp.MustCompile(`(?:\+\d{1,3}[\s\-.]*)?(?:\(?\d{2,4}\)?[\s\-.]+\d{3}[\s\-.]+\d{4}|\(?\d{3}\)?[\s\-.]+\d{3}[\s\-.]+\d{4})`)
	// intlPhoneRe reads international numbers grouped any way ("+49 151 2345 6789",
	// "+44 20 7946 0958"); the leading + keeps years and metrics out of it.
	intlPhoneRe = regexp.MustCompile(`\+\d{1,3}(?:[\s.\-]?\(?\d{1,5}\)?){2,6}`)
	yearRangeRe = regexp.MustCompile(`^\d{4}\s*[-–—]\s*\d{4}$`)
	// locationRe is a "City, Region" place: letters on both sides of one comma.
	locationRe = regexp.MustCompile(`^[\p{L}][\p{L}\p{M} .'’\-]{1,40},\s*[\p{L}][\p{L}\p{M} .'’\-]{0,30}$`)
	// placeRe is a bare place name ("Berlin", "San Francisco", "Remote").
	placeRe = regexp.MustCompile(`^[\p{L}][\p{L}\p{M} .'’\-]{1,40}(?:,\s*[\p{L}][\p{L}\p{M} .'’\-]{0,30})?$`)
	// trailYearRe is a field's closing graduation date: ", 2016", ", May 2018",
	// "(Expected May 2025)", "Class of 2016". Group 1 is the date itself.
	trailYearRe = regexp.MustCompile(`(?i)[,\s(|·–—-]+(?:(?:expected|anticipated|graduated|graduating|grad\.?|class\s+of)\s+)?((?:` + monthPattern + `\s+)?(?:19|20)\d{2})\)?$`)
	degreeRe    = regexp.MustCompile(`(?i)(?:^|[\s(])(?:b\.?\s?s\.?c?\.?|b\.?\s?a\.?|b\.?\s?eng\.?|b\.?\s?tech|m\.?\s?s\.?c?\.?|m\.?\s?a\.?|m\.?\s?eng\.?|m\.?\s?tech|mba|ph\.?\s?d\.?|(?:bachelor|master|associate)(?:['’]?s)?|doctor(?:ate)?|diploma|degree|grado|licenciatura|licence|diplôme|diplom|laurea|bacharelado|mestrado|doutorado|doctorado|doctorat|dottorato|بكالوريوس|ماجستير|دكتوراه|دبلوم|ليسانس)(?:$|[\s.,)])`)
	// bareDegreeRe is a degree with no field of study ("MBA", "Bachelor of
	// Science"): what follows it on the line is the field, not the school.
	bareDegreeRe = regexp.MustCompile(`(?i)^(?:b\.?\s?s\.?c?\.?|b\.?\s?a\.?|b\.?\s?eng\.?|b\.?\s?tech\.?|m\.?\s?s\.?c?\.?|m\.?\s?a\.?|m\.?\s?eng\.?|m\.?\s?tech\.?|mba|ph\.?\s?d\.?|(?:bachelor|master|associate)(?:['’]?s)?(?:\s+degree)?|doctor(?:ate)?|diploma|degree)(?:\s+(?:of|in)\s+(?:applied\s+)?(?:science|arts|fine\s+arts|engineering|technology|business(?:\s+administration)?|commerce|education|laws|philosophy|letters))?\.?$`)
	// gradeRe marks what a degree line adds after its field: a GPA or honours,
	// never a school.
	gradeRe = regexp.MustCompile(`(?i)\b(?:c?gpa|grade|honou?rs|cum\s+laude|magna|summa|first\s+class|distinction|dean['’]?s\s+list)\b`)
	// schoolRe starts a school's name in any supported language; \b marks ASCII
	// word edges only, so the start is a non-letter instead.
	schoolRe = regexp.MustCompile(`(?i)(?:^|[^\p{L}])(?:universit|college|institut|school|academy|polytechnic|hochschule|école|ecole|universidad|università|universidade|universiteit|politecnico|politécnic|facultad|faculdade|faculté|hogeschool|istituto|instituto|جامعة|الجامعة|كلية|معهد|أكاديمية)`)
	urlRe    = regexp.MustCompile(`(?i)\b(?:https?://|www\.)[^\s<>"']+|(?:linkedin|github)\.com/[^\s<>"']+`)
	// Role — Company | dates  OR  Company — Role | dates
	expHeaderRe = regexp.MustCompile(`(?i)^(.{2,80}?)(?:\s*—\s*|\s*--\s*|\s+[-–]\s+|\s+@\s+|\s*\|\s*)(.{2,80}?)(?:\s*[|·•]\s*(.+))?$`)
	// emptyBracketsRe is what a header's "(2021 – Present)" leaves once the
	// date range is cut out of it.
	emptyBracketsRe = regexp.MustCompile(`\(\s*\)|\[\s*\]`)
	// dateRangeRe is a localized "start – end" range (dates_locale.go).
	dateRangeRe = resumedates.NewDateRanges()
)

type sectionKind string

const (
	sectionSummary  sectionKind = "summary"
	sectionSkills   sectionKind = "skills"
	sectionExp      sectionKind = "experience"
	sectionProjects sectionKind = "projects"
	sectionEdu      sectionKind = "education"
	sectionCerts    sectionKind = "certifications"
	sectionOther    sectionKind = "other"
)

// BasicMappingFromText builds an editable mapping without AI by splitting common
// résumé section headers and pulling contact fields from the raw text.
// Used when the account lacks FeatureAIResume (Free/Starter).
func BasicMappingFromText(rawText, title string) (json.RawMessage, error) {
	text := strings.ReplaceAll(rawText, "\r\n", "\n")
	text = strings.TrimSpace(text)
	header := contactHeaderRegion(text)

	name := pickContactName(text, title)
	contact := Contact{
		Name:     name,
		Headline: pickHeadline(header, name),
		Email:    firstMatch(emailRe, header),
		Phone:    extractPhone(header),
		Location: pickLocation(header, name),
		Links:    uniqueNonEmpty(urlRe.FindAllString(header, 8)),
	}
	if contact.Email == "" {
		contact.Email = firstMatch(emailRe, text)
	}
	if contact.Phone == "" {
		contact.Phone = extractPhone(text)
	}
	if len(contact.Links) == 0 {
		contact.Links = uniqueNonEmpty(urlRe.FindAllString(text, 8))
	}

	sections := splitResumeSections(text)
	summary := strings.TrimSpace(sections[sectionSummary])
	if summary == "" {
		summary = fallbackSummary(text)
	}
	summary = truncateRunes(joinWrappedLines(summary), 1200)

	m := Mapping{
		Contact:        contact,
		Summary:        summary,
		Skills:         parseSkillsSection(sections[sectionSkills]),
		Experience:     parseExperienceSection(sections[sectionExp]),
		Projects:       parseProjectsSection(sections[sectionProjects]),
		Education:      parseEducationSection(sections[sectionEdu]),
		Certifications: parseCertificationsSection(sections[sectionCerts]),
	}
	return json.Marshal(m)
}

// contactHeaderRegion returns the first handful of non-empty lines, where name /
// email / phone / links usually live — before experience bodies introduce dates
// and metrics that look phone-like.
func contactHeaderRegion(text string) string {
	var lines []string
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if looksLikeSectionHeader(line) && len(lines) > 0 {
			break
		}
		lines = append(lines, line)
		if len(lines) >= 10 {
			break
		}
	}
	return strings.Join(lines, "\n")
}

func pickContactName(text, title string) string {
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		if looksLikeSectionHeader(line) || emailRe.MatchString(line) || extractPhone(line) != "" {
			continue
		}
		if len([]rune(line)) > 60 || strings.Count(line, " ") > 5 {
			continue
		}
		// Prefer a human-looking first line over a filename-ish title.
		if !strings.Contains(line, "_") && !strings.Contains(line, "/") {
			return line
		}
	}
	name := strings.TrimSpace(title)
	if name == "" || name == "My Resume" {
		return "Resume"
	}
	return name
}

func truncateRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}

// headerSegments splits the contact block into its pieces: a line such as
// "Senior Engineer · Berlin, Germany · jo@example.com" holds three.
func headerSegments(line string) []string {
	parts := strings.FieldsFunc(line, func(r rune) bool {
		return r == '·' || r == '•' || r == '|' || r == '\u2022'
	})
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if part = strings.TrimSpace(part); part != "" {
			out = append(out, part)
		}
	}
	return out
}

// contactNoise is a segment that is plainly a way to reach someone, not a
// place or a title.
func contactNoise(segment string) bool {
	return emailRe.MatchString(segment) || urlRe.MatchString(segment) || extractPhone(segment) != "" ||
		strings.ContainsAny(segment, "@/0123456789")
}

// pickLocation finds "City, Region" (or "Remote") in the contact block. The
// name line is never read ("Jane Doe, MBA"), and the last part has to be a
// known region ("TX", "Germany", "Ontario"), so neither a credential
// ("Registered Nurse, ICU") nor a skills list ("Go, Java, SQL") is taken for a
// place (see regionalPlace).
func pickLocation(header, name string) string {
	for _, line := range strings.Split(header, "\n") {
		line = strings.TrimSpace(line)
		if name != "" && strings.HasPrefix(line, name) {
			continue
		}
		segments := headerSegments(line)
		for _, segment := range segments {
			// "Austin, TX 78701": the postal code is not part of the place.
			segment = postalCodeRe.ReplaceAllString(segment, "$1")
			if contactNoise(segment) || looksLikeRole(segment) {
				continue
			}
			if strings.EqualFold(segment, "remote") {
				return "Remote"
			}
			if place := regionalPlace(segment); place != "" {
				return place
			}
		}
	}
	return ""
}

// postalCodeRe is a place followed by its US ZIP, Indian PIN or Canadian
// postal code; group 1 is the place.
var postalCodeRe = regexp.MustCompile(`^(\p{L}[^0-9@/]*,\s*\p{L}[^0-9@/]*?)\s+(?:\d{5}(?:-\d{4})?|\d{6}|[A-Z]\d[A-Z]\s?\d[A-Z]\d)$`)

// regionalPlace returns segment when it is "City, Region" or "City, Region,
// Country" ("Austin, TX", "Hyderabad, Telangana, India", "New York, NY,
// USA"): every part after the city has to be a known region, so
// a credential ("Registered Nurse, ICU") or a skills list ("Go, Java, SQL")
// never reads as one.
func regionalPlace(segment string) string {
	parts := strings.Split(segment, ",")
	switch len(parts) {
	case 2:
		if !locationRe.MatchString(segment) {
			return ""
		}
	case 3:
		for _, part := range parts {
			if !placeRe.MatchString(strings.TrimSpace(part)) {
				return ""
			}
		}
		if !looksLikeRegion(parts[1]) {
			return ""
		}
	default:
		return ""
	}
	if looksLikeRegion(parts[len(parts)-1]) && isPlaceName(strings.TrimSpace(parts[0])) {
		return segment
	}
	return ""
}

// regionCodes are state, province and country abbreviations, matched as written
// (upper case), so "TX" is a region and "tx" is not.
var regionCodes = setOf(
	"AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA",
	"KS", "KY", "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM",
	"NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA",
	"WV", "WI", "WY", "PR",
	"AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT",
	"NSW", "VIC", "QLD", "TAS", "ACT",
	"US", "USA", "UK", "UAE", "EU",
)

// regionNames are countries, states and provinces, matched case-insensitively.
var regionNames = setOf(
	"alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware",
	"florida", "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky",
	"louisiana", "maine", "maryland", "massachusetts", "michigan", "minnesota", "mississippi",
	"missouri", "montana", "nebraska", "nevada", "new hampshire", "new jersey", "new mexico",
	"new york", "north carolina", "north dakota", "ohio", "oklahoma", "oregon", "pennsylvania",
	"rhode island", "south carolina", "south dakota", "tennessee", "texas", "utah", "vermont",
	"virginia", "washington", "west virginia", "wisconsin", "wyoming", "district of columbia",
	"alberta", "british columbia", "manitoba", "new brunswick", "newfoundland", "nova scotia",
	"ontario", "quebec", "québec", "saskatchewan", "new south wales", "victoria", "queensland",
	"western australia", "south australia", "tasmania", "england", "scotland", "wales",
	"northern ireland", "bavaria", "bayern", "karnataka", "maharashtra", "tamil nadu", "telangana",
	"delhi", "haryana", "kerala", "west bengal", "gujarat",
	"united states", "united states of america", "united kingdom", "canada", "mexico", "brazil",
	"argentina", "chile", "colombia", "peru", "germany", "deutschland", "france", "spain", "españa",
	"portugal", "italy", "italia", "netherlands", "the netherlands", "belgium", "switzerland",
	"austria", "österreich", "ireland", "denmark", "sweden", "norway", "finland", "iceland", "poland",
	"polska", "czechia", "czech republic", "slovakia", "hungary", "romania", "bulgaria", "greece",
	"croatia", "serbia", "slovenia", "estonia", "latvia", "lithuania", "ukraine", "turkey", "türkiye",
	"israel", "egypt", "morocco", "nigeria", "kenya", "ghana", "south africa", "ethiopia", "tunisia",
	"saudi arabia", "united arab emirates", "qatar", "kuwait", "bahrain", "oman", "jordan", "lebanon",
	"pakistan", "india", "bangladesh", "sri lanka", "nepal", "china", "hong kong", "taiwan", "japan",
	"south korea", "korea", "singapore", "malaysia", "indonesia", "thailand", "vietnam", "philippines",
	"australia", "new zealand",
)

func setOf(items ...string) map[string]struct{} {
	out := make(map[string]struct{}, len(items))
	for _, item := range items {
		out[item] = struct{}{}
	}
	return out
}

// looksLikeRegion reports whether s names a state, province or country.
func looksLikeRegion(s string) bool {
	s = strings.TrimSpace(strings.TrimRight(strings.TrimSpace(s), "."))
	if _, ok := regionCodes[s]; ok {
		return true
	}
	_, ok := regionNames[strings.ToLower(s)]
	return ok
}

// placeParticles are the lower-case words a place name may hold ("Rio de
// Janeiro", "Frankfurt am Main").
var placeParticles = setOf("de", "da", "do", "dos", "das", "del", "la", "le", "les", "am", "an", "im", "on", "upon", "sur", "di", "van", "von", "of", "y")

// isPlaceName reports a short run of capitalised words, the shape of a
// place name rather than a phrase ("Led migration").
func isPlaceName(s string) bool {
	words := strings.Fields(s)
	if len(words) == 0 || len(words) > 4 {
		return false
	}
	for i, word := range words {
		first := []rune(word)[0]
		if unicode.IsUpper(first) {
			continue
		}
		if _, ok := placeParticles[strings.ToLower(word)]; ok && i > 0 {
			continue
		}
		return false
	}
	return true
}

// employmentWords describe how a job was held, not where.
var employmentWords = setOf(
	"full-time", "full time", "fulltime", "part-time", "part time", "contract", "contractor",
	"freelance", "freelancer", "internship", "intern", "temporary", "temp", "permanent", "hybrid",
	"on-site", "onsite", "on site", "seasonal", "volunteer", "self-employed", "consultant", "consulting",
)

// looksLikePlace is a job's location: "Berlin", "San Francisco, CA",
// "Remote". Never how the job was held ("Full-time") or a phrase.
func looksLikePlace(s string) bool {
	s = strings.TrimSpace(s)
	if strings.EqualFold(s, "remote") {
		return true
	}
	if !placeRe.MatchString(s) || looksLikeRole(s) {
		return false
	}
	if _, ok := employmentWords[strings.ToLower(s)]; ok {
		return false
	}
	if city, region, ok := strings.Cut(s, ","); ok {
		return isPlaceName(city) && (looksLikeRegion(region) || isPlaceName(region))
	}
	return isPlaceName(s)
}

// pickHeadline is the title under the name ("Senior Backend Engineer"), read
// only from the two lines right after it so a role in the body never leaks up.
func pickHeadline(header, name string) string {
	lines := nonEmptyLines(header)
	start := 0
	for i, line := range lines {
		if line == name {
			start = i + 1
			break
		}
	}
	for i := start; i < len(lines) && i < start+2; i++ {
		for _, segment := range headerSegments(lines[i]) {
			if contactNoise(segment) || len([]rune(segment)) > 60 || dateRangeRe.MatchString(segment) {
				continue
			}
			if looksLikeRole(segment) && !expHeaderRe.MatchString(segment) {
				return segment
			}
		}
	}
	return ""
}

// joinWrappedLines folds a PDF's visual line wraps back into sentences: a line
// that starts lower-case after one that did not end a sentence is the same
// sentence. Real line breaks (a headline over a paragraph) stay.
func joinWrappedLines(text string) string {
	lines := strings.Split(text, "\n")
	out := make([]string, 0, len(lines))
	var cur strings.Builder
	flush := func() {
		if cur.Len() > 0 {
			out = append(out, cur.String())
			cur.Reset()
		}
	}
	for _, line := range lines {
		line = strings.TrimSpace(line)
		if cur.Len() > 0 && line != "" && !endsSentence(cur.String()) && startsLowerCase(line) {
			cur.WriteByte(' ')
			cur.WriteString(line)
			continue
		}
		flush()
		if line == "" {
			out = append(out, "")
		} else {
			cur.WriteString(line)
		}
	}
	flush()
	return strings.TrimSpace(strings.Join(out, "\n"))
}

func fallbackSummary(text string) string {
	var lines []string
	for _, line := range strings.Split(text, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || looksLikeSectionHeader(line) {
			if len(lines) > 0 {
				break
			}
			continue
		}
		if emailRe.MatchString(line) || extractPhone(line) != "" {
			continue
		}
		lines = append(lines, line)
		if len(lines) >= 4 {
			break
		}
	}
	return strings.Join(lines, "\n")
}

func splitResumeSections(text string) map[sectionKind]string {
	out := map[sectionKind]string{
		sectionSummary:  "",
		sectionSkills:   "",
		sectionExp:      "",
		sectionProjects: "",
		sectionEdu:      "",
		sectionCerts:    "",
		sectionOther:    "",
	}
	current := sectionOther
	var buf strings.Builder
	flush := func() {
		out[current] = strings.TrimSpace(out[current] + "\n" + buf.String())
		buf.Reset()
	}

	for _, line := range strings.Split(text, "\n") {
		if kind, ok := classifySectionHeader(line); ok {
			flush()
			current = kind
			continue
		}
		if buf.Len() > 0 {
			buf.WriteByte('\n')
		}
		buf.WriteString(line)
	}
	flush()
	return out
}

func looksLikeSectionHeader(line string) bool {
	_, ok := classifySectionHeader(line)
	return ok
}

func classifySectionHeader(line string) (sectionKind, bool) {
	s := strings.TrimSpace(line)
	if s == "" || len(s) > 48 {
		return "", false
	}
	// Headers are usually short title-case / ALL CAPS lines, sometimes with trailing colon.
	s = strings.TrimRight(s, ":")
	compact := strings.ToLower(strings.Join(strings.Fields(s), " "))
	switch compact {
	case "summary", "professional summary", "profile", "about", "about me", "objective", "career objective":
		return sectionSummary, true
	case "skills", "technical skills", "core skills", "key skills", "technologies", "tech stack", "expertise":
		return sectionSkills, true
	case "experience", "work experience", "professional experience", "employment", "work history", "employment history":
		return sectionExp, true
	case "projects", "personal projects", "selected projects", "key projects":
		return sectionProjects, true
	case "education", "academic background", "academics":
		return sectionEdu, true
	case "certifications", "certificates", "licenses", "licenses & certifications", "licenses and certifications":
		return sectionCerts, true
	default:
		kind, ok := localizedSectionHeaders[compact]
		return kind, ok
	}
}

func nonEmptyLines(s string) []string {
	var out []string
	for _, line := range strings.Split(s, "\n") {
		line = strings.TrimSpace(line)
		if line != "" {
			out = append(out, line)
		}
	}
	return out
}

func firstMatch(re *regexp.Regexp, s string) string {
	return strings.TrimSpace(re.FindString(s))
}

func extractPhone(s string) string {
	for _, cand := range intlPhoneRe.FindAllString(s, -1) {
		if phone := normalizePhone(cand); phone != "" {
			return phone
		}
	}
	for _, cand := range phoneRe.FindAllString(s, -1) {
		if phone := normalizePhone(cand); phone != "" {
			return phone
		}
	}
	return ""
}

func normalizePhone(s string) string {
	s = strings.TrimSpace(s)
	if s == "" || yearRangeRe.MatchString(s) {
		return ""
	}
	digits := 0
	for _, r := range s {
		if unicode.IsDigit(r) {
			digits++
		}
	}
	// Real phones are typically 10–15 digits; reject short year spans and long IDs.
	if digits < 10 || digits > 15 {
		return ""
	}
	return s
}

func uniqueNonEmpty(in []string) []string {
	seen := make(map[string]struct{}, len(in))
	out := make([]string, 0, len(in))
	for _, s := range in {
		s = strings.TrimSpace(s)
		s = strings.TrimRight(s, ".,);]")
		if s == "" {
			continue
		}
		key := strings.ToLower(s)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, s)
	}
	return out
}
