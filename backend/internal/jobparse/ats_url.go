package jobparse

import (
	"net/url"
	"regexp"
	"strings"
)

// ATSBoardRef identifies an employer's ATS provider and tenant/board token
// parsed purely from a URL string (no network requests).
type ATSBoardRef struct {
	Provider string
	Token    string
	NameHint string
}

var (
	plainBoardTokenRe   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`)
	dottedBoardTokenRe  = regexp.MustCompile(`^[A-Za-z0-9](?:[A-Za-z0-9_-]|\.[A-Za-z0-9_-]){0,127}$`)
	workdayBoardTokenRe = regexp.MustCompile(`^([a-z0-9][a-z0-9-]{0,62})\.(wd\d{1,3})/([A-Za-z0-9][A-Za-z0-9_-]{0,127})$`)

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

	workableReserved   = map[string]bool{"www": true, "jobs": true, "apply": true, "j": true, "api": true, "careers": true, "view": true}
	reservedSubdomains = map[string]bool{"www": true, "app": true, "api": true, "jobs": true, "careers": true}
)

var knownATSProviders = map[string]bool{
	"greenhouse": true, "lever": true, "ashby": true, "workable": true, "recruitee": true,
	"smartrecruiters": true, "workday": true, "rippling": true, "gem": true, "breezy": true,
	"personio": true, "bamboohr": true, "eightfold": true, "oraclehcm": true, "amazon": true,
	"atlassian": true, "successfactors": true, "pinpoint": true, "teamtailor": true,
	"dover": true, "jazzhr": true, "jobvite": true, "comeet": true, "icims": true,
	"phenom": true, "taleo": true, "oorwin": true, "bullhorn": true, "career_jsonld": true,
}

// IsATSProvider reports whether provider is a recognized ATS identifier.
func IsATSProvider(provider string) bool {
	return knownATSProviders[strings.ToLower(strings.TrimSpace(provider))]
}

// ValidBoardToken reports whether token has a valid shape for provider.
func ValidBoardToken(provider, token string) bool {
	switch strings.ToLower(strings.TrimSpace(provider)) {
	case "workday":
		return workdayBoardTokenRe.MatchString(token)
	case "career_jsonld":
		u, err := url.Parse(strings.TrimSpace(token))
		return err == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Host != ""
	default:
		return dottedBoardTokenRe.MatchString(token)
	}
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

// ParseATSBoardURL extracts a known ATS provider + tenant/board token from a URL.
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
	full := u.String()
	host := strings.ToLower(u.Hostname())

	if m := greenhouseBoardRe.FindStringSubmatch(full); len(m) == 2 {
		tok := m[1]
		if strings.Contains(strings.ToLower(u.Path), "/embed/") {
			tok = strings.TrimSpace(u.Query().Get("for"))
		}
		if tok != "" && !strings.EqualFold(tok, "embed") && plainBoardTokenRe.MatchString(tok) {
			return ATSBoardRef{Provider: "greenhouse", Token: tok, NameHint: humanizeToken(tok)}, true
		}
		return ATSBoardRef{}, false
	}
	if m := leverBoardRe.FindStringSubmatch(full); len(m) == 2 {
		tok := strings.Trim(m[1], ".")
		return ATSBoardRef{Provider: "lever", Token: tok, NameHint: humanizeToken(tok)}, true
	}
	if m := ashbyBoardRe.FindStringSubmatch(full); len(m) == 2 {
		tok := strings.Trim(m[1], ".")
		return ATSBoardRef{Provider: "ashby", Token: tok, NameHint: humanizeToken(tok)}, true
	}
	if m := workdayHostRe.FindStringSubmatch(host); len(m) == 3 {
		parts := strings.Split(strings.Trim(u.Path, "/"), "/")
		if len(parts) > 0 && workdayLocaleRe.MatchString(parts[0]) {
			parts = parts[1:]
		}
		if len(parts) > 0 && parts[0] != "" && parts[0] != "wday" {
			tok := strings.ToLower(m[1]) + "." + strings.ToLower(m[2]) + "/" + parts[0]
			if workdayBoardTokenRe.MatchString(tok) {
				return ATSBoardRef{Provider: "workday", Token: tok, NameHint: humanizeToken(m[1])}, true
			}
		}
		return ATSBoardRef{}, false
	}
	if m := workableBoardRe.FindStringSubmatch(full); len(m) >= 1 {
		tok := ""
		if len(m) >= 2 && m[1] != "" {
			tok = m[1]
		} else if parts := strings.Split(strings.Trim(u.Path, "/"), "/"); len(parts) > 0 {
			tok = parts[0]
		}
		tok = strings.TrimSpace(tok)
		if tok != "" && !workableReserved[strings.ToLower(tok)] {
			return ATSBoardRef{Provider: "workable", Token: tok, NameHint: humanizeToken(tok)}, true
		}
		return ATSBoardRef{}, false
	}
	if m := recruiteeBoardRe.FindStringSubmatch(u.Host); len(m) == 2 && !strings.EqualFold(m[1], "www") {
		return ATSBoardRef{Provider: "recruitee", Token: m[1], NameHint: humanizeToken(m[1])}, true
	}
	if m := smartRecruitersRe.FindStringSubmatch(full); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		return ATSBoardRef{Provider: "smartrecruiters", Token: m[1], NameHint: humanizeToken(m[1])}, true
	}
	if m := ripplingBoardRe.FindStringSubmatch(full); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		return ATSBoardRef{Provider: "rippling", Token: m[1], NameHint: humanizeToken(m[1])}, true
	}
	if m := gemBoardRe.FindStringSubmatch(full); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		return ATSBoardRef{Provider: "gem", Token: m[1], NameHint: humanizeToken(m[1])}, true
	}
	for _, hSpec := range []struct {
		name string
		re   *regexp.Regexp
	}{
		{"breezy", breezyBoardRe},
		{"personio", personioBoardRe},
		{"bamboohr", bambooBoardRe},
		{"pinpoint", pinpointBoardRe},
		{"teamtailor", teamtailorBoardRe},
		{"jazzhr", jazzhrBoardRe},
	} {
		if m := hSpec.re.FindStringSubmatch(host); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
			return ATSBoardRef{Provider: hSpec.name, Token: strings.ToLower(m[1]), NameHint: humanizeToken(m[1])}, true
		}
	}
	if m := doverBoardRe.FindStringSubmatch(full); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		return ATSBoardRef{Provider: "dover", Token: m[1], NameHint: humanizeToken(m[1])}, true
	}
	if m := jobviteBoardRe.FindStringSubmatch(full); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		return ATSBoardRef{Provider: "jobvite", Token: m[1], NameHint: humanizeToken(m[1])}, true
	}
	if m := comeetBoardRe.FindStringSubmatch(full); len(m) == 3 {
		return ATSBoardRef{Provider: "comeet", Token: m[1] + "/" + m[2], NameHint: humanizeToken(m[2])}, true
	}
	if m := icimsHostRe.FindStringSubmatch(host); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		slug := strings.TrimPrefix(strings.TrimPrefix(strings.ToLower(m[1]), "careers-"), "jobs-")
		return ATSBoardRef{Provider: "icims", Token: host, NameHint: humanizeToken(slug)}, true
	}
	if m := taleoHostRe.FindStringSubmatch(host); len(m) == 2 && !reservedSubdomains[strings.ToLower(m[1])] {
		section := "ex"
		if sm := taleoSectionRe.FindStringSubmatch(u.Path); len(sm) == 2 && plainBoardTokenRe.MatchString(sm[1]) {
			section = sm[1]
		}
		return ATSBoardRef{Provider: "taleo", Token: host + "/" + section, NameHint: humanizeToken(m[1])}, true
	}
	return ATSBoardRef{}, false
}
