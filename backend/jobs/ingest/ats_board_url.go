package ingest

import (
	"net/url"
	"regexp"
	"strings"
)

// ATSBoardRef is a public company board that ProcessCompany can poll.
type ATSBoardRef struct {
	Provider string
	Token    string
	NameHint string
}

var (
	greenhouseBoardRe = regexp.MustCompile(`(?i)(?:boards(?:-api)?\.greenhouse\.io|job-boards\.greenhouse\.io)/(?:v1/boards/)?(?:embed/)?([a-zA-Z0-9_-]+)`)
	leverBoardRe      = regexp.MustCompile(`(?i)jobs\.lever\.co/([a-zA-Z0-9._-]+)`)
	ashbyBoardRe      = regexp.MustCompile(`(?i)(?:jobs\.ashbyhq\.com|api\.ashbyhq\.com/posting-api/job-board)/([a-zA-Z0-9._-]+)`)
	workableBoardRe   = regexp.MustCompile(`(?i)(?:apply\.workable\.com|([a-zA-Z0-9-]+)\.workable\.com)`)
	recruiteeBoardRe  = regexp.MustCompile(`(?i)([a-zA-Z0-9-]+)\.recruitee\.com`)
	smartRecruitersRe = regexp.MustCompile(`(?i)(?:jobs|careers)\.smartrecruiters\.com/([a-zA-Z0-9_-]+)`)
	ripplingBoardRe   = regexp.MustCompile(`(?i)ats\.rippling\.com/([a-zA-Z0-9_-]+)`)
	gemBoardRe        = regexp.MustCompile(`(?i)jobs\.gem\.com/([a-zA-Z0-9_-]+)`)
	breezyBoardRe     = regexp.MustCompile(`(?i)^([a-zA-Z0-9-]+)\.breezy\.hr$`)
	personioBoardRe   = regexp.MustCompile(`(?i)^([a-zA-Z0-9-]+)\.jobs\.personio\.(?:de|com)$`)
	bambooBoardRe     = regexp.MustCompile(`(?i)^([a-zA-Z0-9-]+)\.bamboohr\.com$`)
	workdayHostRe     = regexp.MustCompile(`(?i)^([a-z0-9-]+)\.(wd\d{1,3})\.myworkdayjobs\.com$`)
	workdayLocaleRe   = regexp.MustCompile(`^[a-z]{2}-[A-Z]{2}$`)
	pinpointBoardRe   = regexp.MustCompile(`(?i)^([a-z0-9-]+)\.pinpointhq\.com$`)
	teamtailorBoardRe = regexp.MustCompile(`(?i)^(?:(?:careers|jobs)\.)?([a-z0-9-]+)\.teamtailor\.com$`)
	doverBoardRe      = regexp.MustCompile(`(?i)app\.dover\.(?:com|io)/(?:apply|jobs)/([a-zA-Z0-9._-]+)`)
	jazzhrBoardRe     = regexp.MustCompile(`(?i)^([a-z0-9-]+)\.applytojob\.com$`)
	jobviteBoardRe    = regexp.MustCompile(`(?i)jobs\.jobvite\.com/([a-zA-Z0-9_-]+)`)
	comeetBoardRe     = regexp.MustCompile(`(?i)(?:www\.)?comeet\.com/jobs/([a-zA-Z0-9._-]+)/([a-zA-Z0-9._-]+)`)
	icimsHostRe       = regexp.MustCompile(`(?i)^([a-z0-9-]+)\.icims\.com$`)
	taleoHostRe       = regexp.MustCompile(`(?i)^([a-z0-9-]+)\.taleo\.net$`)
	taleoSectionRe    = regexp.MustCompile(`(?i)/careersection/([a-z0-9_-]+)`)
)

// workableReserved are Workable path and host labels that are not accounts.
var workableReserved = map[string]bool{
	"www": true, "jobs": true, "apply": true, "j": true, "api": true, "careers": true, "view": true,
}

// reservedSubdomains are hosts that belong to the ATS itself, never a board.
var reservedSubdomains = map[string]bool{"www": true, "app": true, "api": true, "jobs": true, "careers": true}

// ParseATSBoardURL extracts a pollable ATS provider + board token from a
// careers/apply URL. Returns ok=false when the host is unrecognized (LinkedIn,
// Indeed, generic marketing pages, etc.).
func ParseATSBoardURL(raw string) (ATSBoardRef, bool) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ATSBoardRef{}, false
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return ATSBoardRef{}, false
	}
	input := boardURL{u: u, full: u.String(), host: strings.ToLower(u.Hostname())}
	for _, provider := range urlProviders {
		if ref, matched := provider.parse(input); matched {
			if ref.Token == "" {
				return ATSBoardRef{}, false
			}
			ref.Provider = provider.name
			return ref, true
		}
	}
	return ATSBoardRef{}, false
}

type boardURL struct {
	u          *url.URL
	full, host string
}

func namedBoard(token string) ATSBoardRef {
	return ATSBoardRef{Token: token, NameHint: humanizeToken(token)}
}

func slugBoard(re *regexp.Regexp) boardParser {
	return func(input boardURL) (ATSBoardRef, bool) {
		if m := re.FindStringSubmatch(input.full); len(m) == 2 {
			return namedBoard(strings.Trim(m[1], ".")), true
		}
		return ATSBoardRef{}, false
	}
}

func pathBoard(re *regexp.Regexp) boardParser {
	return func(input boardURL) (ATSBoardRef, bool) {
		if m := re.FindStringSubmatch(input.full); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
			return namedBoard(m[1]), true
		}
		return ATSBoardRef{}, false
	}
}

func hostBoard(re *regexp.Regexp) boardParser {
	return func(input boardURL) (ATSBoardRef, bool) {
		if m := re.FindStringSubmatch(input.host); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
			return ATSBoardRef{Token: strings.ToLower(m[1]), NameHint: humanizeToken(m[1])}, true
		}
		return ATSBoardRef{}, false
	}
}

func parseOorwinBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	host := input.host
	if (u.Scheme == "https" || u.Scheme == "http") && strings.HasPrefix(u.Path, "/careers/") {
		for _, suffix := range []string{".oorwin.com", ".oorwin.ai"} {
			if strings.HasSuffix(host, suffix) && u.User == nil && u.Port() == "" {
				tenant := strings.TrimSuffix(host, suffix)
				if validOorwinToken(tenant) {
					return ATSBoardRef{Token: tenant}, true
				}
			}
		}
	}
	return ATSBoardRef{}, false
}

func parseBullhornBoard(input boardURL) (ATSBoardRef, bool) {
	full := input.full
	if validBullhornPortal(full) {
		return ATSBoardRef{Token: strings.TrimRight(full, "/") + "/"}, true
	}
	return ATSBoardRef{}, false
}

func parseJobDivaBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	if feedURL, ok := jobDivaFeedURL(u); ok {
		return ATSBoardRef{Token: feedURL}, true
	}
	return ATSBoardRef{}, false
}

func parseGreenhouseBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	full := input.full
	if m := greenhouseBoardRe.FindStringSubmatch(full); len(m) == 2 {
		token := m[1]
		// Embedded boards name the board in ?for= ("/embed/job_app?for=acme").
		if strings.Contains(strings.ToLower(u.Path), "/embed/") {
			token = strings.TrimSpace(u.Query().Get("for"))
		}
		if token == "" || strings.EqualFold(token, "embed") || !plainBoardTokenRe.MatchString(token) {
			return ATSBoardRef{}, true
		}
		return namedBoard(token), true
	}
	return ATSBoardRef{}, false
}

func parseWorkableBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	full := input.full
	if m := workableBoardRe.FindStringSubmatch(full); len(m) >= 1 {
		token := ""
		if len(m) >= 2 && m[1] != "" {
			token = m[1]
		} else {
			// apply.workable.com/{token}
			parts := strings.Split(strings.Trim(u.Path, "/"), "/")
			if len(parts) > 0 {
				token = parts[0]
			}
		}
		token = strings.TrimSpace(token)
		// "jobs.workable.com/view/…" is Workable's own job board and
		// "apply.workable.com/j/…" a job short link: neither names an account.
		if token == "" || workableReserved[strings.ToLower(token)] {
			return ATSBoardRef{}, true
		}
		return namedBoard(token), true
	}
	return ATSBoardRef{}, false
}

func parseRecruiteeBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	if m := recruiteeBoardRe.FindStringSubmatch(u.Host); len(m) == 2 {
		token := m[1]
		if strings.EqualFold(token, "www") {
			return ATSBoardRef{}, true
		}
		return namedBoard(token), true
	}
	return ATSBoardRef{}, false
}

func parseWorkdayBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	host := input.host
	if m := workdayHostRe.FindStringSubmatch(host); len(m) == 3 {
		parts := strings.Split(strings.Trim(u.Path, "/"), "/")
		if len(parts) > 0 && workdayLocaleRe.MatchString(parts[0]) {
			parts = parts[1:]
		}
		if len(parts) == 0 || parts[0] == "" || parts[0] == "wday" {
			return ATSBoardRef{}, true
		}
		token := strings.ToLower(m[1]) + "." + strings.ToLower(m[2]) + "/" + parts[0]
		if !ValidBoardToken("workday", token) {
			return ATSBoardRef{}, true
		}
		return ATSBoardRef{Token: token, NameHint: humanizeToken(m[1])}, true
	}
	return ATSBoardRef{}, false
}

func parseOracleBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	if ref, ok := parseOracleHCMBoardURL(u); ok {
		return ref, true
	}
	return ATSBoardRef{}, false
}

func parseComeetBoard(input boardURL) (ATSBoardRef, bool) {
	full := input.full
	if m := comeetBoardRe.FindStringSubmatch(full); len(m) == 3 {
		tok := m[1] + "/" + m[2]
		return ATSBoardRef{Token: tok, NameHint: humanizeToken(m[2])}, true
	}
	return ATSBoardRef{}, false
}

func parseICIMSBoard(input boardURL) (ATSBoardRef, bool) {
	host := input.host
	if m := icimsHostRe.FindStringSubmatch(host); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		slug := strings.TrimPrefix(strings.ToLower(m[1]), "careers-")
		slug = strings.TrimPrefix(slug, "jobs-")
		return ATSBoardRef{Token: host, NameHint: humanizeToken(slug)}, true
	}
	return ATSBoardRef{}, false
}

func parseTaleoBoard(input boardURL) (ATSBoardRef, bool) {
	u := input.u
	host := input.host
	if m := taleoHostRe.FindStringSubmatch(host); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		section := "ex"
		if sm := taleoSectionRe.FindStringSubmatch(u.Path); len(sm) == 2 && plainBoardTokenRe.MatchString(sm[1]) {
			section = sm[1]
		}
		return ATSBoardRef{Token: host + "/" + section, NameHint: humanizeToken(m[1])}, true
	}
	return ATSBoardRef{}, false
}

func humanizeToken(token string) string {
	token = strings.ReplaceAll(token, "-", " ")
	token = strings.ReplaceAll(token, "_", " ")
	parts := strings.Fields(token)
	for i, p := range parts {
		if p == "" {
			continue
		}
		parts[i] = strings.ToUpper(p[:1]) + strings.ToLower(p[1:])
	}
	return strings.Join(parts, " ")
}

var jobDivaHostRe = regexp.MustCompile(`^www[0-9]*\.jobdiva\.com$`)
var jobDivaTenantRe = regexp.MustCompile(`^[a-zA-Z0-9]{8,256}$`)

func jobDivaFeedURL(u *url.URL) (string, bool) {
	if (u.Scheme != "https" && u.Scheme != "http") || !jobDivaHostRe.MatchString(strings.ToLower(u.Hostname())) || u.User != nil || u.Port() != "" {
		return "", false
	}
	if !strings.HasPrefix(u.Path, "/portal/") && !strings.HasPrefix(u.Path, "/candidates/myjobs/") {
		return "", false
	}
	tenant := u.Query().Get("a")
	if !jobDivaTenantRe.MatchString(tenant) {
		return "", false
	}
	feed := url.URL{Scheme: "https", Host: strings.ToLower(u.Hostname()), Path: "/candidates/myjobs/getjobsrssfeed.jsp"}
	// JobDiva requires empty filter parameters too; omitting them returns an
	// empty HTTP 200 response rather than an RSS document.
	query := url.Values{"a": {tenant}, "noofjobs": {"100"}, "postype": {""}, "states": {""}, "zip": {""}, "miles": {"50"}, "country": {""}, "divisions": {""}, "SearchString": {""}}
	feed.RawQuery = query.Encode()
	return feed.String(), true
}
