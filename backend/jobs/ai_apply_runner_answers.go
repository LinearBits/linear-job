package jobs

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"sync"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/safe"

	"github.com/LinearBits/linear-job/internal/jobai"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

// handleRunnerAnswers answers still-empty form fields: saved answers first,
// then the applicant vault, then (for free-text questions only) the AI. An
// attestation the candidate has not answered before always comes back "none".
func (h *Handler) handleRunnerAnswers(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	profileID, store, ok := h.runnerContext(w, r)
	if !ok {
		return
	}
	run, ok := h.runnerRun(w, r, store, profileID)
	if !ok {
		return
	}
	var body struct {
		RunnerID  string       `json:"runnerId"`
		Questions []aiQuestion `json:"questions"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if !runnerHoldsActiveLease(w, r, run, body.RunnerID) {
		return
	}
	if len(body.Questions) > aiApplyMaxQuestions {
		body.Questions = body.Questions[:aiApplyMaxQuestions]
	}
	vault, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "vault query failed")
		return
	}
	library, err := h.repo.ListAnswers(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return
	}
	answerIndex := indexExactAnswers(library)
	app, err := h.repo.GetApplication(ctx, run.ApplicationID, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "application query failed")
		return
	}
	if snapshot := run.ResumeSnapshot; snapshot != nil && app != nil {
		selection := *app
		selection.ResumeID, selection.ResumeVariantID = nil, nil
		if snapshot.ResumeID != "" {
			selection.ResumeID = &snapshot.ResumeID
		}
		if snapshot.VariantID != "" {
			selection.ResumeVariantID = &snapshot.VariantID
		}
		app = &selection
	}
	coverLetter, draftLetter := "", ""
	if letter, err := h.applicationCoverLetter(ctx, profileID, app); err == nil {
		// A letter AI wrote is an AI answer until the candidate approves it.
		if text, draft := letterForRun(letter, run); draft {
			draftLetter = text
		} else {
			coverLetter = text
		}
	}
	resumeMapping := sync.OnceValue(func() json.RawMessage { return h.runnerResumeMapping(ctx, profileID, app) })
	jobAbroad := sync.OnceValue(func() bool { return h.jobOutsideListedCountries(ctx, vault, run, app) })
	aiBudget := aiApplyMaxAIAnswers
	approved := approvedAnswerIndex(run)
	questions := make([]aiQuestion, 0, len(body.Questions))
	out := make([]aiAnswer, 0, len(body.Questions))
	var toDraft []int
	for _, q := range body.Questions {
		q.Label = clampLen(strings.TrimSpace(q.Label), maxLongFieldLen)
		q.Key = clampLen(q.Key, 200)
		if len(q.Options) > aiApplyMaxOptions {
			q.Options = q.Options[:aiApplyMaxOptions]
		}
		q.thisJobOnly = asksAboutJobCountry(q.Label) && jobAbroad()
		answer := aiAnswer{Key: q.Key, Source: "none"}
		libraryAnswer, libraryMatched := exactAnswerFromIndex(q, answerIndex)
		if text, ok := approved[normalizeQuestion(q.Label)]; ok {
			answer.Answer, answer.Source = text, aiAnswerSourceApproved
			if demographicQuestion(q.Label) {
				// The runner fills these from saved values only, and only the
				// candidate can have written this one.
				answer.Source = "library"
			}
		} else if emailFieldLabel(normalizeQuestion(q.Label)) {
			if text, ok := answerFromProfile(q, vault, coverLetter); ok {
				answer.Answer, answer.Source = text, "profile"
			}
		} else if libraryMatched {
			answer.Answer, answer.Source = libraryAnswer, "library"
		} else if strings.TrimSpace(draftLetter) != "" && coverLetterTextField(q) {
			answer.Answer, answer.Source = draftLetter, "ai"
		} else if text, ok := answerFromProfile(q, vault, coverLetter); ok && !(q.thisJobOnly && claimsRightToWork(q.Label, text)) {
			answer.Answer, answer.Source = text, "profile"
		} else if text, ok := pastEmployerAnswer(q, run.JobCompany, resumeMapping()); ok {
			answer.Answer, answer.Source = text, "profile"
		} else if canDraftAIApplyQuestion(q) && aiBudget > 0 {
			aiBudget--
			toDraft = append(toDraft, len(out))
		}
		questions = append(questions, q)
		out = append(out, answer)
	}
	if len(toDraft) > 0 {
		drafter, draftSource, draftProvider := h.runnerAIDrafter(ctx, profileID, run, app)
		for index, text := range draftAnswers(ctx, drafter, questions, toDraft) {
			out[index].Answer, out[index].Source = text, draftSource
			if draftSource == "ai" {
				out[index].Provider = draftProvider
			}
		}
	}
	for i := range out {
		text := ""
		if out[i].Source != "none" && !hasUnresolvedTemplateFields(out[i].Answer) {
			text = fieldAnswer(questions[i], out[i].Answer)
		}
		if out[i].Answer = text; text == "" {
			out[i].Source, out[i].Provider = "none", ""
		}
	}
	if !h.recordRunnerAnswers(ctx, profileID, run, questions, out) {
		withholdUnrecordedDrafts(out)
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"answers": out})
}

// asksAboutJobCountry: a work-authorization or sponsorship question that names
// no country asks about the one the job is in.
func asksAboutJobCountry(label string) bool {
	label = normalizeQuestion(label)
	if !sponsorshipLabel(label) && !workAuthorizationLabel(label) {
		return false
	}
	_, _, named := workAuthorizationForCountries(label, nil)
	return !named
}

// claimsRightToWork: the answer says the candidate may work there as they are.
func claimsRightToWork(label, answer string) bool {
	if sponsorshipLabel(normalizeQuestion(label)) {
		return answer == "No"
	}
	return answer == "Yes"
}

// jobOutsideListedCountries reports whether the run's job is in a country the
// candidate left out of the ones they can work in without sponsorship. No list
// or no known country settles nothing. A job that cannot be read counts as
// outside, which leaves the question to the candidate.
func (h *Handler) jobOutsideListedCountries(ctx context.Context, vault *ApplicantProfile, run *AIApplyRun, app *Application) bool {
	if vault == nil || len(vault.AuthorizedCountries) == 0 {
		return false
	}
	country := ""
	if run.JobID != "" {
		job, err := h.repo.GetJob(ctx, run.JobID)
		if err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply job country unavailable", "run", run.ID, "error", err)
			return true
		}
		if job != nil {
			if jobWorkMode(job.JobSummary) == "remote" && remoteAnywhereRe.MatchString(job.Location) {
				return false
			}
			country = countryKey(job.Country)
		}
	}
	if country == "" && app != nil {
		country = countryKey(jobparse.ResolveCountry(app.CapturedLocation))
	}
	return country != "" && !authorizedCountryKeys(vault.AuthorizedCountries)[country]
}

// markReusableAnswers says which of a run's questions a saved answer would
// fill on later forms.
func (h *Handler) markReusableAnswers(ctx context.Context, profileID string, run *AIApplyRun, answers []RunAnswer) {
	jobAbroad := sync.OnceValue(func() bool {
		vault, err := h.repo.GetApplicantProfile(ctx, profileID)
		if err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply profile unavailable", "profile", profileID, "error", err)
			return true
		}
		app, err := h.repo.GetApplication(ctx, run.ApplicationID, profileID)
		if err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply application unavailable", "profile", profileID, "run", run.ID, "error", err)
		}
		return h.jobOutsideListedCountries(ctx, vault, run, app)
	})
	for i, a := range answers {
		answers[i].Reusable = libraryReusable(aiQuestion{
			Label: a.Label, Options: a.Options, thisJobOnly: asksAboutJobCountry(a.Label) && jobAbroad(),
		})
	}
}

// draftAnswers drafts the indexed questions in parallel and returns what
// finished before the deadline; a question still drafting is left unanswered.
func draftAnswers(ctx context.Context, drafter func(context.Context, aiQuestion) string, questions []aiQuestion, indexes []int) map[int]string {
	out := map[int]string{}
	if drafter == nil || len(indexes) == 0 {
		return out
	}
	draftCtx, cancel := context.WithTimeout(ctx, aiApplyDraftDeadline)
	defer cancel()
	type result struct {
		index int
		text  string
	}
	results := make(chan result, len(indexes))
	slots := make(chan struct{}, aiApplyDraftParallel)
	for _, index := range indexes {
		index := index
		safe.Go(draftCtx, "jobs.ai_apply.draft_answer", func(ctx context.Context) {
			sent := false
			defer func() {
				if !sent {
					results <- result{index: index}
				}
			}()
			select {
			case slots <- struct{}{}:
			case <-ctx.Done():
				return
			}
			defer func() { <-slots }()
			text := drafter(ctx, questions[index])
			sent = true
			results <- result{index: index, text: text}
		})
	}
	for range indexes {
		select {
		case res := <-results:
			if res.text != "" {
				out[res.index] = res.text
			}
		case <-draftCtx.Done():
			return out
		}
	}
	return out
}

// aiApplyAIClient is the AI runtime AI Apply drafts answers with: the
// candidate's own provider, or the platform AI when their plan includes it.
// Nil means no AI is available, so drafts fall back to templates. The runner,
// the preview and the overview's "AI available" flag all use this one rule.
func (h *Handler) aiApplyAIClient(ctx context.Context, p *jobcontract.Profile) *resumeopenai.Client {
	if p == nil {
		return nil
	}
	ai, err := h.resolveAIFeatureClient(ctx, p.ID, FeatureApply)
	if err != nil || ai == nil || !ai.Enabled() {
		return nil
	}
	if ai == h.ai && !h.hasEntitlement(ctx, p, jobcontract.FlagAIResume) {
		return nil
	}
	return ai
}

// runnerAIDrafter returns the draft function, answer source, and safe provider ID.
func (h *Handler) runnerAIDrafter(ctx context.Context, profileID string, run *AIApplyRun, app *Application) (func(context.Context, aiQuestion) string, string, string) {
	p, err := h.profileByID(ctx, profileID)
	if err != nil {
		return templateDrafter(run, app), "template", ""
	}
	ai := h.aiApplyAIClient(ctx, p)
	if ai == nil {
		return templateDrafter(run, app), "template", ""
	}
	provider := ai.Provider()
	if ai == h.ai {
		provider = "platform"
	}
	var job JobMatchData
	if run.JobID != "" {
		if rows, err := h.listJobsForMatch(ctx, []string{run.JobID}, profileID); err == nil && len(rows) > 0 {
			job = rows[0]
		}
	}
	if job.Title == "" && app != nil {
		job.Title, job.CompanyName = app.JobTitle, app.JobCompany
	}
	if h.resumes == nil {
		return templateDrafter(run, app), "template", ""
	}
	resumeSummary := h.runnerResumeSummary(ctx, profileID, app)
	return func(draftCtx context.Context, q aiQuestion) string {
		question := q.Label
		if len(q.Options) > 0 {
			question += "\nAnswer with exactly one of: " + strings.Join(q.Options, " | ")
		}
		draft, err := jobai.AnswerScreeningQuestion(draftCtx, ai, question, job.Title, job.CompanyName, job.Description, resumeSummary)
		if err != nil {
			slog.WarnContext(ctx, "jobs: AI Apply answer draft failed", "profile", profileID, "error", err)
			return ""
		}
		return strings.TrimSpace(draft)
	}, "ai", provider
}

func (h *Handler) runnerResumeSummary(ctx context.Context, profileID string, app *Application) string {
	return clampLen(string(h.runnerResumeMapping(ctx, profileID, app)), 12000)
}

// runnerResumeMapping is the résumé that goes out with the application: its
// tailored variant, else its linked résumé, else the newest one.
func (h *Handler) runnerResumeMapping(ctx context.Context, profileID string, app *Application) json.RawMessage {
	if h.resumes == nil {
		return nil
	}
	var mapping json.RawMessage
	var found bool
	var err error
	switch {
	case app != nil && app.ResumeVariantID != nil && *app.ResumeVariantID != "":
		mapping, found, err = h.resumes.ResumeMappingForVariant(ctx, *app.ResumeVariantID, profileID)
	case app != nil && app.ResumeID != nil && *app.ResumeID != "":
		mapping, found, err = h.resumes.ResumeMappingForOwner(ctx, *app.ResumeID, profileID)
	default:
		resumeID, latestFound, latestErr := h.resumes.LatestResumeIDForOwner(ctx, profileID)
		if latestErr != nil || !latestFound {
			return nil
		}
		mapping, found, err = h.resumes.ResumeMappingForOwner(ctx, resumeID, profileID)
	}
	if err != nil || !found {
		return nil
	}
	return mapping
}

// templateDrafter answers only the motivation/logistics questions the
// template covers well; anything else is left for the candidate.
func templateDrafter(run *AIApplyRun, app *Application) func(context.Context, aiQuestion) string {
	job := JobMatchData{}
	if app != nil {
		job.Title, job.CompanyName = app.JobTitle, app.JobCompany
	}
	return func(_ context.Context, q aiQuestion) string {
		if q.Type != "text" && q.Type != "textarea" {
			return ""
		}
		l := strings.ToLower(q.Label)
		if strings.Contains(l, "why") || strings.Contains(l, "salary") || strings.Contains(l, "compensation") || strings.Contains(l, "relocat") {
			return fallbackAnswerDraft(q.Label, job)
		}
		return ""
	}
}
