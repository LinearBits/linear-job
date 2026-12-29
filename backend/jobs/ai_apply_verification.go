package jobs

import (
	"net"
	netmail "net/mail"
	"net/netip"
	"net/url"
	"slices"
	"strings"
	"time"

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
	"taleo":           {"taleo.net", "oracle.com"},
	"oraclehcm":       {"oracle.com"},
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

// emailSenderHost is the From address's lowercased domain, or "" when the
// address is malformed.
func emailSenderHost(from string) string {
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
	return strings.ToLower(strings.TrimSuffix(domain, "."))
}

func emailSenderDomain(from string) string {
	return registrableDomain(emailSenderHost(from))
}

// verificationSite is one site the candidate applies through: an AI Apply
// run, or an application's page and apply link.
type verificationSite struct {
	applyURL, siteKey, atsProvider string
}

// verificationDomains is the origins (see verificationOrigin) mail about
// sites may come from: each site's host, its SiteKey target and its ATS
// provider's mail domains. A shared multi-tenant domain is never one.
func verificationDomains(sites ...verificationSite) map[string]bool {
	allowed := map[string]bool{}
	addHost := func(host string) {
		if o := verificationOrigin(host); o != "" {
			allowed[o] = true
		}
	}
	addProvider := func(provider string) {
		for _, d := range atsVerificationDomains[strings.ToLower(strings.TrimSpace(provider))] {
			if _, shared := sharedTenantDomains[d]; !shared && !aiApplyJobBoardHost(d) {
				allowed[d] = true
			}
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

// verifiedVerificationSender is the sender's verification origin, and
// whether it is on allowed.
func verifiedVerificationSender(from string, allowed map[string]bool) (string, bool) {
	origin := verificationOrigin(emailSenderHost(from))
	return origin, origin != "" && allowed[origin]
}

// verificationLinkOrigin is an https link's verification origin, or "".
func verificationLinkOrigin(candidate string) string {
	u, err := url.Parse(candidate)
	if err != nil || !strings.EqualFold(u.Scheme, "https") {
		return ""
	}
	return verificationOrigin(u.Hostname())
}

func sameATSMailDomains(a, b string) bool {
	for _, domains := range atsVerificationDomains {
		if slices.Contains(domains, a) && slices.Contains(domains, b) {
			return true
		}
	}
	return false
}

// runVerificationSites is the site the run was queued for and every known ATS
// its current attempt reached from there: a careers page often hands the form
// to one. An unknown host a page led to is never trusted.
func runVerificationSites(run *AIApplyRun) []verificationSite {
	sites := []verificationSite{{applyURL: run.ApplyURL, siteKey: run.SiteKey, atsProvider: run.ATSProvider}}
	for _, step := range slices.Backward(run.Steps) {
		if step.Step == "retry" {
			break
		}
		if provider := detectApplyATS(step.URL, ""); provider != "generic" {
			sites = append(sites, verificationSite{applyURL: step.URL, siteKey: aiApplySiteKey(step.URL, provider), atsProvider: provider})
		}
	}
	return sites
}

// extractVerificationForRun correlates a verification email against
// runVerificationSites so unrelated or attacker-sent emails cannot
// hijack verification codes or links for an active AI Apply run. Only mail
// whose sender the receiving server authenticated counts: a From on an
// allowed domain is otherwise anyone's to write.
func extractVerificationForRun(m inboundApplyMail, run *AIApplyRun) (code, link string) {
	if run == nil || !m.SenderVerified {
		return "", ""
	}
	allowed := verificationDomains(runVerificationSites(run)...)
	if _, ok := verifiedVerificationSender(m.From, allowed); !ok {
		return "", ""
	}
	return extractVerificationFiltered(m, func(candidate string) bool {
		o := verificationLinkOrigin(candidate)
		return o != "" && allowed[o]
	})
}

// A shared ATS sender may represent more than one employer. Only return a
// credential when both the message and the application are unambiguous.
func matchRunnerVerification(run *AIApplyRun, mails []inboundApplyMail) (*inboundApplyMail, bool) {
	var match *inboundApplyMail
	for i := range mails {
		code, link := extractVerificationForRun(mails[i], run)
		if code == "" && link == "" {
			continue
		}
		if match != nil {
			return nil, true
		}
		match = &mails[i]
	}
	return match, false
}

func competingVerification(run *AIApplyRun, mail inboundApplyMail, others []AIApplyRun) bool {
	for i := range others {
		other := &others[i]
		if other.ID == run.ID || other.Channel != "browser" || other.StartedAt == nil ||
			other.StartedAt.After(mail.ReceivedAt.Add(30*time.Second)) ||
			(other.FinishedAt != nil && other.FinishedAt.Before(mail.ReceivedAt.Add(-30*time.Second))) {
			continue
		}
		code, link := extractVerificationForRun(mail, other)
		if code != "" || link != "" {
			return true
		}
	}
	return false
}

// extractInboxVerification reads a verification mail for the companion's
// inbox summary. An authenticated sender on allowed is verified, and its link
// must be https on the sender's own origin or on an allowed domain of the
// sender's own ATS. Any other sender yields its code only.
func extractInboxVerification(m inboundApplyMail, allowed map[string]bool) (code, link string, senderVerified bool) {
	sender, verified := verifiedVerificationSender(m.From, allowed)
	if !verified || !m.SenderVerified {
		code, _ = extractVerificationFiltered(m, func(string) bool { return false })
		return code, "", false
	}
	code, link = extractVerificationFiltered(m, func(candidate string) bool {
		o := verificationLinkOrigin(candidate)
		return o != "" && (o == sender || (allowed[o] && sameATSMailDomains(sender, o)))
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
