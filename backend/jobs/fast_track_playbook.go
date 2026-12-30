package jobs

import (
	"fmt"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

type rolePlaybookRequest struct {
	JobID          string   `json:"jobId"`
	ApplicationID  string   `json:"applicationId"`
	Title          string   `json:"title"`
	Company        string   `json:"company"`
	Location       string   `json:"location"`
	EmploymentType string   `json:"employmentType"`
	ContractType   string   `json:"contractType"`
	WorkMode       string   `json:"workMode"`
	CompSummary    string   `json:"compSummary"`
	Description    string   `json:"description"`
	Skills         []string `json:"skills"`
	ApplyURL       string   `json:"applyUrl"`
	Status         string   `json:"status"`
	PostedAt       string   `json:"postedAt"`
	PolishWithAI   bool     `json:"polishWithAi"`
	ScriptID       string   `json:"scriptId"`
}

func (h *Handler) handleRoleFastTrackPlaybook(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	h.serveRoleFastTrackPlaybook(w, r, p.ID, p.DisplayName)
}

func (h *Handler) handleExtensionRoleFastTrackPlaybook(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.serveRoleFastTrackPlaybook(w, r, profileID, "")
}

func (h *Handler) serveRoleFastTrackPlaybook(w http.ResponseWriter, r *http.Request, profileID, displayName string) {
	ctx := r.Context()
	var req rolePlaybookRequest
	if !decodeJSONBody(w, r, &req) {
		return
	}
	req.Title = clampLen(strings.TrimSpace(pgtext.Text(req.Title)), maxTitleLen)
	req.Company = clampLen(strings.TrimSpace(pgtext.Text(req.Company)), maxTitleLen)
	req.Location = clampLen(strings.TrimSpace(pgtext.Text(req.Location)), maxShortFieldLen)
	req.Description = clampLen(strings.TrimSpace(pgtext.Text(req.Description)), maxJDChars)

	var postedAt *time.Time
	if strings.TrimSpace(req.PostedAt) != "" {
		if t, err := time.Parse(time.RFC3339, strings.TrimSpace(req.PostedAt)); err == nil {
			postedAt = &t
		}
	}

	if req.ApplicationID != "" {
		if _, err := database.ParseUUID(req.ApplicationID); err == nil {
			if app, aerr := h.repo.GetApplication(ctx, req.ApplicationID, profileID); aerr == nil && app != nil {
				req.Title = firstNonBlank(req.Title, app.JobTitle)
				req.Company = firstNonBlank(req.Company, app.JobCompany)
				req.EmploymentType = firstNonBlank(req.EmploymentType, app.EmploymentType)
				req.ContractType = firstNonBlank(req.ContractType, app.ContractType)
				req.WorkMode = firstNonBlank(req.WorkMode, app.WorkMode)
				req.Status = firstNonBlank(req.Status, app.Status)
				req.Description = firstNonBlank(req.Description, app.CapturedDescription)
				if req.JobID == "" && app.JobID != "" {
					req.JobID = app.JobID
				}
			}
		}
	}
	var applyChannel string
	if req.JobID != "" {
		if _, err := database.ParseUUID(req.JobID); err == nil {
			if job, jerr := h.repo.GetJob(ctx, req.JobID); jerr == nil && job != nil {
				if visible, verr := h.jobVisibleTo(ctx, req.JobID, profileID); verr == nil && visible {
					req.Title = firstNonBlank(req.Title, job.Title)
					req.Company = firstNonBlank(req.Company, job.CompanyName)
					req.Location = firstNonBlank(req.Location, job.Location)
					req.EmploymentType = firstNonBlank(req.EmploymentType, job.EmploymentType)
					req.ContractType = firstNonBlank(req.ContractType, job.ContractType)
					req.WorkMode = firstNonBlank(req.WorkMode, job.WorkMode)
					req.Description = firstNonBlank(req.Description, job.Description)
					req.ApplyURL = firstNonBlank(req.ApplyURL, job.ApplyURL)
					applyChannel = job.ApplicationChannel
					if len(req.Skills) == 0 {
						req.Skills = job.Skills
					}
					if postedAt == nil && job.PostedAt != nil {
						postedAt = job.PostedAt
					}
				}
			}
		}
	}

	if req.Title == "" && req.Company == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "title or company is required")
		return
	}
	if req.EmploymentType == "" {
		req.EmploymentType = jobparse.DeriveEmploymentType("", req.Title, req.Description)
	}
	if req.ContractType == "" {
		req.ContractType = jobparse.DeriveContractType("", req.Title, req.Description)
	}

	senderName := strings.TrimSpace(displayName)
	var portfolioLink, githubLink, currentRole string
	var topSkills, matchedSkills, missingSkills []string

	if vault, verr := h.repo.GetApplicantProfile(ctx, profileID); verr == nil && vault != nil {
		if strings.TrimSpace(vault.FullName) != "" {
			senderName = strings.TrimSpace(vault.FullName)
		}
		portfolioLink = strings.TrimSpace(vault.PortfolioURL)
		githubLink = strings.TrimSpace(vault.GitHubURL)
		if parsed, ok := readResumeEnrichmentMetadata(vault.Extra); ok {
			currentRole = strings.TrimSpace(parsed.CurrentTitle)
			topSkills = parsed.TopSkills
		}
	}
	if h.resumes != nil && req.Description != "" {
		if _, mapping, found, rerr := h.resolveExtensionResumeMapping(ctx, profileID, "", ""); rerr == nil && found && len(mapping) > 0 {
			res := evaluateJobMatch(mapping, JobMatchData{
				Title:       req.Title,
				CompanyName: req.Company,
				Description: req.Description,
			})
			matchedSkills = res.MatchedSkills
			missingSkills = res.MissingSkills
		}
	}

	warmContacts := []WarmContactMatch{}
	if cStore, ok := h.contactStore(); ok && req.Company != "" {
		if contacts, cerr := cStore.ListContacts(ctx, profileID, "", ""); cerr == nil {
			targetKey := normalizeEmployerKey(req.Company)
			for _, c := range contacts {
				if targetKey != "" && normalizeEmployerKey(c.CompanyName) == targetKey {
					warmContacts = append(warmContacts, WarmContactMatch{
						ContactID:    c.ID,
						FullName:     c.FullName,
						Role:         c.Role,
						Relationship: c.Relationship,
						Email:        c.Email,
						LinkedInURL:  c.LinkedInURL,
						LeadStatus:   c.LeadStatus,
					})
				}
			}
		}
	}

	playbook := buildRoleFastTrackPlaybook(req, applyChannel, postedAt, senderName, currentRole, firstNonBlank(portfolioLink, githubLink), topSkills, matchedSkills, missingSkills, warmContacts, time.Now().UTC())

	// One AI call per request: the named script, else the first one.
	if req.PolishWithAI && len(playbook.Scripts) > 0 {
		i := 0
		if targetID := strings.TrimSpace(req.ScriptID); targetID != "" {
			i = slices.IndexFunc(playbook.Scripts, func(s OutreachScript) bool { return s.ID == targetID })
		}
		if i >= 0 {
			script := &playbook.Scripts[i]
			slot, ok := h.takeUsage(w, r, profileID, usageFollowUps)
			if !ok {
				return
			}
			if subj, body, usedAI := h.polishOutreachDraft(ctx, profileID, req.Title, req.Company, script.Subject, script.Body); usedAI {
				script.Subject, script.Body, script.Polished = subj, body, true
			} else {
				h.releaseUsage(ctx, profileID, slot)
			}
		}
	}

	httputil.WriteJSON(w, http.StatusOK, playbook)
}

func buildRoleFastTrackPlaybook(
	req rolePlaybookRequest,
	applyChannel string,
	postedAt *time.Time,
	senderName, currentRole, proofLink string,
	topSkills, matchedSkills, missingSkills []string,
	warmContacts []WarmContactMatch,
	now time.Time,
) RoleFastTrackPlaybook {
	title := firstNonBlank(req.Title, "this role")
	company := firstNonBlank(req.Company, "the company")
	signOff := firstNonBlank(senderName, "Candidate")

	score := 55
	signals := []string{}
	if postedAt != nil && !postedAt.IsZero() && now.After(*postedAt) {
		ageHours := now.Sub(*postedAt).Hours()
		switch {
		case ageHours <= 24:
			score += 25
			signals = append(signals, "Posted within 24 hours — prime early-applicant advantage")
		case ageHours <= 72:
			score += 15
			signals = append(signals, "Posted within 3 days — recruiter is actively screening")
		case ageHours <= 14*24:
			score += 5
			signals = append(signals, "Posted within 2 weeks — pair your apply with direct outreach")
		default:
			score -= 15
			signals = append(signals, "Posting is over 2 weeks old — bypass ATS via hiring manager or recruiter DM")
		}
	}
	if req.EmploymentType == "contract" || req.EmploymentType == "temporary" {
		score += 15
		signals = append(signals, "Contract / short-cycle role — emphasize immediate start date & exact stack")
	} else if req.EmploymentType == "part_time" {
		score += 10
		signals = append(signals, "Part-time / flexible role — lead with weekly availability & clear deliverables")
	}
	if applyChannel == "email" || applyChannel == "internal" {
		score += 10
		signals = append(signals, "Direct apply channel — skips heavy multi-page ATS queues")
	}
	if len(warmContacts) > 0 {
		score += 15
		signals = append(signals, fmt.Sprintf("%d warm contact%s already in your Network CRM at %s", len(warmContacts), pluralS(len(warmContacts)), company))
	}
	score = max(10, min(100, score))
	verdict := "active"
	if score >= 75 {
		verdict = "fast_lane"
	} else if score < 45 {
		verdict = "crowded"
	}

	roleCore := roleSearchFamily(title)
	companyEnc := url.QueryEscape(company)
	peopleLinks := []PeopleSearchLink{
		{
			ID:          "hiring-manager",
			Label:       "Find Hiring Manager",
			Description: fmt.Sprintf("Engineering / %s managers at %s", roleCore, company),
			URL:         "https://www.linkedin.com/search/results/people/?keywords=" + url.QueryEscape(fmt.Sprintf("%s %s manager", company, roleCore)),
		},
		{
			ID:          "recruiter",
			Label:       "Find Technical Recruiter",
			Description: fmt.Sprintf("Recruiters & talent partners at %s", company),
			URL:         "https://www.linkedin.com/search/results/people/?keywords=" + url.QueryEscape(fmt.Sprintf("%s technical recruiter", company)),
		},
		{
			ID:          "team-peers",
			Label:       "Find Team Engineers",
			Description: fmt.Sprintf("Peers in %s at %s who can refer you", roleCore, company),
			URL:         "https://www.linkedin.com/search/results/people/?keywords=" + url.QueryEscape(fmt.Sprintf("%s %s", company, roleCore)),
		},
		{
			ID:          "hiring-posts",
			Label:       "Recent Hiring Posts",
			Description: fmt.Sprintf("Direct hiring posts mentioning %s", company),
			URL:         "https://www.linkedin.com/search/results/content/?keywords=" + companyEnc + "+hiring+" + url.QueryEscape(roleCore) + "&sortBy=%22date_posted%22",
		},
	}
	if req.EmploymentType == "contract" || req.EmploymentType == "temporary" {
		peopleLinks = append([]PeopleSearchLink{{
			ID:          "staffing-recruiter",
			Label:       "Find Staffing / Contract Recruiter",
			Description: fmt.Sprintf("Contract & staffing recruiters hiring for %s", company),
			URL:         "https://www.linkedin.com/search/results/people/?keywords=" + url.QueryEscape(fmt.Sprintf("%s contract recruiter staffing", company)),
		}}, peopleLinks...)
	}

	leadSkills := matchedSkills
	if len(leadSkills) == 0 {
		leadSkills = req.Skills
	}
	if len(leadSkills) == 0 {
		leadSkills = topSkills
	}
	if len(leadSkills) > 3 {
		leadSkills = leadSkills[:3]
	}
	skillPhrase := "relevant production engineering work"
	if len(leadSkills) > 0 {
		skillPhrase = strings.Join(leadSkills, ", ")
	}
	proofLine := ""
	if proofLink != "" {
		proofLine = "\nYou can see recent work here: " + proofLink
	}
	introRole := ""
	if currentRole != "" {
		introRole = " as a " + currentRole
	}

	scripts := make([]OutreachScript, 0, 4)
	if req.EmploymentType == "contract" || req.EmploymentType == "temporary" {
		contractNote := "contract"
		if req.ContractType != "" {
			contractNote = strings.ToUpper(strings.ReplaceAll(req.ContractType, "_", "-")) + " contract"
		}
		scripts = append(scripts, OutreachScript{
			ID:       "contract-fast-pitch",
			Label:    "Contract / Staffing Fast-Track Pitch",
			Channel:  "linkedin",
			Audience: "staffing",
			Subject:  fmt.Sprintf("Immediate availability — %s (%s)", title, company),
			Body: fmt.Sprintf(
				"Hi [Name],\n\nI saw the %s %s opening at %s and wanted to reach out directly. I have hands-on production experience with %s%s and am available to start immediately.%s\n\nHappy to share my résumé and align on rate/timeline on a quick 10-minute call this week.\n\nBest,\n%s",
				contractNote, title, company, skillPhrase, introRole, proofLine, signOff,
			),
		})
	}
	if req.EmploymentType == "part_time" || req.ContractType == "fractional" || req.ContractType == "freelance" {
		scripts = append(scripts, OutreachScript{
			ID:       "part-time-scope-pitch",
			Label:    "Part-Time / Fractional Value Pitch",
			Channel:  "email",
			Audience: "hiring_manager",
			Subject:  fmt.Sprintf("%s — flexible part-time/fractional support for %s", title, company),
			Body: fmt.Sprintf(
				"Hi [Name],\n\nI came across the %s opportunity at %s. I specialize in %s%s and love stepping into focused, high-impact scopes without ramp-up overhead.%s\n\nWould you be open to a quick 15-minute chat about the top priorities you'd like knocked out in the first 30 days?\n\nBest,\n%s",
				title, company, skillPhrase, introRole, proofLine, signOff,
			),
		})
	}
	scripts = append(scripts,
		OutreachScript{
			ID:       "hiring-manager-dm",
			Label:    "Hiring Manager 3-Line Bypass",
			Channel:  "linkedin",
			Audience: "hiring_manager",
			Subject:  fmt.Sprintf("%s at %s — quick note", title, company),
			Body: fmt.Sprintf(
				"Hi [Name],\n\nI just applied for the %s role at %s and wanted to introduce myself directly. My background%s aligns closely with your stack (%s), and I'd be excited to help the team ship quickly.%s\n\nWould love to connect or share any extra context helpful for your review.\n\nBest,\n%s",
				title, company, introRole, skillPhrase, proofLine, signOff,
			),
		},
		OutreachScript{
			ID:       "recruiter-inmail",
			Label:    "Recruiter Direct Email / InMail",
			Channel:  "email",
			Audience: "recruiter",
			Subject:  fmt.Sprintf("Application for %s — %s", title, signOff),
			Body: fmt.Sprintf(
				"Hi [Name],\n\nI recently submitted my application for the %s opening at %s. With strong hands-on experience in %s, I think I could be a strong match for what the team is hiring for.%s\n\nPlease let me know if a brief intro call makes sense this week.\n\nBest regards,\n%s",
				title, company, skillPhrase, proofLine, signOff,
			),
		},
		OutreachScript{
			ID:       "warm-referral-ask",
			Label:    "Warm Referral Ask",
			Channel:  "linkedin",
			Audience: "referral",
			Subject:  fmt.Sprintf("Quick question about %s at %s", title, company),
			Body: fmt.Sprintf(
				"Hi [Name],\n\nHope you're doing well! I noticed %s is hiring for a %s role that lines up closely with my work in %s. Would you be open to a quick question about the team—or referring me if it seems like a fit? Zero pressure either way!\n\nThanks,\n%s",
				company, title, skillPhrase, signOff,
			),
		},
	)

	quickWins := make([]string, 0, 4)
	if len(matchedSkills) > 0 {
		top := matchedSkills
		if len(top) > 4 {
			top = top[:4]
		}
		quickWins = append(quickWins, "Lead your résumé top third and DM with your matched strengths: "+strings.Join(top, ", "))
	}
	if len(missingSkills) > 0 {
		gaps := missingSkills
		if len(gaps) > 3 {
			gaps = gaps[:3]
		}
		quickWins = append(quickWins, "Surface any adjacent experience with "+strings.Join(gaps, ", ")+" before applying")
	}
	if len(warmContacts) > 0 {
		quickWins = append(quickWins, fmt.Sprintf("Start with %s (%s) — you already have a warm connection at %s", warmContacts[0].FullName, firstNonBlank(warmContacts[0].Relationship, "contact"), company))
	} else {
		quickWins = append(quickWins, fmt.Sprintf("Add 1 hiring manager or recruiter at %s via the links above and log your outreach to trigger automatic follow-ups", company))
	}
	if req.Status == "" || req.Status == "saved" {
		quickWins = append(quickWins, "Apply within 24 hours and send a Hiring Manager note within 15 minutes of submitting")
	} else if req.Status == "applied" {
		quickWins = append(quickWins, "Follow up directly in 3-5 days with a concrete work sample or relevant GitHub/portfolio link")
	}

	return RoleFastTrackPlaybook{
		Title:          title,
		Company:        company,
		EmploymentType: req.EmploymentType,
		ContractType:   req.ContractType,
		SpeedScore:     score,
		SpeedVerdict:   verdict,
		Signals:        signals,
		PeopleLinks:    peopleLinks,
		WarmContacts:   warmContacts,
		Scripts:        scripts,
		QuickWins:      quickWins,
		MatchedSkills:  matchedSkills,
		MissingSkills:  missingSkills,
	}
}

func roleSearchFamily(title string) string {
	lower := strings.ToLower(title)
	switch {
	case strings.Contains(lower, "frontend") || strings.Contains(lower, "front-end") || strings.Contains(lower, "react"):
		return "frontend"
	case strings.Contains(lower, "backend") || strings.Contains(lower, "back-end") || strings.Contains(lower, "golang") || strings.Contains(lower, "java"):
		return "backend"
	case strings.Contains(lower, "full stack") || strings.Contains(lower, "fullstack") || strings.Contains(lower, "full-stack"):
		return "full stack"
	case strings.Contains(lower, "devops") || strings.Contains(lower, "sre") || strings.Contains(lower, "platform") || strings.Contains(lower, "infra"):
		return "platform infrastructure"
	case strings.Contains(lower, "data") || strings.Contains(lower, "machine learning") || strings.Contains(lower, "ai"):
		return "data AI"
	case strings.Contains(lower, "mobile") || strings.Contains(lower, "ios") || strings.Contains(lower, "android"):
		return "mobile"
	case strings.Contains(lower, "security"):
		return "security"
	case strings.Contains(lower, "qa") || strings.Contains(lower, "quality") || strings.Contains(lower, "test"):
		return "QA engineering"
	default:
		return "engineering"
	}
}
