package jobs

import (
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// ExtractedMailActions captures deterministic structured signals parsed out of
// an employer/recruiter email thread so candidates can sync rounds, deadlines, and offers in 1 click.
type ExtractedMailActions struct {
	ThreadID        string   `json:"threadId"`
	ApplicationID   string   `json:"applicationId,omitempty"`
	DetectedKind    string   `json:"detectedKind"`    // "interview_invite" | "assessment_invite" | "offer" | "deadline" | ""
	SuggestedAction string   `json:"suggestedAction"` // "schedule_interview" | "add_deadline_reminder" | "log_offer" | ""
	RoundType       string   `json:"roundType,omitempty"`
	RoundName       string   `json:"roundName,omitempty"`
	MeetingURLs     []string `json:"meetingUrls"`
	DateHints       []string `json:"dateHints"`
	CompHints       []string `json:"compHints"`
	EstimatedBase   *int     `json:"estimatedBase,omitempty"`
	DeadlineSummary string   `json:"deadlineSummary,omitempty"`
}

var (
	meetingURLRe = regexp.MustCompile(`https?://(?:[\w-]+\.)?(?:zoom\.us|meet\.google\.com|teams\.microsoft\.com|webex\.com|coderpad\.io|hackerrank\.com|codesignal\.com|karat\.io|calendly\.com|goodtime\.io|ashbyhq\.com/schedule|greenhouse\.io/interview)[^\s<>)"']*`)
	dateHintRe   = regexp.MustCompile(`(?i)\b(?:mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*,?\s+(?:[0-9]{1,2}(?:st|nd|rd|th)?|[a-z]+\s+[0-9]{1,2})(?:\s*(?:at|@)\s*[0-9]{1,2}(?::[0-9]{2})?\s*(?:am|pm)?(?:\s*[A-Z]{2,4})?)?`)
	deadlineRe   = regexp.MustCompile(`(?i)\b(?:complete|submit|due|expires?|within|by)\s+(?:the\s+next\s+)?(?:[0-9]{1,3}\s+(?:hours?|days?|business days)|(?:mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z.,\s0-9:/-]+)`)
	salaryHintRe = regexp.MustCompile(`\$\s*([1-9][0-9]{1,2}(?:,[0-9]{3})+|[1-9][0-9]{2}\s*[kK])`)
)

// ExtractMailActions deterministically extracts meeting URLs, dates, deadlines,
// and compensation cues from an email thread.
func ExtractMailActions(threadID, applicationID, subject, body, label string) ExtractedMailActions {
	out := ExtractedMailActions{
		ThreadID:      threadID,
		ApplicationID: applicationID,
		MeetingURLs:   []string{},
		DateHints:     []string{},
		CompHints:     []string{},
	}
	corpus := subject + "\n" + body
	low := strings.ToLower(corpus)

	seenURLs := map[string]bool{}
	for _, u := range meetingURLRe.FindAllString(corpus, 5) {
		clean := strings.TrimRight(u, ".,;:")
		if !seenURLs[clean] {
			seenURLs[clean] = true
			out.MeetingURLs = append(out.MeetingURLs, clean)
		}
	}

	seenDates := map[string]bool{}
	for _, d := range dateHintRe.FindAllString(corpus, 5) {
		clean := strings.Join(strings.Fields(d), " ")
		if len(clean) >= 5 && !seenDates[strings.ToLower(clean)] {
			seenDates[strings.ToLower(clean)] = true
			out.DateHints = append(out.DateHints, clean)
		}
	}

	if dl := deadlineRe.FindString(corpus); dl != "" {
		out.DeadlineSummary = clampLen(strings.Join(strings.Fields(dl), " "), 140)
	}

	seenComp := map[string]bool{}
	for _, m := range salaryHintRe.FindAllStringSubmatch(corpus, 5) {
		if len(m) < 2 {
			continue
		}
		raw := strings.TrimSpace(m[0])
		if !seenComp[raw] {
			seenComp[raw] = true
			out.CompHints = append(out.CompHints, raw)
		}
		if out.EstimatedBase == nil {
			valStr := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(m[1]), ",", ""))
			mult := 1
			if strings.HasSuffix(valStr, "k") {
				mult = 1000
				valStr = strings.TrimSpace(strings.TrimSuffix(valStr, "k"))
			}
			if v, err := strconv.Atoi(valStr); err == nil {
				annual := v * mult
				if annual >= 30000 && annual <= 2000000 {
					out.EstimatedBase = &annual
				}
			}
		}
	}

	isOffer := label == "offer" || strings.Contains(low, "offer letter") || strings.Contains(low, "pleased to offer") || strings.Contains(low, "base salary")
	isAssess := label == "assessment_invite" || strings.Contains(low, "coding challenge") || strings.Contains(low, "technical assessment") || strings.Contains(low, "hackerrank") || strings.Contains(low, "codesignal") || strings.Contains(low, "take-home")
	isInterview := label == "interview" || len(out.MeetingURLs) > 0 || strings.Contains(low, "schedule an interview") || strings.Contains(low, "availability for a call") || strings.Contains(low, "phone screen") || strings.Contains(low, "technical screen") || strings.Contains(low, "onsite")

	switch {
	case isOffer:
		out.DetectedKind = "offer"
		out.SuggestedAction = "log_offer"
	case isAssess:
		out.DetectedKind = "assessment_invite"
		out.SuggestedAction = "add_deadline_reminder"
	case isInterview:
		out.DetectedKind = "interview_invite"
		out.SuggestedAction = "schedule_interview"
		switch {
		case strings.Contains(low, "system design"):
			out.RoundType = "system_design"
			out.RoundName = "System design round"
		case strings.Contains(low, "hiring manager"):
			out.RoundType = "hiring_manager"
			out.RoundName = "Hiring manager screen"
		case strings.Contains(low, "onsite") || strings.Contains(low, "virtual loop"):
			out.RoundType = "onsite"
			out.RoundName = "Onsite / loop"
		case strings.Contains(low, "recruiter") || strings.Contains(low, "phone screen") || strings.Contains(low, "intro call"):
			out.RoundType = "recruiter"
			out.RoundName = "Recruiter screen"
		default:
			out.RoundType = "technical"
			out.RoundName = "Technical interview"
		}
	case out.DeadlineSummary != "":
		out.DetectedKind = "deadline"
		out.SuggestedAction = "add_deadline_reminder"
	}

	return out
}

func (h *Handler) handleGetMailExtractedActions(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return
	}
	thread, err := h.repo.GetEmailThread(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "thread query failed")
		return
	}
	if thread == nil || thread.Deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread not found")
		return
	}
	messages, err := h.repo.ListEmailMessages(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "messages query failed")
		return
	}
	body := ""
	label := thread.Label
	for i := len(messages) - 1; i >= 0; i-- {
		if messages[i].Direction == "inbound" {
			body = messages[i].BodyText
			if label == "" {
				label = messages[i].Label
			}
			break
		}
	}
	if body == "" && len(messages) > 0 {
		body = messages[len(messages)-1].BodyText
	}
	actions := ExtractMailActions(thread.ID, thread.ApplicationID, thread.Subject, body, label)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"extracted": actions})
}

func (h *Handler) handleApplyMailExtractedAction(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid thread id")
		return
	}
	thread, err := h.repo.GetEmailThread(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "thread query failed")
		return
	}
	if thread == nil || thread.Deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "thread not found")
		return
	}
	messages, err := h.repo.ListEmailMessages(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "messages query failed")
		return
	}
	if strings.TrimSpace(thread.ApplicationID) == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "link this email thread to an application first")
		return
	}
	var body struct {
		Action     string `json:"action"` // schedule_interview | add_deadline_reminder | log_offer
		RoundName  string `json:"roundName"`
		RoundType  string `json:"roundType"`
		Note       string `json:"note"`
		DueDays    int    `json:"dueDays"`
		BaseSalary *int   `json:"baseSalary"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}

	app, err := h.repo.GetApplication(ctx, thread.ApplicationID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "application query failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "linked application not found")
		return
	}

	latestBody := ""
	for i := len(messages) - 1; i >= 0; i-- {
		if messages[i].Direction == "inbound" {
			latestBody = messages[i].BodyText
			break
		}
	}
	extracted := ExtractMailActions(thread.ID, thread.ApplicationID, thread.Subject, latestBody, thread.Label)

	switch body.Action {
	case "schedule_interview":
		offersStore, ok := h.offersPrepStore()
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database unavailable")
			return
		}
		roundName := clampLen(strings.TrimSpace(body.RoundName), 120)
		if roundName == "" {
			roundName = firstNonBlank(extracted.RoundName, "Interview round")
		}
		roundType := strings.TrimSpace(body.RoundType)
		if !prepRoundTypes[roundType] {
			roundType = firstNonBlank(extracted.RoundType, "technical")
		}
		noteText := clampLen(strings.TrimSpace(body.Note), maxPrepTextLen)
		if noteText == "" && len(extracted.MeetingURLs) > 0 {
			noteText = "Meeting link: " + extracted.MeetingURLs[0]
		}
		if len(extracted.DateHints) > 0 {
			noteText = strings.TrimSpace(noteText + "\nDate cues: " + strings.Join(extracted.DateHints, ", "))
		}
		created, err := offersStore.CreateInterviewPrepNote(ctx, p.ID, app.ID, roundName, roundType, thread.Counterpart, "", noteText, "upcoming", nil, nil)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not create interview round")
			return
		}
		httputil.WriteJSON(w, http.StatusCreated, map[string]any{"created": "interview_round", "prepNote": created})

	case "add_deadline_reminder":
		if terminalApplicationStatus(app.Status) {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "closed applications cannot have new reminders")
			return
		}
		pipeStore, ok := h.pipelineStore()
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database unavailable")
			return
		}
		dueDays := body.DueDays
		if dueDays <= 0 || dueDays > 30 {
			dueDays = 2
		}
		dueAt := time.Now().UTC().Add(time.Duration(dueDays) * 24 * time.Hour)
		noteText := clampLen(strings.TrimSpace(body.Note), 500)
		if noteText == "" {
			if extracted.DeadlineSummary != "" {
				noteText = "Assessment / action deadline: " + extracted.DeadlineSummary
			} else {
				noteText = "Follow up on email: " + clampLen(thread.Subject, 120)
			}
		}
		ev, err := pipeStore.InsertApplicationEvent(ctx, app.ID, p.ID, "reminder", app.Status, app.Status, noteText, &dueAt)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not create reminder")
			return
		}
		httputil.WriteJSON(w, http.StatusCreated, map[string]any{"created": "reminder", "reminder": ev})

	case "log_offer":
		offersStore, ok := h.offersPrepStore()
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database unavailable")
			return
		}
		base := 0
		if body.BaseSalary != nil {
			base = *body.BaseSalary
		} else if extracted.EstimatedBase != nil {
			base = *extracted.EstimatedBase
		}
		if base < 0 || base > 10_000_000 {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid baseSalary")
			return
		}
		notes := clampLen(strings.TrimSpace(body.Note), maxPrepTextLen)
		if notes == "" && len(extracted.CompHints) > 0 {
			notes = "Extracted from offer email: " + strings.Join(extracted.CompHints, ", ")
		}
		company := firstNonBlank(app.JobCompany, "Company")
		roleTitle := firstNonBlank(app.JobTitle, "Role")
		status := "pending"
		currency := "USD"
		bonusPct, signOn, equity, vestYears, benefits, pto := 0.0, 0, 0, 4, 0, 15
		remote, location := false, ""
		offer, err := offersStore.CreateJobOffer(ctx, p.ID, JobOfferInput{
			ApplicationID:   app.ID,
			CompanyName:     &company,
			RoleTitle:       &roleTitle,
			Currency:        &currency,
			BaseSalary:      &base,
			AnnualBonusPct:  &bonusPct,
			SignOnBonus:     &signOn,
			EquityTotal:     &equity,
			EquityVestYears: &vestYears,
			BenefitsAnnual:  &benefits,
			PTODays:         &pto,
			Remote:          &remote,
			Location:        &location,
			Status:          &status,
			Notes:           &notes,
		})
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not create offer")
			return
		}
		httputil.WriteJSON(w, http.StatusCreated, map[string]any{"created": "offer", "offer": computeTotalComp(offer)})

	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "action must be schedule_interview, add_deadline_reminder, or log_offer")
	}
}
