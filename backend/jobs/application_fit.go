package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/url"
	"regexp"
	"strings"
	"time"
)

const maxFitSkills = 24

// ApplicationFit is how the selected résumé matches a tracked role, scored
// the same way the Job Companion scores the page it was saved from.
type ApplicationFit struct {
	Score         int      `json:"score"`
	Verdict       string   `json:"verdict"`
	MatchedSkills []string `json:"matchedSkills"`
	MissingSkills []string `json:"missingSkills"`
}

// Resolve each distinct document once per response. A missing selection uses
// the caller's main résumé. A deleted or unavailable selection has no score.
func (h *Handler) attachApplicationFits(ctx context.Context, profileID string, apps []*Application) {
	type selection struct{ resumeID, variantID string }
	groups := make(map[selection][]*Application)
	for _, app := range apps {
		if applicationPosting(app) == "" {
			continue
		}
		key := selection{derefOr(app.ResumeID, ""), derefOr(app.ResumeVariantID, "")}
		groups[key] = append(groups[key], app)
	}
	for key, group := range groups {
		scoreApplications(h.applicationFitMatcher(ctx, profileID, key.resumeID, key.variantID), group)
	}
}

func (h *Handler) applicationFitMatcher(ctx context.Context, profileID, resumeID, variantID string) *resumeMatcher {
	if h.resumes == nil {
		return nil
	}
	_, mapping, found, err := h.resolveExtensionResumeMapping(ctx, profileID, resumeID, variantID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: application fit résumé lookup", "err", err)
		return nil
	}
	if !found {
		return nil
	}
	if matcher := newResumeMatcher(mapping); matcher.hasEvidence() {
		return matcher
	}
	return nil
}

func scoreApplications(matcher *resumeMatcher, apps []*Application) {
	if matcher == nil {
		return
	}
	for _, app := range apps {
		posting := applicationPosting(app)
		if posting == "" {
			continue
		}
		job := JobMatchData{
			ID: app.ID, Title: app.JobTitle, CompanyName: app.JobCompany, Description: posting,
		}
		match := excerptAdjusted(matcher.score(job), posting)
		app.Fit = &ApplicationFit{
			Score:         match.Score,
			Verdict:       match.Verdict,
			MatchedSkills: cappedSkills(match.MatchedSkills),
			MissingSkills: cappedSkills(match.MissingSkills),
		}
	}
}

// applicationPosting is the job text a fit reads: what was captured with the
// application, else the live job's.
func applicationPosting(app *Application) string {
	if app == nil {
		return ""
	}
	return strings.TrimSpace(firstNonBlank(app.CapturedDescription, app.jobDescription))
}

func cappedSkills(skills []string) []string {
	if skills == nil {
		return []string{}
	}
	return skills[:min(len(skills), maxFitSkills)]
}

// resumeHasEvidence reports whether a résumé says anything a job can be
// compared with; an empty draft would score every role 0%.
func resumeHasEvidence(mapping json.RawMessage) bool {
	return newResumeMatcher(mapping).hasEvidence()
}

func (m *resumeMatcher) hasEvidence() bool {
	return len(m.skills) > 0 || len(m.roles) > 0 || strings.TrimSpace(m.corpus) != ""
}

var thirdPartySiteRe = regexp.MustCompile(`(?i)(^|\.)(linkedin|lnkd|indeed|glassdoor|ziprecruiter|monster|careerbuilder|simplyhired|dice|wellfound|angel|joinhandshake|builtin|remoteok|weworkremotely|greenhouse|lever|ashbyhq|myworkdayjobs|myworkdaysite|smartrecruiters|workable|icims|taleo|breezy|bamboohr|rippling|gem|jobvite|applytojob|recruitee|personio|pinpointhq|teamtailor|dover|successfactors|eightfold|oraclecloud|facebook|instagram|twitter|x|youtube|crunchbase|wikipedia)\.[a-z]{2,4}(\.[a-z]{2,3})?$`)

// employerWebsite turns a scraped employer link or domain into an https origin,
// or "" when it is a job board, hiring platform or social profile.
func employerWebsite(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" || len(raw) > 500 {
		return ""
	}
	if !strings.Contains(raw, "://") {
		raw = "https://" + raw
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "https" && parsed.Scheme != "http") {
		return ""
	}
	host := strings.ToLower(parsed.Hostname())
	if !strings.Contains(host, ".") || strings.ContainsAny(host, " \t\"'<>") || strings.Trim(host, "0123456789.") == "" || thirdPartySiteRe.MatchString(host) {
		return ""
	}
	return "https://" + host + "/"
}

// capturedPostedAt reads the posting date a page gave, ignoring anything that
// is not a plausible past date.
func capturedPostedAt(raw string) *time.Time {
	raw = strings.TrimSpace(raw)
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04:05", "2006-01-02"} {
		if at, err := time.Parse(layout, raw); err == nil {
			if !plausiblePastDate(at) {
				return nil
			}
			return &at
		}
	}
	return nil
}

// captureCompanyFallback names an employer the page did not: the careers site's
// host, or nothing on a job board, whose host is never the employer.
func captureCompanyFallback(canonicalURL string) string {
	if employerWebsite(canonicalURL) == "" {
		return ""
	}
	parsed, err := url.Parse(canonicalURL)
	if err != nil {
		return ""
	}
	return strings.TrimPrefix(strings.ToLower(parsed.Hostname()), "www.")
}
