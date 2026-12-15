package jobs

import (
	"net"
	netmail "net/mail"
	"net/netip"
	"net/url"
	"slices"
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
	if !ok || strings.ContainsAny(domain, " \t<>\"'(),;:[]\\@") {
		return ""
	}
	return registrableDomain(domain)
}

// consumerMailDomains are mailbox providers anyone can send from. A job
// clipped from webmail must not put them on a verification allowlist.
var consumerMailDomains = map[string]bool{
	"gmail.com": true, "googlemail.com": true, "yahoo.com": true, "outlook.com": true,
	"hotmail.com": true, "live.com": true, "msn.com": true, "icloud.com": true,
	"me.com": true, "aol.com": true, "proton.me": true, "protonmail.com": true,
	"gmx.com": true, "gmx.de": true, "mail.com": true, "yandex.com": true, "yandex.ru": true,
}

// verificationSite is one site the candidate applies through: an AI Apply
// run, or an application's page and apply link.
type verificationSite struct {
	applyURL, siteKey, atsProvider string
}

// verificationDomains is the registrable domains mail about sites may come
// from: each site's host, its SiteKey target and its ATS provider's mail
// domains.
func verificationDomains(sites ...verificationSite) map[string]bool {
	allowed := map[string]bool{}
	addHost := func(host string) {
		if d := registrableDomain(host); d != "" && !consumerMailDomains[d] {
			allowed[d] = true
		}
	}
	addProvider := func(provider string) {
		for _, d := range atsVerificationDomains[strings.ToLower(strings.TrimSpace(provider))] {
			allowed[d] = true
		}
	}
	for _, site := range sites {
		if u, err := url.Parse(strings.TrimSpace(site.applyURL)); err == nil && u.Hostname() != "" {
			addHost(u.Hostname())
		}
		if site.siteKey != "" {
			provider, target, hasColon := strings.Cut(strings.TrimSpace(site.siteKey), ":")
			if hasColon {
				addProvider(provider)
				if strings.Contains(target, ".") {
					addHost(target)
				}
			} else if strings.Contains(provider, ".") {
				addHost(provider)
			}
		}
		addProvider(site.atsProvider)
	}
	return allowed
}

// verifiedVerificationSender is the sender's registrable domain, and whether
// it is on allowed.
func verifiedVerificationSender(from string, allowed map[string]bool) (string, bool) {
	domain := emailSenderDomain(from)
	return domain, domain != "" && allowed[domain]
}

// verificationLinkDomain is an https link's registrable domain, or "".
func verificationLinkDomain(candidate string) string {
	u, err := url.Parse(candidate)
	if err != nil || !strings.EqualFold(u.Scheme, "https") {
		return ""
	}
	return registrableDomain(u.Hostname())
}

func sameATSMailDomains(a, b string) bool {
	for _, domains := range atsVerificationDomains {
		if slices.Contains(domains, a) && slices.Contains(domains, b) {
			return true
		}
	}
	return false
}

// extractVerificationForRun correlates a verification email against run's
// ApplyURL / SiteKey / ATSProvider so unrelated or attacker-sent emails cannot
// hijack verification codes or links for an active AI Apply run.
func extractVerificationForRun(m inboundApplyMail, run *AIApplyRun) (code, link string) {
	if run == nil {
		return "", ""
	}
	allowed := verificationDomains(verificationSite{applyURL: run.ApplyURL, siteKey: run.SiteKey, atsProvider: run.ATSProvider})
	if _, ok := verifiedVerificationSender(m.From, allowed); !ok {
		return "", ""
	}
	return extractVerificationFiltered(m, func(candidate string) bool {
		d := verificationLinkDomain(candidate)
		return d != "" && allowed[d]
	})
}

// extractInboxVerification reads a verification mail for the companion's
// inbox summary. A sender on allowed is verified, and its link must be https
// on the sender's registrable domain or on an allowed domain of the sender's
// own ATS. Any other sender yields its code only.
func extractInboxVerification(m inboundApplyMail, allowed map[string]bool) (code, link string, senderVerified bool) {
	sender, verified := verifiedVerificationSender(m.From, allowed)
	if !verified {
		code, _ = extractVerificationFiltered(m, func(string) bool { return false })
		return code, "", false
	}
	code, link = extractVerificationFiltered(m, func(candidate string) bool {
		d := verificationLinkDomain(candidate)
		return d != "" && (d == sender || (allowed[d] && sameATSMailDomains(sender, d)))
	})
	return code, link, true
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
