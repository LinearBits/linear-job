package resume

import (
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// BulletAuditFinding highlights one résumé bullet that can be strengthened.
type BulletAuditFinding struct {
	Path        string   `json:"path"`
	Company     string   `json:"company,omitempty"`
	Text        string   `json:"text"`
	HasMetric   bool     `json:"hasMetric"`
	StrongVerb  bool     `json:"strongVerb"`
	Issues      []string `json:"issues"`
	Suggestion  string   `json:"suggestion"`
}

// ResumeImpactAudit is the deterministic, zero-token structural and impact
// report returned by POST /api/resumes/{id}/audit.
type ResumeImpactAudit struct {
	ResumeID            string               `json:"resumeId"`
	Title               string               `json:"title"`
	OverallScore        int                  `json:"overallScore"` // 0..100
	Grade               string               `json:"grade"`        // "A" | "B" | "C" | "D"
	WordCount           int                  `json:"wordCount"`
	EstimatedPages      int                  `json:"estimatedPages"`
	TotalBullets        int                  `json:"totalBullets"`
	QuantifiedBullets   int                  `json:"quantifiedBullets"`
	QuantificationPct   int                  `json:"quantificationPct"`
	StrongVerbPct       int                  `json:"strongVerbPct"`
	UniqueActionVerbs   int                  `json:"uniqueActionVerbs"`
	ATSSafetyScore      int                  `json:"atsSafetyScore"`
	Strengths           []string             `json:"strengths"`
	PrioritizedFixes    []string             `json:"prioritizedFixes"`
	BulletFindings      []BulletAuditFinding `json:"bulletFindings"`
}

var (
	auditMetricRe    = regexp.MustCompile(`(?i)(\b\d+(?:\.\d+)?\s*(%|x|ms|s|k|m|b|tb|gb|mb|\+|hrs?|hours?|days?|weeks?|months?|years?|users?|customers?|engineers?|teams?|services?|requests?|rps|qps)\b|\$\s*\d[\d,.]*|\b\d{2,}\b)`)
	auditWeakStartRe = regexp.MustCompile(`(?i)^(responsible for|helped|assisted|worked on|participated in|involved in|tasked with|duties included|handled|did|made|was|were)\b`)
	auditClicheRe    = regexp.MustCompile(`(?i)\b(hardworking|team player|detail[- ]oriented|go[- ]getter|self[- ]starter|synergy|think outside the box|passionate professional|results[- ]driven)\b`)
)

var strongActionVerbs = map[string]bool{
	"accelerated": true, "architected": true, "automated": true, "built": true, "championed": true,
	"consolidated": true, "cut": true, "delivered": true, "designed": true, "developed": true,
	"drove": true, "eliminated": true, "engineered": true, "established": true, "expanded": true,
	"grew": true, "implemented": true, "improved": true, "increased": true, "launched": true,
	"led": true, "migrated": true, "modernized": true, "negotiated": true, "optimized": true,
	"orchestrated": true, "pioneered": true, "reduced": true, "refactored": true, "rebuilt": true,
	"scaled": true, "shipped": true, "simplified": true, "spearheaded": true, "streamlined": true,
	"transformed": true, "unified": true, "upgraded": true,
}

func (h *Handler) handleAuditResumeImpact(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if sCode, sMsg := requireSignedIn(p); sCode != 0 {
		httputil.WriteErrForRequest(w, r, sCode, "", sMsg)
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "invalid_id", "invalid resume id")
		return
	}
	res, err := h.repo.GetResumeForOwner(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not load resume")
		return
	}
	if res == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "not_found", "resume not found")
		return
	}
	audit := AuditResumeMapping(res.ID, res.Title, res.Mapping, res.RawText)
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, audit)
}

// AuditResumeMapping performs a deterministic impact, verb, and ATS-safety audit.
func AuditResumeMapping(resumeID, title string, mapping json.RawMessage, rawText string) ResumeImpactAudit {
	var doc struct {
		Summary string `json:"summary"`
		Contact struct {
			Name     string `json:"name"`
			Email    string `json:"email"`
			Phone    string `json:"phone"`
			Location string `json:"location"`
		} `json:"contact"`
		Skills     []json.RawMessage `json:"skills"`
		Experience []struct {
			Company string            `json:"company"`
			Role    string            `json:"role"`
			Start   string            `json:"start"`
			End     string            `json:"end"`
			Bullets []json.RawMessage `json:"bullets"`
		} `json:"experience"`
		Projects []struct {
			Name    string            `json:"name"`
			Bullets []json.RawMessage `json:"bullets"`
		} `json:"projects"`
		Education []json.RawMessage `json:"education"`
	}
	_ = json.Unmarshal(mapping, &doc)

	var textBuf strings.Builder
	textBuf.WriteString(doc.Summary)
	textBuf.WriteByte(' ')

	findings := []BulletAuditFinding{}
	verbCounts := map[string]int{}
	totalBullets, quantified, strongStarts := 0, 0, 0

	inspectBullet := func(path, company, text string) {
		trimmed := strings.TrimSpace(text)
		if trimmed == "" {
			return
		}
		totalBullets++
		textBuf.WriteString(trimmed)
		textBuf.WriteByte(' ')

		hasMetric := auditMetricRe.MatchString(trimmed)
		if hasMetric {
			quantified++
		}
		words := strings.Fields(trimmed)
		firstWord := ""
		if len(words) > 0 {
			firstWord = strings.ToLower(strings.Trim(words[0], ".,:;!?\"'()[]"))
		}
		isStrong := strongActionVerbs[firstWord]
		if isStrong {
			strongStarts++
			verbCounts[firstWord]++
		}

		issues := []string{}
		if !hasMetric {
			issues = append(issues, "No measurable impact (%, $, latency, scale, or count)")
		}
		if auditWeakStartRe.MatchString(trimmed) {
			issues = append(issues, "Starts with passive phrasing")
		} else if !isStrong && firstWord != "" {
			issues = append(issues, "Lead with a concrete past-tense action verb")
		}
		if len(words) < 6 {
			issues = append(issues, "Too brief — add scope and outcome")
		} else if len(words) > 36 {
			issues = append(issues, "Over 36 words — tighten for 6-second scan readability")
		}
		if auditClicheRe.MatchString(trimmed) {
			issues = append(issues, "Contains cliché wording — replace with concrete evidence")
		}

		if len(issues) > 0 && len(findings) < 20 {
			suggestion := "Apply XYZ formula: [Strong Verb] [what you built] resulting in [quantified % / $ / latency outcome]."
			if !hasMetric && isStrong {
				suggestion = "Great action verb! Add one concrete number (e.g., latency cut, users served, % improvement, or team scale)."
			}
			findings = append(findings, BulletAuditFinding{
				Path:       path,
				Company:    company,
				Text:       trimmed,
				HasMetric:  hasMetric,
				StrongVerb: isStrong,
				Issues:     issues,
				Suggestion: suggestion,
			})
		}
	}

	for i, exp := range doc.Experience {
		for j, raw := range exp.Bullets {
			inspectBullet(fmt.Sprintf("experience[%d].bullets[%d]", i, j), exp.Company, extractAuditBulletText(raw))
		}
	}
	for i, proj := range doc.Projects {
		for j, raw := range proj.Bullets {
			inspectBullet(fmt.Sprintf("projects[%d].bullets[%d]", i, j), proj.Name, extractAuditBulletText(raw))
		}
	}

	wordCount := len(strings.Fields(textBuf.String()))
	if wordCount == 0 && strings.TrimSpace(rawText) != "" {
		wordCount = len(strings.Fields(rawText))
	}
	estPages := max(1, (wordCount+449)/450)

	quantPct := 0
	strongPct := 0
	if totalBullets > 0 {
		quantPct = (quantified * 100) / totalBullets
		strongPct = (strongStarts * 100) / totalBullets
	}

	atsScore := 100
	fixes := []string{}
	strengths := []string{}

	if strings.TrimSpace(doc.Contact.Name) == "" {
		atsScore -= 15
		fixes = append(fixes, "Add your full name to the contact header.")
	}
	if strings.TrimSpace(doc.Contact.Email) == "" {
		atsScore -= 15
		fixes = append(fixes, "Include a contact email in the résumé header.")
	}
	if len(doc.Experience) == 0 {
		atsScore -= 20
		fixes = append(fixes, "Add at least one experience role with measurable bullets.")
	}
	if len(doc.Skills) == 0 {
		atsScore -= 15
		fixes = append(fixes, "Add a structured Skills section for ATS keyword matching.")
	} else {
		strengths = append(strengths, fmt.Sprintf("Structured skills section (%d skills listed).", len(doc.Skills)))
	}
	if strings.TrimSpace(doc.Summary) == "" {
		atsScore -= 5
		fixes = append(fixes, "Add a concise 2–3 line professional summary tailored to your target role.")
	}
	if quantPct >= 60 && totalBullets >= 4 {
		strengths = append(strengths, fmt.Sprintf("%d%% of bullets include quantified impact metrics.", quantPct))
	} else if totalBullets > 0 {
		fixes = append(fixes, fmt.Sprintf("Only %d%% of bullets are quantified — target at least 60%% with numbers, percentages, or scale.", quantPct))
	}
	if strongPct >= 70 && totalBullets >= 4 {
		strengths = append(strengths, fmt.Sprintf("%d%% of bullets open with strong action verbs (%d distinct verbs).", strongPct, len(verbCounts)))
	} else if totalBullets > 0 {
		fixes = append(fixes, "Strengthen bullet openings with distinct action verbs (Architected, Reduced, Shipped, Scaled).")
	}
	if estPages > 2 {
		atsScore -= 10
		fixes = append(fixes, fmt.Sprintf("Estimated %d pages (%d words) — condense to 1–2 pages for recruiter scan speed.", estPages, wordCount))
	}

	atsScore = min(max(atsScore, 0), 100)
	overall := (atsScore*40 + quantPct*35 + strongPct*25) / 100
	if totalBullets == 0 {
		overall = atsScore / 2
	}
	overall = min(max(overall, 0), 100)

	grade := "D"
	switch {
	case overall >= 85:
		grade = "A"
	case overall >= 70:
		grade = "B"
	case overall >= 55:
		grade = "C"
	}

	return ResumeImpactAudit{
		ResumeID:          resumeID,
		Title:             title,
		OverallScore:      overall,
		Grade:             grade,
		WordCount:         wordCount,
		EstimatedPages:    estPages,
		TotalBullets:      totalBullets,
		QuantifiedBullets: quantified,
		QuantificationPct: quantPct,
		StrongVerbPct:     strongPct,
		UniqueActionVerbs: len(verbCounts),
		ATSSafetyScore:    atsScore,
		Strengths:         strengths,
		PrioritizedFixes:  fixes,
		BulletFindings:    findings,
	}
}

func extractAuditBulletText(raw json.RawMessage) string {
	var plain string
	if err := json.Unmarshal(raw, &plain); err == nil {
		return plain
	}
	var obj struct {
		Text string `json:"text"`
	}
	if err := json.Unmarshal(raw, &obj); err == nil {
		return obj.Text
	}
	return ""
}
