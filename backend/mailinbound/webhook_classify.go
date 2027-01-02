package mailinbound

import (
	"context"
	"encoding/json"
	"errors"
	"html"
	"log/slog"
	"net/mail"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/textutil"

	"github.com/LinearBits/linear-job/internal/applymail"
	"github.com/LinearBits/linear-job/internal/jobai"
)

// classify labels one inbound mail, returning "" when it cannot. Every failure
// — unconfigured AI, BYOK lookup error, API error, timeout, junk response — is
// swallowed on purpose: the mail is already stored, and losing an interview
// invite to an OpenAI outage is far worse than showing it unlabeled.
type emailClassification struct {
	Label         string `json:"label"`
	Confidence    int    `json:"confidence"`
	Summary       string `json:"summary"`
	StartsAt      string `json:"starts_at"`
	EndsAt        string `json:"ends_at"`
	Timezone      string `json:"timezone"`
	Location      string `json:"location"`
	ActionURL     string `json:"action_url"`
	RecruiterName string `json:"recruiter_name,omitempty"`
	RecruiterRole string `json:"recruiter_role,omitempty"`
	CompanyName   string `json:"company_name,omitempty"`
	JobTitle      string `json:"job_title,omitempty"`
}

var rfc3339InMail = regexp.MustCompile(`\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:\d{2})\b`)

func (h *Handler) classify(ctx context.Context, profileID, subject, from, bodyText string) emailClassification {
	fallback := deterministicClassification(subject, bodyText)
	client, err := jobcontract.ResolveAIFeatureClient(ctx, h.profiles, h.ai, profileID, jobcontract.FeatureApply)
	if err != nil {
		slog.WarnContext(ctx, "mailinbound: ai key lookup failed", "error", err)
		return fallback
	}
	if client == nil {
		return fallback
	}
	deadline := time.Now().Add(classifyTimeout)
	if shared, ok := ctx.Value(classifyDeadlineKey{}).(time.Time); ok && shared.Before(deadline) {
		deadline = shared
	}
	if !time.Now().Before(deadline) {
		return fallback
	}
	ctx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	raw, err := jobai.ClassifyInboundEmail(ctx, client, subject, from, bodyText)
	if err != nil {
		slog.WarnContext(ctx, "mailinbound: classify failed", "error", err)
		return fallback
	}
	var out emailClassification
	if err := json.Unmarshal(raw, &out); err != nil {
		slog.WarnContext(ctx, "mailinbound: classify response unreadable", "error", err)
		return fallback
	}
	out.Label = strings.TrimSpace(out.Label)
	if !knownEmailLabel(out.Label) {
		return fallback
	}
	if out.Confidence < 0 {
		out.Confidence = 0
	} else if out.Confidence > 100 {
		out.Confidence = 100
	}
	out.Summary = strings.TrimSpace(out.Summary)
	out.RecruiterName = strings.TrimSpace(out.RecruiterName)
	out.RecruiterRole = strings.TrimSpace(out.RecruiterRole)
	out.CompanyName = strings.TrimSpace(out.CompanyName)
	out.JobTitle = strings.TrimSpace(out.JobTitle)
	out.ActionURL = safeActionURL(out.ActionURL)
	if out.Label != "interview" {
		out.StartsAt, out.EndsAt, out.Timezone, out.Location, out.ActionURL = "", "", "", "", ""
	}
	return out
}

func knownEmailLabel(label string) bool {
	for _, known := range applymail.MailLabels {
		if label == known {
			return true
		}
	}
	return false
}

func deterministicClassification(subject, body string) emailClassification {
	text := strings.ToLower(subject + "\n" + body)
	out := emailClassification{Label: "other", Confidence: 35, Summary: strings.TrimSpace(subject)}
	if out.Summary == "" {
		out.Summary = "A new message arrived in your apply inbox."
	}
	// Auto-replies and newsletters come first: they quote or advertise the
	// very words (interview, offer) the hiring rules below look for.
	switch {
	case containsAny(text, "out of office", "automatic reply", "auto-reply"):
		out.Label, out.Confidence = "auto_reply", 70
	case strings.Contains(text, "unsubscribe") && containsAny(text, "newsletter", "job alert", "jobs you may like", "recommended jobs", "new jobs for you"):
		out.Label, out.Confidence = "newsletter", 60
	case containsAny(text, "not moving forward", "position has been filled", "decline your application", "decided not to proceed", "will not be proceeding", "pursue other candidates", "move forward with other candidates", "moving forward with other candidates"):
		out.Label, out.Confidence = "rejection", 70
	case containsAny(text, "offer letter", "pleased to offer", "extend an offer"):
		out.Label, out.Confidence = "offer", 75
	case containsAny(text, "assessment", "coding challenge", "take-home", "take home assignment", "hackerrank", "codility", "codesignal", "online test"):
		out.Label, out.Confidence = "assessment_invite", 65
	case containsAny(text, "complete your application", "continue your application", "finish your application", "incomplete application", "application is incomplete"):
		out.Label, out.Confidence = "incomplete_application", 65
	case containsAny(text, "interview", "phone screen", "schedule a call", "choose a time", "select a time", "your availability", "meet with the team"):
		out.ActionURL = firstActionURL(subject + "\n" + body)
		matches := rfc3339InMail.FindAllString(subject+"\n"+body, 2)
		if len(matches) > 0 {
			out.StartsAt = matches[0]
			if len(matches) > 1 {
				out.EndsAt = matches[1]
			}
		}
		// The bare word only labels the mail; acting on it (a stage move, an
		// interview on the calendar, both at 60) needs a scheduling cue or a
		// time.
		out.Label, out.Confidence = "interview", 55
		if len(matches) > 0 || containsAny(text, "phone screen", "schedule a call", "choose a time", "select a time", "your availability", "meet with the team", "schedule your interview", "schedule an interview") {
			out.Label, out.Confidence = "interview", 65
		}
	case containsAny(text, "voluntary self-identification", "self-identify", "equal employment opportunity", "eeo survey", "eeo form"):
		out.Label, out.Confidence = "eeo_form", 65
	case containsAny(text, "we received your application", "application has been received", "thank you for applying", "thanks for applying", "application was submitted", "application has been submitted"):
		out.Label, out.Confidence = "application_confirmation", 70
	case containsAny(text, "recruiter", "talent acquisition", "hiring team"):
		out.Label, out.Confidence = "recruiter", 55
	}
	return out
}

func containsAny(text string, needles ...string) bool {
	for _, needle := range needles {
		if strings.Contains(text, needle) {
			return true
		}
	}
	return false
}

func firstActionURL(text string) string {
	for _, field := range strings.Fields(text) {
		candidate := strings.Trim(field, "<>()[]{}\"'.,;!")
		if safe := safeActionURL(candidate); safe != "" {
			parsed, _ := url.Parse(safe)
			host := strings.ToLower(parsed.Hostname())
			pathQuery := strings.ToLower(parsed.EscapedPath() + "?" + parsed.RawQuery)
			knownScheduler := host == "cal.com" || strings.HasSuffix(host, ".cal.com") || containsAny(host, "schedul", "calendar", "calendly")
			semanticPath := containsAny(pathQuery, "schedul", "calendar", "booking", "/book", "meeting", "choose-time", "select-time", "time-slot", "availability")
			if knownScheduler || semanticPath {
				return safe
			}
		}
	}
	return ""
}

func safeActionURL(raw string) string {
	raw = strings.TrimSpace(raw)
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil {
		return ""
	}
	parsed.Fragment = ""
	return parsed.String()
}

func parseMailTimestamp(raw string) (time.Time, error) {
	raw = strings.TrimSpace(raw)
	for _, layout := range []string{time.RFC3339, time.RFC3339Nano, "2006-01-02T15:04Z07:00"} {
		if ts, err := time.Parse(layout, raw); err == nil {
			return ts, nil
		}
	}
	return time.Time{}, errors.New("invalid timestamp")
}

func classificationTimes(classification emailClassification, now time.Time) (*time.Time, *time.Time) {
	if classification.Label != "interview" || classification.Confidence < 60 {
		return nil, nil
	}
	start, err := parseMailTimestamp(classification.StartsAt)
	if err != nil || !start.After(now) {
		return nil, nil
	}
	start = start.UTC()
	end, err := parseMailTimestamp(classification.EndsAt)
	if err != nil || !end.After(start) || end.Sub(start) > 24*time.Hour {
		end = start.Add(30 * time.Minute)
	} else {
		end = end.UTC()
	}
	return &start, &end
}

func labelTitlePrefix(label string) string {
	switch label {
	case "rejection":
		return "Not this time"
	case "interview":
		return "Interview invite"
	case "offer":
		return "Offer"
	case "assessment_invite":
		return "Assessment invite"
	case "incomplete_application":
		return "Finish your application"
	case "application_confirmation":
		return "Application received"
	case "eeo_form":
		return "EEO form"
	case "recruiter":
		return "Recruiter"
	default:
		// newsletter/auto_reply/other/unlabeled keep the generic title.
		return ""
	}
}

// referencedMessageIDs pulls the message-ids an inbound reply quotes out of the
// raw provider payload. Resend exposes the RFC headers in more than one shape
// depending on the endpoint, so each is probed rather than assumed. Each id is
// offered both whole and as its local-part, because a Resend Message-ID is
// "<{email_id}@{domain}>" while what we stored as provider_id is the bare id.
func referencedMessageIDs(raw json.RawMessage) []string {
	if len(raw) == 0 {
		return nil
	}
	var payload struct {
		InReplyTo  string          `json:"in_reply_to"`
		References json.RawMessage `json:"references"`
		Headers    json.RawMessage `json:"headers"`
	}
	if err := json.Unmarshal(raw, &payload); err != nil {
		return nil
	}
	var fields []string
	fields = append(fields, payload.InReplyTo)
	fields = append(fields, jsonStrings(payload.References)...)
	fields = append(fields, headerValues(payload.Headers, "in-reply-to", "references")...)

	seen := map[string]bool{}
	out := []string{}
	for _, f := range fields {
		for _, id := range parseMessageIDs(f) {
			for _, cand := range []string{id, localPartOf(id)} {
				if cand == "" || seen[cand] {
					continue
				}
				seen[cand] = true
				out = append(out, cand)
			}
		}
	}
	return out
}

// headerValues reads the named headers out of either header shape Resend uses:
// a {"In-Reply-To": "..."} object or a [{"name":..,"value":..}] list.
func headerValues(raw json.RawMessage, names ...string) []string {
	if len(raw) == 0 {
		return nil
	}
	want := map[string]bool{}
	for _, n := range names {
		want[n] = true
	}
	var out []string
	var asObject map[string]json.RawMessage
	if err := json.Unmarshal(raw, &asObject); err == nil {
		for k, v := range asObject {
			if want[strings.ToLower(strings.TrimSpace(k))] {
				out = append(out, jsonStrings(v)...)
			}
		}
		return out
	}
	var asList []struct {
		Name  string          `json:"name"`
		Value json.RawMessage `json:"value"`
	}
	if err := json.Unmarshal(raw, &asList); err == nil {
		for _, hdr := range asList {
			if want[strings.ToLower(strings.TrimSpace(hdr.Name))] {
				out = append(out, jsonStrings(hdr.Value)...)
			}
		}
	}
	return out
}

// jsonStrings reads a field that may be a single string or an array of them
// (References is legally either once it round-trips through JSON).
func jsonStrings(raw json.RawMessage) []string {
	if len(raw) == 0 {
		return nil
	}
	var one string
	if err := json.Unmarshal(raw, &one); err == nil {
		return []string{one}
	}
	var many []string
	if err := json.Unmarshal(raw, &many); err == nil {
		return many
	}
	return nil
}

// parseMessageIDs extracts the angle-bracketed ids from one header value,
// falling back to whitespace splitting for senders that omit the brackets.
func parseMessageIDs(field string) []string {
	field = strings.TrimSpace(field)
	if field == "" {
		return nil
	}
	var out []string
	for {
		start := strings.IndexByte(field, '<')
		if start < 0 {
			break
		}
		end := strings.IndexByte(field[start:], '>')
		if end < 0 {
			break
		}
		if id := strings.TrimSpace(field[start+1 : start+end]); id != "" {
			out = append(out, id)
		}
		field = field[start+end+1:]
	}
	if len(out) == 0 {
		out = strings.Fields(field)
	}
	return out
}

func localPartOf(id string) string {
	if i := strings.IndexByte(id, '@'); i > 0 {
		return id[:i]
	}
	return ""
}

// localPartsForDomain lists each distinct local part addressed on domain, in
// the order the addresses appear.
func localPartsForDomain(addrs []string, domain string) []string {
	domain = strings.TrimSuffix(strings.TrimPrefix(strings.ToLower(strings.TrimSpace(domain)), "@"), ".")
	if domain == "" {
		return nil
	}
	seen := map[string]bool{}
	var out []string
	for _, raw := range addrs {
		address := strings.TrimSpace(strings.ToLower(raw))
		if parsed, err := mail.ParseAddress(address); err == nil {
			address = strings.ToLower(parsed.Address)
		}
		at := strings.LastIndexByte(address, '@')
		if at <= 0 || at == len(address)-1 {
			continue
		}
		if strings.TrimSuffix(address[at+1:], ".") == domain && !seen[address[:at]] {
			seen[address[:at]] = true
			out = append(out, address[:at])
		}
	}
	return out
}

func normalizeAddress(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if parsed, err := mail.ParseAddress(raw); err == nil {
		return strings.ToLower(parsed.Address)
	}
	return strings.ToLower(raw)
}

func firstNonEmpty(vals ...string) string {
	return textutil.FirstNonEmpty(vals...)
}

var mailTextBlockBreakRe = regexp.MustCompile(`(?is)<(?:br\s*/?|/?(?:div|p|tr|blockquote))\b[^>]*>`)

var (
	htmlCommentBlockRe = regexp.MustCompile(`(?s)<!--.*?-->`)
	scriptHTMLBlockRe  = regexp.MustCompile(`(?is)<script\b[^>]*>.*?</script\s*>`)
	styleHTMLBlockRe   = regexp.MustCompile(`(?is)<style\b[^>]*>.*?</style\s*>`)
)

func stripTags(rawHTML string) string {
	cleaned := htmlCommentBlockRe.ReplaceAllString(rawHTML, " ")
	cleaned = scriptHTMLBlockRe.ReplaceAllString(cleaned, " ")
	cleaned = styleHTMLBlockRe.ReplaceAllString(cleaned, " ")
	var b strings.Builder
	inTag := false
	lastSpace := true
	for _, r := range cleaned {
		switch {
		case r == '<':
			inTag = true
			if !lastSpace {
				b.WriteByte(' ')
				lastSpace = true
			}
		case r == '>':
			inTag = false
		case !inTag:
			b.WriteRune(r)
			lastSpace = r == ' ' || r == '\t' || r == '\n' || r == '\r'
		}
	}
	return strings.TrimSpace(html.UnescapeString(b.String()))
}
