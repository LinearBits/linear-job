package jobs

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/google/uuid"

	"github.com/LinearBits/linear-job/internal/jobai"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// An application kit from a pasted job description: a tracked application
// with a tailored résumé variant, a cover letter and a follow-up email, built
// in one step. Kits are applications whose capture_payload.source is "kit".

const (
	minPastedJobChars  = 80
	maxPastedJobChars  = 20000
	maxKitInstructions = 2000
	maxKitsPerDay      = 30
	maxFollowUpNotes   = 1000

	// kitSaveReserve is the end of the request's budget the model calls leave
	// for saving the kit and answering.
	kitSaveReserve = 4 * time.Second
	kitSaveTimeout = 10 * time.Second
)

// FollowUpDraft is the latest follow-up email drafted for an application.
type FollowUpDraft struct {
	Subject   string    `json:"subject"`
	Body      string    `json:"body"`
	DraftedAt time.Time `json:"draftedAt"`
	UsedAI    bool      `json:"usedAi"`
}

// Kit is one application kit. The detail view adds the posting and letter.
type Kit struct {
	ApplicationID   string         `json:"applicationId"`
	JobTitle        string         `json:"jobTitle"`
	Company         string         `json:"company"`
	Location        string         `json:"location,omitempty"`
	JobURL          string         `json:"jobUrl,omitempty"`
	Status          string         `json:"status"`
	ResumeID        string         `json:"resumeId,omitempty"`
	ResumeVariantID string         `json:"resumeVariantId,omitempty"`
	CoverLetterID   string         `json:"coverLetterId,omitempty"`
	FollowUp        *FollowUpDraft `json:"followUp,omitempty"`
	CreatedAt       time.Time      `json:"createdAt"`
	JobDescription  string         `json:"jobDescription,omitempty"`
	Instructions    string         `json:"instructions,omitempty"`
	CoverLetter     *CoverLetter   `json:"coverLetter,omitempty"`
}

// kitStore is optional so handler fakes need not implement it.
type kitStore interface {
	CreatePastedApplication(ctx context.Context, profileID, resumeID, title, company, location, jobURL, description, instructions string) (string, error)
	SetKitParts(ctx context.Context, profileID, applicationID, variantID, coverLetterID string, followUp *FollowUpDraft) error
	ListKits(ctx context.Context, profileID string, limit int) ([]Kit, error)
	GetKit(ctx context.Context, profileID, applicationID string) (*Kit, error)
	SetFollowUpDraft(ctx context.Context, profileID, applicationID string, draft FollowUpDraft) (bool, error)
	LatestApplicationMail(ctx context.Context, profileID, applicationID string) (subject, preview, direction string, at time.Time, found bool, err error)
}

func (h *Handler) kitStore(w http.ResponseWriter, r *http.Request) (kitStore, bool) {
	store := h.storesView().kitStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "kits are not available")
	}
	return store, ok
}

// pastedJobProblem says what is wrong with a pasted posting, or "".
// Messages the kit and letter forms show as they are.
const (
	kitInstructionsTooLong = "Keep your notes for the writer under 2,000 characters."
	kitHeaderMissing       = "We could not read the job title and company from the posting. Add them and try again."
)

func pastedJobProblem(description string) string {
	n := len([]rune(strings.TrimSpace(description)))
	switch {
	case n < minPastedJobChars:
		return "Paste the full job description: at least 80 characters."
	case n > maxPastedJobChars:
		return "The job description is too long. Keep it under 20,000 characters."
	}
	return ""
}

var (
	headerAtRe    = regexp.MustCompile(`(?i)^(.{3,80}?)\s+(?:at|@)\s+(.{2,60})$`)
	headerFieldRe = regexp.MustCompile(`(?i)^(job title|title|role|position|company|employer|organi[sz]ation|location)\s*[:\-–]\s*(.{2,100})$`)
	// Only the verb ignores case: the company must start with a capital, so
	// "About the job" or "join our team" never names one.
	headerJoinRe    = regexp.MustCompile(`\b(?i:join|about)\s+([A-Z][\w&.\- ]{1,40}?)(?:[,.!:]|\s+(?i:as|and|we|is)\b)`)
	headerTrailerRe = regexp.MustCompile(`[\s|·•–-]+$`)
)

// heuristicJobHeader reads "Title at Company", labelled lines and "Join
// Acme" phrasing from the first lines of a posting. It leaves what it cannot
// read empty.
func heuristicJobHeader(description string) jobai.JobHeader {
	var out jobai.JobHeader
	lines := strings.Split(strings.TrimSpace(description), "\n")
	for i, raw := range lines {
		if i >= 12 {
			break
		}
		line := headerTrailerRe.ReplaceAllString(strings.TrimSpace(raw), "")
		if line == "" {
			continue
		}
		if m := headerFieldRe.FindStringSubmatch(line); m != nil {
			value := strings.TrimSpace(m[2])
			switch strings.ToLower(m[1]) {
			case "job title", "title", "role", "position":
				out.Title = firstNonBlank(out.Title, value)
			case "location":
				out.Location = firstNonBlank(out.Location, value)
			default:
				out.Company = firstNonBlank(out.Company, value)
			}
			continue
		}
		if m := headerAtRe.FindStringSubmatch(line); m != nil && out.Title == "" {
			out.Title, out.Company = strings.TrimSpace(m[1]), firstNonBlank(out.Company, strings.TrimSpace(m[2]))
			continue
		}
		if out.Title == "" && i == 0 && len([]rune(line)) <= 80 && !strings.HasSuffix(line, ".") && !postingSectionHeading(line) {
			out.Title = line
		}
	}
	if out.Company == "" {
		for _, m := range headerJoinRe.FindAllStringSubmatch(description, 4) {
			company := strings.TrimSpace(m[1])
			first, _, _ := strings.Cut(strings.ToLower(company), " ")
			if !headerJoinStopWords[first] {
				out.Company = company
				break
			}
		}
	}
	return out
}

// headerJoinStopWords open phrases like "About Us" or "Join Our Team",
// which name no company.
var headerJoinStopWords = map[string]bool{
	"us": true, "our": true, "the": true, "a": true, "an": true, "this": true,
	"me": true, "you": true, "your": true, "my": true, "we": true, "team": true,
}

// postingSectionHeading reports a first line that heads a section of the
// posting (LinkedIn pastes start with "About the job"), not a job title.
func postingSectionHeading(line string) bool {
	lower := strings.ToLower(strings.TrimRight(strings.TrimSpace(line), ":"))
	switch lower {
	case "about", "overview", "description", "job description", "the role", "role overview",
		"summary", "job summary", "responsibilities", "requirements":
		return true
	}
	return strings.HasPrefix(lower, "about ")
}

// pastedJobHeader fills the title and company the candidate left blank: the
// AI reads them when it is allowed, then the heuristic fills any gap.
func (h *Handler) pastedJobHeader(ctx context.Context, p *profile.Profile, ai *resumeopenai.Client, description, title, company string) jobai.JobHeader {
	out := jobai.JobHeader{Title: clampLen(strings.TrimSpace(title), 120), Company: clampLen(strings.TrimSpace(company), 120)}
	if out.Title != "" && out.Company != "" {
		return out
	}
	if ai != nil && ai.Enabled() {
		start := time.Now()
		got, err := jobai.ExtractJobHeader(ctx, ai, description)
		h.noteAIUsage(ctx, p.ID, ai, start, err)
		if err == nil {
			out.Title = firstNonBlank(out.Title, got.Title)
			out.Company = firstNonBlank(out.Company, got.Company)
			out.Location = got.Location
		}
	}
	guess := heuristicJobHeader(description)
	out.Title = clampLen(firstNonBlank(out.Title, guess.Title), 120)
	out.Company = clampLen(firstNonBlank(out.Company, guess.Company), 120)
	out.Location = clampLen(firstNonBlank(out.Location, guess.Location), 120)
	return out
}

func (h *Handler) noteAIUsage(ctx context.Context, profileID string, ai *resumeopenai.Client, start time.Time, err error) {
	h.noteFeatureUsage(ctx, profileID, FeatureWriting, ai, start, err)
}

func (h *Handler) noteFeatureUsage(ctx context.Context, profileID, feature string, ai *resumeopenai.Client, start time.Time, err error) {
	recorder, ok := h.profiles.(aiUsageRecorder)
	if !ok || ai == nil {
		return
	}
	status, msg := "ok", ""
	if err != nil {
		status, msg = "error", err.Error()
	}
	// A call that ran out of time has a finished context, and still counts.
	recordErr := recorder.RecordAIUsageEvent(context.WithoutCancel(ctx), profile.AIUsageEvent{
		ProfileID: profileID, Feature: feature, Provider: ai.Provider(), Model: ai.Model(),
		Status: status, LatencyMs: int(time.Since(start).Milliseconds()), ErrorMessage: msg,
	})
	if recordErr != nil {
		slog.WarnContext(ctx, "jobs: AI usage event was not recorded", "profile", profileID, "feature", feature, "error", recordErr)
	}
}

// templateFollowUp is the follow-up used without AI.
func templateFollowUp(name, title, company string, appliedAt *time.Time) FollowUpDraft {
	when := "recently"
	if appliedAt != nil {
		when = "on " + appliedAt.Format("January 2")
	}
	greeting := "Hello,"
	if company != "" {
		greeting = "Hello " + company + " team,"
	}
	sign := "Thank you,"
	if name != "" {
		sign += "\n" + name
	}
	return FollowUpDraft{
		Subject: "Following up on my application for " + firstNonBlank(title, "the role"),
		Body: fmt.Sprintf("%s\n\nI applied for the %s role %s and wanted to follow up. I'm still very interested and would welcome the chance to talk about how I could help. Is there an update on next steps?\n\n%s",
			greeting, firstNonBlank(title, "open"), when, sign),
		DraftedAt: time.Now().UTC(),
	}
}

// candidateName is the vault's name, then the résumé's, then the account's.
func (h *Handler) candidateName(ctx context.Context, p *profile.Profile, resumeName string) string {
	if vault, err := h.repo.GetApplicantProfile(ctx, p.ID); err == nil && vault != nil && strings.TrimSpace(vault.FullName) != "" {
		return strings.TrimSpace(vault.FullName)
	}
	return firstNonBlank(resumeName, p.DisplayName)
}

// draftFollowUp asks the AI for a follow-up and falls back to the template.
func (h *Handler) draftFollowUp(ctx context.Context, p *profile.Profile, ai *resumeopenai.Client, title, company, history, notes, resumeName string, appliedAt *time.Time) FollowUpDraft {
	name := h.candidateName(ctx, p, resumeName)
	if ai != nil && ai.Enabled() {
		start := time.Now()
		got, err := jobai.DraftFollowUpEmail(ctx, ai, name, title, company, history, notes)
		h.noteAIUsage(ctx, p.ID, ai, start, err)
		if err == nil && got.Subject != "" && got.Body != "" && !hasUnresolvedTemplateFields(got.Body) {
			return FollowUpDraft{Subject: clampLen(got.Subject, 200), Body: clampLen(got.Body, 4000), DraftedAt: time.Now().UTC(), UsedAI: true}
		}
		if err != nil {
			slog.WarnContext(ctx, "jobs: follow-up draft failed; using the template", "profile", p.ID, "error", err)
		}
	}
	return templateFollowUp(name, title, company, appliedAt)
}

// handleCreateKit builds a kit from a pasted job description.
func (h *Handler) handleCreateKit(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.kitStore(w, r)
	if !ok {
		return
	}
	var body struct {
		ResumeID       string `json:"resumeId"`
		JobDescription string `json:"jobDescription"`
		JobTitle       string `json:"jobTitle"`
		Company        string `json:"company"`
		Location       string `json:"location"`
		JobURL         string `json:"jobUrl"`
		Instructions   string `json:"instructions"`
		Tone           string `json:"tone"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	description := strings.TrimSpace(body.JobDescription)
	if msg := pastedJobProblem(description); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	instructions := strings.TrimSpace(body.Instructions)
	if len([]rune(instructions)) > maxKitInstructions {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", kitInstructionsTooLong)
		return
	}
	jobURL := strings.TrimSpace(body.JobURL)
	if jobURL != "" {
		if u, err := url.Parse(jobURL); err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Enter the job link as a web address starting with https://.")
			return
		}
		jobURL = clampLen(jobURL, 2000)
	}
	body.ResumeID = strings.TrimSpace(body.ResumeID)
	if _, err := database.ParseUUID(body.ResumeID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Pick a résumé.")
		return
	}
	if h.resumes == nil {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume store not available")
		return
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, body.ResumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "That résumé was not found. Pick another one.")
		return
	}
	ai, err := h.resolveAllowedAI(ctx, p)
	if err != nil {
		slog.WarnContext(r.Context(), "jobs: kit AI route unavailable", "profile", p.ID, "error", err)
		ai = nil
	}
	// Without AI the header comes from the text alone, so a kit that will be
	// refused is refused before it spends the daily allowance. With AI the
	// extraction itself is the spend.
	if ai == nil || !ai.Enabled() {
		if header := h.pastedJobHeader(ctx, p, nil, description, body.JobTitle, body.Company); header.Title == "" || header.Company == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", kitHeaderMissing)
			return
		}
	}
	undoDailyJob, err := h.takeDailyJob(ctx, p, "job-add:"+uuid.NewString())
	if writeDailyJobLimit(w, err) {
		return
	}
	added := false
	defer func() {
		if !added {
			undoDailyJob()
		}
	}()
	kitSlot, ok := h.takeUsage(w, r, p.ID, usageKits)
	if !ok {
		return
	}
	// Any failure below gives the kit back; only a delivered kit spends it.
	delivered := false
	defer func() {
		if !delivered {
			h.releaseUsage(ctx, p.ID, kitSlot)
		}
	}()
	header := h.pastedJobHeader(ctx, p, ai, description, body.JobTitle, body.Company)
	if header.Title == "" || header.Company == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", kitHeaderMissing)
		return
	}
	header.Location = firstNonBlank(clampLen(strings.TrimSpace(body.Location), 120), header.Location)

	appID, err := store.CreatePastedApplication(ctx, p.ID, body.ResumeID, header.Title, header.Company, header.Location, jobURL, description, instructions)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not create the application")
		return
	}
	added = true
	var warnings []string
	job := JobMatchData{Title: header.Title, CompanyName: header.Company, Description: description}

	variantID, _, _, _, verr := h.createTailoredVariant(ctx, p.ID, body.ResumeID, mapping, job, "Kit")
	if verr != nil {
		slog.WarnContext(r.Context(), "jobs: kit résumé variant failed", "profile", p.ID, "error", verr)
		warnings = append(warnings, "The tailored résumé could not be made; the kit uses your résumé as it is.")
	}

	// The two drafts do not read each other, so the kit waits for the slower
	// one, not for both.
	tone := normalizeTone(body.Tone)
	letterBody, letterSource, letterModel := "", "manual", ""
	var followUp FollowUpDraft
	draftCtx, stopDrafting := withDeadlineReserve(ctx, kitSaveReserve)
	inParallel(func() {
		if ai == nil {
			return
		}
		start := time.Now()
		text, lerr := jobai.GenerateCoverLetterWithNotes(draftCtx, ai, mapping, header.Title, header.Company, description, tone, instructions)
		h.noteAIUsage(ctx, p.ID, ai, start, lerr)
		if lerr == nil && strings.TrimSpace(text) != "" && !hasUnresolvedTemplateFields(text) {
			letterBody, letterSource, letterModel = strings.TrimSpace(text), "ai", ai.Provider()+"/"+ai.Model()
		} else if lerr != nil {
			slog.WarnContext(r.Context(), "jobs: kit cover letter failed; using the template", "profile", p.ID, "error", lerr)
		}
	}, func() {
		followUp = h.draftFollowUp(draftCtx, p, ai, header.Title, header.Company,
			"The candidate is applying now and has not heard back. The email is for about a week after applying.", instructions,
			contactFromResumeMapping(mapping).name, nil)
	})
	stopDrafting()

	// The application is already saved. Finish it even when the request has
	// ended, so a closed tab or a slow model never leaves half a kit.
	saveCtx, stopSaving := context.WithTimeout(context.WithoutCancel(ctx), kitSaveTimeout)
	defer stopSaving()
	if letterBody == "" {
		// Sign it as the follow-up is signed: vault, résumé, then account name.
		signer := ApplicantProfile{}
		if vault, _ := h.repo.GetApplicantProfile(saveCtx, p.ID); vault != nil {
			signer = *vault
		}
		signer.FullName = h.candidateName(saveCtx, p, contactFromResumeMapping(mapping).name)
		letterBody = fallbackExtensionCoverLetter(&signer, mapping, header.Title, header.Company, description, tone)
		if ai == nil {
			warnings = append(warnings, "Without an AI connection the cover letter and follow-up are templates; edit them before sending.")
		}
	}
	coverID := ""
	if letter, cerr := h.repo.CreateCoverLetter(saveCtx, p.ID, nil, header.Company+" — "+header.Title, header.Title, header.Company,
		letterBody, tone, letterSource, letterModel); cerr != nil {
		slog.WarnContext(r.Context(), "jobs: kit cover letter save failed", "profile", p.ID, "error", cerr)
		warnings = append(warnings, "The cover letter could not be saved.")
	} else {
		coverID = letter.ID
	}

	if err := store.SetKitParts(saveCtx, p.ID, appID, variantID, coverID, &followUp); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "could not finish the kit")
		return
	}
	delivered = true
	kit, err := store.GetKit(saveCtx, p.ID, appID)
	if err != nil || kit == nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	h.attachKitLetter(saveCtx, p.ID, kit)
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"kit": kit, "warnings": nonNilSlice(warnings), "usedAi": ai != nil})
}

func (h *Handler) attachKitLetter(ctx context.Context, profileID string, kit *Kit) {
	if kit.CoverLetterID == "" {
		return
	}
	if letter, err := h.repo.GetCoverLetter(ctx, kit.CoverLetterID, profileID); err == nil {
		kit.CoverLetter = letter
	}
}

func (h *Handler) handleListKits(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.kitStore(w, r)
	if !ok {
		return
	}
	kits, err := store.ListKits(r.Context(), p.ID, 100)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"kits": kits})
}

func (h *Handler) handleGetKit(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.kitStore(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	kit, err := store.GetKit(r.Context(), p.ID, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if kit == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	h.attachKitLetter(r.Context(), p.ID, kit)
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"kit": kit})
}

// handleDraftFollowUp drafts a follow-up email for any tracked application
// from its status, dates and latest mail, and keeps it as the latest draft.
func (h *Handler) handleDraftFollowUp(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.kitStore(w, r)
	if !ok {
		return
	}
	id := r.PathValue("id")
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	var body struct {
		Notes string `json:"notes"`
	}
	if !decodeOptionalJSONBody(w, r, &body) {
		return
	}
	if len([]rune(body.Notes)) > maxFollowUpNotes {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "notes are too long")
		return
	}
	app, err := h.repo.GetApplication(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if _, ok := h.takeUsage(w, r, p.ID, usageFollowUps); !ok {
		return
	}
	history := []string{"Application status: " + app.Status + "."}
	if app.AppliedAt != nil {
		days := int(time.Since(*app.AppliedAt).Hours() / 24)
		history = append(history, fmt.Sprintf("Applied on %s (%d days ago).", app.AppliedAt.Format("January 2, 2006"), days))
	} else {
		history = append(history, "Not marked as applied yet.")
	}
	subject, preview, direction, at, found, merr := store.LatestApplicationMail(ctx, p.ID, id)
	switch {
	case merr != nil:
		// Say nothing about mail: "no email yet" could contradict a reply.
		slog.WarnContext(r.Context(), "jobs: follow-up draft could not read the mail history", "profile", p.ID, "application", id, "error", merr)
	case found:
		who := "The employer wrote"
		if direction == "outbound" {
			who = "The candidate last wrote"
		}
		history = append(history, fmt.Sprintf("%s on %s, subject %q: %s", who, at.Format("January 2"), subject, clampLen(preview, 400)))
	default:
		history = append(history, "No email from the employer yet.")
	}
	ai, err := h.resolveAllowedAI(ctx, p)
	if err != nil {
		ai = nil
	}
	resumeName := ""
	if app.ResumeID != nil && h.resumes != nil {
		if mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, *app.ResumeID, p.ID); err == nil && found {
			resumeName = contactFromResumeMapping(mapping).name
		}
	}
	draft := h.draftFollowUp(ctx, p, ai, app.JobTitle, app.JobCompany, strings.Join(history, "\n"), body.Notes, resumeName, app.AppliedAt)
	if _, err := store.SetFollowUpDraft(ctx, p.ID, id, draft); err != nil {
		slog.WarnContext(r.Context(), "jobs: follow-up draft not kept", "profile", p.ID, "error", err)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"followUp": draft})
}

// --- Repository ---

const kitColumns = `a.id::text, a.job_title, a.job_company, coalesce(a.capture_payload ->> 'location', ''),
	a.source_url, a.status, coalesce(a.resume_id::text, ''), coalesce(a.resume_variant_id::text, ''),
	coalesce(a.cover_letter_id::text, ''), a.follow_up_draft, a.created_at`
