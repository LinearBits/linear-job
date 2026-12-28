package jobs

import (
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

// AnswerAuditIssue reports a conflicting, duplicate, stale, unfinished, or resume-drifted saved screening answer.
type AnswerAuditIssue struct {
	Kind      string   `json:"kind"` // "conflict" | "duplicate" | "stale" | "unfinished" | "drift"
	Bucket    string   `json:"bucket"`
	Severity  string   `json:"severity"` // "warning" | "info"
	Summary   string   `json:"summary"`
	AnswerIDs []string `json:"answerIds"`
	Prompts   []string `json:"prompts"`
	Values    []string `json:"values"`
}

// AnswerAuditReport summarizes saved answer library health.
type AnswerAuditReport struct {
	TotalAnswers int                `json:"totalAnswers"`
	IssueCount   int                `json:"issueCount"`
	HealthScore  int                `json:"healthScore"`
	Issues       []AnswerAuditIssue `json:"issues"`
}

var (
	unfinishedTokenRe = regexp.MustCompile(`\[\[[^\]]+\]\]|\{\{[^}]+\}\}`)
	auditNumberRe     = regexp.MustCompile(`\b(\d{1,2})\b`)
)

func semanticAnswerBucket(question, category string) string {
	low := strings.ToLower(strings.TrimSpace(question))
	switch {
	case strings.Contains(low, "salary") || strings.Contains(low, "compensation") || strings.Contains(low, "pay expectation"):
		return "salary"
	case strings.Contains(low, "authorized to work") || strings.Contains(low, "work authorization") || strings.Contains(low, "sponsorship") || strings.Contains(low, "visa"):
		return "work_auth"
	case strings.Contains(low, "notice period") || strings.Contains(low, "when can you start") || strings.Contains(low, "start date") || strings.Contains(low, "available to start"):
		return "availability"
	case strings.Contains(low, "relocate") || strings.Contains(low, "relocation"):
		return "relocation"
	case strings.Contains(low, "years of experience") || strings.Contains(low, "years of professional experience") || strings.Contains(low, "how many years"):
		return "experience_years"
	case strings.Contains(low, "current employer") || strings.Contains(low, "current company"):
		return "current_employer"
	case strings.Contains(low, "current job title") || strings.Contains(low, "current title") || strings.Contains(low, "current role"):
		return "current_title"
	default:
		if strings.TrimSpace(category) != "" {
			return strings.ToLower(strings.TrimSpace(category))
		}
		return "general"
	}
}

func auditSavedAnswersWithMeta(answers []Answer, meta *ResumeEnrichmentMetadata, now time.Time) AnswerAuditReport {
	report := AnswerAuditReport{
		TotalAnswers: len(answers),
		HealthScore:  100,
		Issues:       []AnswerAuditIssue{},
	}
	if len(answers) == 0 {
		return report
	}

	type bucketEntry struct {
		id     string
		prompt string
		val    string
	}
	byBucket := map[string][]bucketEntry{}
	staleCutoff := now.Add(-90 * 24 * time.Hour)

	for _, ans := range answers {
		text := strings.TrimSpace(ans.Answer)
		if text == "" {
			continue
		}
		if unfinishedTokenRe.MatchString(text) {
			report.Issues = append(report.Issues, AnswerAuditIssue{
				Kind:      "unfinished",
				Bucket:    semanticAnswerBucket(ans.Question, ans.Category),
				Severity:  "warning",
				Summary:   "Contains unfinished template placeholder ([[...]] or {{...}}) that AI Apply will skip.",
				AnswerIDs: []string{ans.ID},
				Prompts:   []string{clampLen(ans.Question, 120)},
				Values:    []string{clampLen(text, 120)},
			})
		}
		bucket := semanticAnswerBucket(ans.Question, ans.Category)
		if (bucket == "salary" || bucket == "work_auth" || bucket == "availability" || bucket == "relocation") && !ans.UpdatedAt.IsZero() && ans.UpdatedAt.Before(staleCutoff) {
			report.Issues = append(report.Issues, AnswerAuditIssue{
				Kind:      "stale",
				Bucket:    bucket,
				Severity:  "info",
				Summary:   "Saved over 90 days ago — verify this " + strings.ReplaceAll(bucket, "_", " ") + " answer is still current.",
				AnswerIDs: []string{ans.ID},
				Prompts:   []string{clampLen(ans.Question, 120)},
				Values:    []string{clampLen(text, 120)},
			})
		}
		// Work authorization differs by country, and "authorized: yes" agrees with
		// "sponsorship: no", so those answers are compared only per question below.
		if bucket == "salary" || bucket == "availability" || bucket == "relocation" {
			byBucket[bucket] = append(byBucket[bucket], bucketEntry{
				id:     ans.ID,
				prompt: clampLen(ans.Question, 100),
				val:    strings.ToLower(strings.Join(strings.Fields(text), " ")),
			})
		}
		// Cross-check saved factual answers against the newest parsed résumé (0 LLM tokens).
		if meta != nil {
			switch bucket {
			case "experience_years":
				if meta.YearsOfExperience > 0 {
					if m := auditNumberRe.FindStringSubmatch(text); len(m) == 2 {
						if savedYears, convErr := strconv.Atoi(m[1]); convErr == nil && (savedYears-meta.YearsOfExperience >= 2 || meta.YearsOfExperience-savedYears >= 2) {
							report.Issues = append(report.Issues, AnswerAuditIssue{
								Kind:      "drift",
								Bucket:    bucket,
								Severity:  "info",
								Summary:   fmt.Sprintf("Saved answer states %d years, while your latest parsed résumé reflects ~%d years of experience.", savedYears, meta.YearsOfExperience),
								AnswerIDs: []string{ans.ID},
								Prompts:   []string{clampLen(ans.Question, 120)},
								Values:    []string{clampLen(text, 120)},
							})
						}
					}
				}
			case "current_employer":
				if cur := strings.TrimSpace(meta.CurrentCompany); cur != "" && !strings.Contains(strings.ToLower(text), strings.ToLower(cur)) {
					report.Issues = append(report.Issues, AnswerAuditIssue{
						Kind:      "drift",
						Bucket:    bucket,
						Severity:  "info",
						Summary:   fmt.Sprintf("Your latest parsed résumé lists %q as your current employer — verify this saved answer is still current.", cur),
						AnswerIDs: []string{ans.ID},
						Prompts:   []string{clampLen(ans.Question, 120)},
						Values:    []string{clampLen(text, 120)},
					})
				}
			}
		}
	}

	for bucket, entries := range byBucket {
		if len(entries) < 2 {
			continue
		}
		distinctVals := map[string]bool{}
		ids := make([]string, 0, len(entries))
		prompts := make([]string, 0, len(entries))
		vals := make([]string, 0, len(entries))
		for _, e := range entries {
			distinctVals[e.val] = true
			ids = append(ids, e.id)
			prompts = append(prompts, e.prompt)
			vals = append(vals, clampLen(e.val, 80))
		}
		if len(distinctVals) > 1 {
			report.Issues = append(report.Issues, AnswerAuditIssue{
				Kind:      "conflict",
				Bucket:    bucket,
				Severity:  "warning",
				Summary:   "Multiple saved answers for " + strings.ReplaceAll(bucket, "_", " ") + " disagree — normalize them so autofill stays consistent.",
				AnswerIDs: ids,
				Prompts:   prompts,
				Values:    vals,
			})
		}
	}

	report.Issues = append(report.Issues, repeatedQuestionIssues(answers)...)

	sort.SliceStable(report.Issues, func(i, j int) bool {
		if report.Issues[i].Severity != report.Issues[j].Severity {
			return report.Issues[i].Severity == "warning"
		}
		return report.Issues[i].Kind < report.Issues[j].Kind
	})
	report.IssueCount = len(report.Issues)
	penalty := 0
	for _, iss := range report.Issues {
		if iss.Severity == "warning" {
			penalty += 15
		} else {
			penalty += 5
		}
	}
	report.HealthScore = max(25, 100-penalty)
	return report
}

// repeatedQuestionIssues reports a question saved more than once: a conflict
// when its answers differ, a duplicate when they match. Salary, availability and
// relocation conflicts are already reported per topic.
func repeatedQuestionIssues(answers []Answer) []AnswerAuditIssue {
	byQuestion := map[string][]Answer{}
	order := []string{}
	for _, ans := range answers {
		key := normalizeQuestion(ans.Question)
		if key == "" || strings.TrimSpace(ans.Answer) == "" {
			continue
		}
		if _, seen := byQuestion[key]; !seen {
			order = append(order, key)
		}
		byQuestion[key] = append(byQuestion[key], ans)
	}
	issues := []AnswerAuditIssue{}
	for _, key := range order {
		group := byQuestion[key]
		if len(group) < 2 {
			continue
		}
		issue := AnswerAuditIssue{
			Kind:     "duplicate",
			Bucket:   semanticAnswerBucket(group[0].Question, group[0].Category),
			Severity: "info",
			Summary:  fmt.Sprintf("This question is saved %d times with the same answer. Delete the extra copies.", len(group)),
		}
		first := strings.ToLower(strings.Join(strings.Fields(group[0].Answer), " "))
		differs := false
		for _, ans := range group {
			differs = differs || strings.ToLower(strings.Join(strings.Fields(ans.Answer), " ")) != first
			issue.AnswerIDs = append(issue.AnswerIDs, ans.ID)
			issue.Prompts = append(issue.Prompts, clampLen(ans.Question, 120))
			issue.Values = append(issue.Values, clampLen(strings.TrimSpace(ans.Answer), 80))
		}
		if differs {
			if issue.Bucket == "salary" || issue.Bucket == "availability" || issue.Bucket == "relocation" {
				continue
			}
			issue.Kind, issue.Severity = "conflict", "warning"
			issue.Summary = "This question is saved more than once with different answers. Keep the right one."
		}
		issues = append(issues, issue)
	}
	return issues
}

func (h *Handler) handleAuditAnswers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	answers, err := h.repo.ListAnswers(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return
	}
	var meta *ResumeEnrichmentMetadata
	if h.repo != nil {
		if vault, vErr := h.repo.GetApplicantProfile(ctx, p.ID); vErr == nil && vault != nil {
			if parsed, ok := readResumeEnrichmentMetadata(vault.Extra); ok && parsed.MappingHash != "" {
				meta = &parsed
			}
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"audit": auditSavedAnswersWithMeta(answers, meta, time.Now().UTC())})
}
