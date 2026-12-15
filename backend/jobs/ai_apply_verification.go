package jobs

import (
	"net"
	netmail "net/mail"
	"net/netip"
	"net/url"
	"strings"

	"github.com/LinearBits/linear-bits/shared/netguard"
)

func isPublicApplyHost(host string) bool {
	if host == "" || host == "localhost" ||
		strings.HasSuffix(host, ".localhost") ||
		strings.HasSuffix(host, ".local") ||
		strings.HasSuffix(host, ".internal") ||
		strings.HasSuffix(host, ".home.arpa") {
		return false
	}
	ipCandidate := host
	if base, _, hasZone := strings.Cut(ipCandidate, "%"); hasZone {
		ipCandidate = base
	}
	if addr, err := netip.ParseAddr(ipCandidate); err == nil {
		return !netguard.IsBlockedAddr(addr)
	}
	if ip := net.ParseIP(ipCandidate); ip != nil {
		return netguard.IsPublicIP(ip)
	}
	// Reject single-label intranet hostnames and obfuscated numeric IPv4 forms
	// (e.g., 127.1, 0177.0.0.1, 0x7f.0.0.1, 2130706433) whose final label is not
	// a valid alphabetic/punycode DNS TLD.
	dot := strings.LastIndexByte(host, '.')
	if dot <= 0 || dot >= len(host)-1 {
		return false
	}
	tld := host[dot+1:]
	if len(tld) < 2 || tld[0] < 'a' || tld[0] > 'z' {
		return false
	}
	return true
}

// atsVerificationDomains lists known legitimate mail/verification registrable
// domains for each supported ATS provider.
var atsVerificationDomains = map[string][]string{
	"workday":         {"myworkdayjobs.com", "myworkday.com", "workday.com", "myworkdaysite.com"},
	"greenhouse":      {"greenhouse.io", "greenhouse-mail.io"},
	"lever":           {"lever.co"},
	"ashby":           {"ashbyhq.com"},
	"icims":           {"icims.com"},
	"smartrecruiters": {"smartrecruiters.com"},
	"workable":        {"workable.com", "workablemail.com"},
	"taleo":           {"taleo.net", "oraclecloud.com", "oracle.com"},
	"oraclehcm":       {"oraclecloud.com", "oracle.com"},
	"successfactors":  {"successfactors.com", "successfactors.eu", "sap.com", "sapsf.com", "sapsf.eu"},
	"bamboohr":        {"bamboohr.com"},
	"jobvite":         {"jobvite.com"},
	"breezy":          {"breezy.hr"},
	"recruitee":       {"recruitee.com"},
	"rippling":        {"rippling.com"},
	"personio":        {"personio.de", "personio.com"},
	"teamtailor":      {"teamtailor.com"},
	"pinpoint":        {"pinpointhq.com"},
	"dover":           {"dover.com", "dover.io"},
	"jazzhr":          {"applytojob.com", "jazzhr.com"},
	"phenom":          {"phenompro.com", "phenompeople.com", "phenom.com"},
	"eightfold":       {"eightfold.ai"},
	"gem":             {"gem.com"},
	"comeet":          {"comeet.co", "comeet-notifications.com"},
	"amazon":          {"amazon.jobs", "amazon.com"},
	"atlassian":       {"atlassian.com"},
	"bullhorn":        {"bullhornstaffing.com", "bullhorn.com"},
	"oorwin":          {"oorwin.com"},
}

var multiPartPublicSuffixes = map[string]bool{
	"co.uk": true, "org.uk": true, "ac.uk": true, "gov.uk": true,
	"com.au": true, "net.au": true, "org.au": true,
	"co.jp": true, "ne.jp": true, "or.jp": true,
	"co.nz": true, "com.br": true, "com.sg": true, "co.in": true,
	"com.mx": true, "co.za": true, "com.hk": true, "com.tw": true,
	"co.il": true, "co.kr": true, "com.tr": true, "com.cn": true,
	"com.ar": true, "com.my": true, "com.ph": true,
}

func registrableDomain(host string) string {
	h := strings.ToLower(strings.TrimSuffix(strings.TrimSpace(host), "."))
	if h == "" {
		return ""
	}
	if _, err := netip.ParseAddr(h); err == nil {
		return h
	}
	parts := strings.Split(h, ".")
	if len(parts) < 2 {
		return ""
	}
	last2 := parts[len(parts)-2] + "." + parts[len(parts)-1]
	if len(parts) >= 3 && multiPartPublicSuffixes[last2] {
		return parts[len(parts)-3] + "." + last2
	}
	return last2
}

func emailSenderDomain(from string) string {
	from = strings.TrimSpace(from)
	if from == "" {
		return ""
	}
	addr := from
	if parsed, err := netmail.ParseAddress(from); err == nil && parsed != nil {
		addr = parsed.Address
	}
	_, domain, ok := strings.Cut(strings.TrimSpace(addr), "@")
	if !ok {
		return ""
	}
	return registrableDomain(domain)
}

func allowedVerificationDomains(run *AIApplyRun) map[string]bool {
	allowed := map[string]bool{}
	if run == nil {
		return allowed
	}
	addHost := func(host string) {
		if d := registrableDomain(host); d != "" {
			allowed[d] = true
		}
	}
	addProvider := func(provider string) {
		for _, d := range atsVerificationDomains[strings.ToLower(strings.TrimSpace(provider))] {
			allowed[d] = true
		}
	}
	if u, err := url.Parse(strings.TrimSpace(run.ApplyURL)); err == nil && u.Hostname() != "" {
		addHost(u.Hostname())
	}
	if run.SiteKey != "" {
		provider, target, hasColon := strings.Cut(strings.TrimSpace(run.SiteKey), ":")
		if hasColon {
			addProvider(provider)
			if strings.Contains(target, ".") {
				addHost(target)
			}
		} else if strings.Contains(provider, ".") {
			addHost(provider)
		}
	}
	addProvider(run.ATSProvider)
	return allowed
}

// extractVerificationForRun correlates a verification email against run's
// ApplyURL / SiteKey / ATSProvider so unrelated or attacker-sent emails cannot
// hijack verification codes or links for an active AI Apply run.
func extractVerificationForRun(m inboundApplyMail, run *AIApplyRun) (code, link string) {
	allowed := allowedVerificationDomains(run)
	if len(allowed) == 0 {
		return "", ""
	}
	senderDomain := emailSenderDomain(m.From)
	if senderDomain == "" || !allowed[senderDomain] {
		return "", ""
	}
	return extractVerificationFiltered(m, func(candidate string) bool {
		u, err := url.Parse(candidate)
		if err != nil {
			return false
		}
		d := registrableDomain(u.Hostname())
		return d != "" && allowed[d]
	})
}

// pickOptionMatch enforces whole-word prefix boundaries and rejects ambiguous
// multi-option prefix matches.
func pickOptionMatch(a string, options []string) string {
	var match string
	hits := 0
	for _, o := range options {
		n := normalizeQuestion(o)
		if n != "" && (strings.HasPrefix(n, a+" ") || strings.HasPrefix(a, n+" ")) {
			match = o
			hits++
		}
	}
	if hits == 1 {
		return match
	}
	if hits > 1 {
		return ""
	}
	lead := strings.Fields(a)[0]
	if lead == "yes" || lead == "no" {
		var leadMatch string
		leadHits := 0
		for _, o := range options {
			oNorm := normalizeQuestion(o)
			if oNorm == lead || strings.HasPrefix(oNorm, lead+" ") {
				leadMatch = o
				leadHits++
			}
		}
		if leadHits == 1 {
			return leadMatch
		}
	}
	return ""
}
