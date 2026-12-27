package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"time"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-job/internal/jobai"
	"github.com/LinearBits/linear-job/internal/resumefocus"
)

// The AI Apply learning loop: what a run answered (and whether the candidate
// agreed), which questions it could not answer, what declined jobs teach the
// ranking, and per-application tailoring before a run is queued.

const (
	titleHitPenalty        = 5
	titleMaxPenalty        = 15
	skillHitPenalty        = 3
	skillMaxPenalty        = 9
	manualSkillPenalty     = 12
	maxRejectionPenalty    = 25
	maxLearnedSkills       = 3
	maxAnswerRequests      = 50
	maxAnswerRequestKeyLen = 500
	maxPatternLabelLen     = 120
	autoTailorLetterTTL    = 30 * time.Second
)

var titleCutSeparators = []string{" - ", " – ", " — ", " | ", "(", "[", ",", " / ", ":"}

// titleNoiseTokens carry level, schedule or contract terms, not the kind of work.
var titleNoiseTokens = map[string]bool{
	"senior": true, "sr": true, "jr": true, "junior": true, "staff": true, "principal": true,
	"lead": true, "mid": true, "level": true, "entry": true, "i": true, "ii": true, "iii": true,
	"iv": true, "v": true, "remote": true, "hybrid": true, "onsite": true, "contract": true,
	"temporary": true, "temp": true, "the": true, "and": true, "of": true,
}

// genericTitleTokens are too broad to learn from on their own: one declined
// "Manager" job must not demote every manager role.
var genericTitleTokens = map[string]bool{
	"engineer": true, "developer": true, "manager": true, "director": true, "analyst": true,
	"consultant": true, "specialist": true, "architect": true, "designer": true, "associate": true,
	"administrator": true, "coordinator": true, "officer": true, "head": true,
}

var titleUpperTokens = map[string]bool{
	"ai": true, "ml": true, "qa": true, "ui": true, "ux": true, "sre": true, "api": true,
	"it": true, "bi": true, "ios": true, "gtm": true, "hr": true, "etl": true, "llm": true,
}

func titleTokens(s string) []string {
	out := make([]string, 0, 6)
	for _, tok := range strings.Fields(nonWordRe.ReplaceAllString(strings.ToLower(s), " ")) {
		if titleNoiseTokens[tok] || strings.Trim(tok, "0123456789") == "" {
			continue
		}
		out = append(out, tok)
	}
	return out
}

// titleFamily reduces a job title to the kind of work it names ("Senior Data
// Engineer II (Remote)" → "data engineer"), with a display label.
func titleFamily(title string) (norm, label string) {
	t := strings.ToLower(title)
	for _, sep := range titleCutSeparators {
		if i := strings.Index(t, sep); i > 0 {
			t = t[:i]
		}
	}
	toks := titleTokens(t)
	if len(toks) > 4 {
		toks = toks[len(toks)-4:]
	}
	if len(toks) == 0 {
		return "", ""
	}
	words := make([]string, len(toks))
	for i, tok := range toks {
		if titleUpperTokens[tok] {
			words[i] = strings.ToUpper(tok)
		} else {
			words[i] = strings.ToUpper(tok[:1]) + tok[1:]
		}
	}
	return clampLen(strings.Join(toks, " "), maxPatternLabelLen), clampLen(strings.Join(words, " "), maxPatternLabelLen)
}

func learnableTitleFamily(norm string) bool {
	toks := strings.Fields(norm)
	return len(toks) > 1 || (len(toks) == 1 && !genericTitleTokens[toks[0]])
}

func normalizeSkill(s string) string {
	return clampLen(strings.Join(strings.Fields(strings.ToLower(s)), " "), maxPatternLabelLen)
}

func tokenSubset(sub, of []string) bool {
	if len(sub) == 0 {
		return false
	}
	set := make(map[string]bool, len(of))
	for _, t := range of {
		set[t] = true
	}
	for _, t := range sub {
		if !set[t] {
			return false
		}
	}
	return true
}

// coveredByPreferredTitles is true when the family is one the candidate is
// targeting: declining one such job is about that job, not the role.
func coveredByPreferredTitles(norm string, preferred []string) bool {
	fam := strings.Fields(norm)
	for _, pref := range preferred {
		prefNorm, _ := titleFamily(pref)
		prefToks := strings.Fields(prefNorm)
		if tokenSubset(fam, prefToks) || tokenSubset(prefToks, fam) {
			return true
		}
	}
	return false
}

// declineTeaches reports whether a decline reason says something about the
// role itself. Salary, location, company and seniority declines do not.
func declineTeaches(reason string) bool {
	switch strings.ToLower(strings.TrimSpace(reason)) {
	case "", "not a fit", "other":
		return true
	}
	return false
}

// rejectionHitsFor is what one declined job teaches.
func rejectionHitsFor(job JobMatchData, missingSkills, preferredTitles []string, reason string) []rejectionHit {
	if !declineTeaches(reason) {
		return nil
	}
	hits := make([]rejectionHit, 0, 1+maxLearnedSkills)
	if norm, label := titleFamily(job.Title); norm != "" && learnableTitleFamily(norm) && !coveredByPreferredTitles(norm, preferredTitles) {
		hits = append(hits, rejectionHit{Kind: "title", Norm: norm, Label: label})
	}
	seen := map[string]bool{}
	for _, skill := range missingSkills {
		norm := normalizeSkill(skill)
		if norm == "" || seen[norm] {
			continue
		}
		seen[norm] = true
		hits = append(hits, rejectionHit{Kind: "skill", Norm: norm, Label: clampLen(strings.TrimSpace(skill), maxPatternLabelLen)})
		if len(seen) >= maxLearnedSkills {
			break
		}
	}
	return hits
}

type rejectionRule struct {
	kind   string
	norm   string
	label  string
	tokens []string
	hits   int
	manual bool
}

// rejectionProfile scores jobs against the candidate's rejection patterns.
type rejectionProfile struct{ rules []rejectionRule }

func newRejectionProfile(patterns []RejectionPattern) rejectionProfile {
	rp := rejectionProfile{}
	for _, p := range patterns {
		if p.Muted || (p.Source != "manual" && p.Rejected <= 0) {
			continue
		}
		rule := rejectionRule{kind: p.Kind, norm: p.Key, label: p.Label, hits: p.Rejected, manual: p.Source == "manual"}
		if p.Kind == "title" {
			rule.tokens = strings.Fields(p.Key)
		}
		rp.rules = append(rp.rules, rule)
	}
	return rp
}

func (rp rejectionProfile) empty() bool { return len(rp.rules) == 0 }

// apply lowers m.Score for every pattern the job matches and records why. It
// returns true when a manual title pattern rules the job out entirely.
func (rp rejectionProfile) apply(title string, m *MatchResult) bool {
	if rp.empty() || m == nil {
		return false
	}
	jobTitle := titleTokens(title)
	missing := make(map[string]bool, len(m.MissingSkills))
	for _, s := range m.MissingSkills {
		missing[normalizeSkill(s)] = true
	}
	penalty := 0
	var matches []string
	for _, rule := range rp.rules {
		switch rule.kind {
		case "title":
			if !tokenSubset(rule.tokens, jobTitle) {
				continue
			}
			if rule.manual {
				return true
			}
			penalty += min(titleHitPenalty*rule.hits, titleMaxPenalty)
		case "skill":
			if !missing[rule.norm] {
				continue
			}
			if rule.manual {
				penalty += manualSkillPenalty
			} else {
				penalty += min(skillHitPenalty*rule.hits, skillMaxPenalty)
			}
		default:
			continue
		}
		matches = append(matches, rule.label)
	}
	if penalty == 0 {
		return false
	}
	penalty = min(penalty, maxRejectionPenalty)
	m.Score = max(m.Score-penalty, 0)
	m.RejectionPenalty = penalty
	m.RejectionMatches = matches
	return false
}

func (h *Handler) learningStore() (aiApplyLearningStore, bool) {
	ls, ok := h.repo.(aiApplyLearningStore)
	return ls, ok
}

// loadRejectionProfile reads the candidate's patterns; a failure ranks
// without them rather than failing the deck.
func (h *Handler) loadRejectionProfile(ctx context.Context, profileID string) rejectionProfile {
	ls, ok := h.learningStore()
	if !ok {
		return rejectionProfile{}
	}
	patterns, err := ls.ListRejectionPatterns(ctx, profileID)
	if err != nil {
		slog.Warn("jobs: rejection patterns unavailable", "profile", profileID, "error", err)
		return rejectionProfile{}
	}
	return newRejectionProfile(patterns)
}

// learnFromDecline records what a declined job teaches. A later reason that
// is not about the role (salary, location, company) clears it again.
func (h *Handler) learnFromDecline(ctx context.Context, p *profile.Profile, job JobMatchData, reason, resumeID string) {
	ls, ok := h.learningStore()
	if !ok {
		return
	}
	var missing, preferred []string
	if declineTeaches(reason) {
		if prefs, err := h.repo.GetApplyPreferences(ctx, p.ID); err == nil {
			preferred = h.allTargetTitles(ctx, p.ID, prefs)
		}
		if mapping := h.resumeMappingFor(ctx, p.ID, resumeID); len(mapping) > 0 {
			missing = evaluateJobMatch(mapping, job).MissingSkills
		}
	}
	if err := ls.ReplaceRejectionHits(ctx, p.ID, job.ID, rejectionHitsFor(job, missing, preferred, reason)); err != nil {
		slog.Warn("jobs: decline learning failed", "profile", p.ID, "job", job.ID, "error", err)
	}
}

// forgetDecline drops what a job taught once its decline is undone or replaced.
func (h *Handler) forgetDecline(ctx context.Context, profileID, jobID string) {
	ls, ok := h.learningStore()
	if !ok {
		return
	}
	if err := ls.ReplaceRejectionHits(ctx, profileID, jobID, nil); err != nil {
		slog.Warn("jobs: clearing decline learning failed", "profile", profileID, "job", jobID, "error", err)
	}
}

// resumeMappingFor returns the named résumé's mapping, else the latest one.
func (h *Handler) resumeMappingFor(ctx context.Context, profileID, resumeID string) json.RawMessage {
	if h.resumes == nil {
		return nil
	}
	if strings.TrimSpace(resumeID) == "" {
		latest, found, err := h.resumes.LatestResumeIDForOwner(ctx, profileID)
		if err != nil || !found {
			return nil
		}
		resumeID = latest
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, profileID)
	if err != nil || !found {
		return nil
	}
	return mapping
}

// recordRunnerAnswers keeps what a run proposed and queues the questions it
// could not answer for the answer library. Errors are logged; it reports
// whether the run's answers were saved, which review before submit needs. A
// draft with no row of its own is changed in answers: the same question asked
// twice gets the recorded text, and one that cannot be told apart is blanked,
// since the review at Submit would never show it.
func (h *Handler) recordRunnerAnswers(ctx context.Context, profileID string, run *AIApplyRun, questions []aiQuestion, answers []aiAnswer) bool {
	ls, ok := h.learningStore()
	if !ok || run == nil {
		return false
	}
	rows := make([]RunAnswer, 0, len(answers))
	unanswered := make([]aiQuestion, 0)
	seen := map[string]int{}
	for i, a := range answers {
		if i >= len(questions) {
			break
		}
		q := questions[i]
		key := clampLen(normalizeQuestion(q.Label), 500)
		if a.Source == aiAnswerSourceApproved {
			continue
		}
		first, repeated := seen[key]
		if key == "" || repeated {
			if a.Source == "ai" || a.Source == "template" {
				answers[i] = aiAnswer{Key: a.Key, Source: "none"}
				if repeated && sameQuestionText(questions[first].Label, q.Label) {
					answers[i] = answers[first]
					answers[i].Key = a.Key
				}
			}
			continue
		}
		seen[key] = i
		source := a.Source
		switch source {
		case "library", "profile", "ai", "template":
		default:
			source = "none"
		}
		rows = append(rows, RunAnswer{
			Key: key, Label: q.Label, FieldType: clampLen(q.Type, 40), Options: q.Options,
			Required: q.Required, Answer: clampLen(a.Answer, answerLimit(q.Label)), Source: source,
		})
		if source == "none" && libraryReusable(q) {
			unanswered = append(unanswered, q)
		}
	}
	saved := true
	if err := ls.RecordRunAnswers(ctx, profileID, run.ID, rows); err != nil {
		saved = false
		slog.Warn("jobs: AI Apply answer record failed", "profile", profileID, "run", run.ID, "error", err)
	}
	if err := ls.RecordAnswerRequests(ctx, profileID, run.ID, run.JobTitle, run.JobCompany, unanswered); err != nil {
		slog.Warn("jobs: AI Apply unanswered-question record failed", "profile", profileID, "run", run.ID, "error", err)
	}
	return saved
}

// sameQuestionText compares two labels by their letters and digits alone,
// uncut and in every script.
func sameQuestionText(a, b string) bool {
	text := func(s string) string {
		return strings.TrimSpace(nonWordAnyScriptRe.ReplaceAllString(strings.ToLower(s), " "))
	}
	return text(a) == text(b)
}

// guessAnswerCategory files a question into the answer library's categories.
func guessAnswerCategory(label string) string {
	l := strings.ToLower(label)
	switch {
	case eeoRe.MatchString(label):
		return "eeo"
	case sponsorshipQuestionRe.MatchString(normalizeQuestion(label)) || workAuthorizationQuestionRe.MatchString(normalizeQuestion(label)) ||
		strings.Contains(l, "sponsor") || strings.Contains(l, "authoriz") || strings.Contains(l, "visa"):
		return "work_auth"
	case strings.Contains(l, "salary") || strings.Contains(l, "compensation") || strings.Contains(l, "bonus") || strings.Contains(l, "equity"):
		return "compensation"
	case strings.Contains(l, "relocat"):
		return "relocation"
	}
	return "general"
}

// saveLibraryAnswer writes answer for question into the library, updating the
// entry with the same normalized question when one exists.
func (h *Handler) saveLibraryAnswer(ctx context.Context, profileID, question, answer string, library []Answer) error {
	key := normalizeQuestion(question)
	for _, existing := range library {
		if normalizeQuestion(existing.Question) == key {
			if existing.Answer == answer {
				return nil
			}
			_, err := h.repo.UpdateAnswer(ctx, existing.ID, profileID, nil, nil, &answer, nil)
			return err
		}
	}
	_, err := h.repo.CreateAnswer(ctx, profileID, guessAnswerCategory(question), clampLen(question, maxLongFieldLen), answer, false)
	return err
}

// libraryWorthy is whether a confirmed run answer should be reused on later
// forms: not job-specific, not a signature or consent, and short enough.
func libraryWorthy(a RunAnswer) bool {
	return a.Answer != "" && (a.Source == "ai" || a.Source == "template") &&
		libraryReusable(aiQuestion{Label: a.Label, Options: a.Options}) && !hasUnresolvedTemplateFields(a.Answer)
}

// --- per-application tailoring ---

// createTailoredVariant re-ranks the résumé's own content toward the job and
// saves it as a variant. It invents nothing the résumé did not already claim.
func (h *Handler) createTailoredVariant(ctx context.Context, profileID, resumeID string, mapping json.RawMessage, job JobMatchData, labelPrefix string) (variantID string, tailored json.RawMessage, before, after MatchResult, err error) {
	before = evaluateJobMatch(mapping, job)
	focus := buildTailorFocus(job.Title, before.MatchedSkills, before.MissingSkills)
	tailored, err = resumefocus.ReorderMappingForFocus(mapping, focus)
	if err != nil {
		return "", nil, before, after, err
	}
	if len(tailored) == 0 {
		return "", nil, before, after, errors.New("reorder produced an empty mapping")
	}
	after = evaluateJobMatch(tailored, job)
	vs, ok := h.resumes.(resumeVariantStore)
	if !ok {
		return "", tailored, before, after, nil
	}
	label := labelPrefix
	if job.Title != "" {
		label = labelPrefix + " · " + clampLen(job.Title, 60)
	}
	// A reorder is rule-based tailoring; resume_variants.mode only admits
	// 'rules' and 'ai', so the stored variant says which family made it.
	variantID, err = vs.CreateResumeVariantForJob(ctx, resumeID, profileID, label, focus, job.Title, tailorVariantMode, tailored,
		job.ID, job.Title, job.CompanyName)
	if err != nil {
		return "", tailored, before, after, err
	}
	return variantID, tailored, before, after, nil
}

const (
	autoTailorMaxConcurrent = 8
	autoTailorMaxPending    = 32
)

var (
	autoTailorLetterSem  = make(chan struct{}, autoTailorMaxConcurrent)
	autoTailorQueueSlots = make(chan struct{}, autoTailorMaxPending)
	autoTailorInFlightMu sync.Mutex
	autoTailorInFlight   = map[string]struct{}{}
)

func claimAutoTailorLetterSlot(appID string) (release func(), ok bool) {
	if appID == "" {
		return nil, false
	}
	autoTailorInFlightMu.Lock()
	if _, busy := autoTailorInFlight[appID]; busy {
		autoTailorInFlightMu.Unlock()
		return nil, false
	}
	select {
	case autoTailorQueueSlots <- struct{}{}:
		autoTailorInFlight[appID] = struct{}{}
	default:
		autoTailorInFlightMu.Unlock()
		return nil, false
	}
	autoTailorInFlightMu.Unlock()

	var once sync.Once
	return func() {
		once.Do(func() {
			autoTailorInFlightMu.Lock()
			delete(autoTailorInFlight, appID)
			autoTailorInFlightMu.Unlock()
			<-autoTailorQueueSlots
		})
	}, true
}

// autoTailorApplication attaches a tailored résumé variant to an application
// that has none, then drafts a cover letter in the background when AI is
// available and the application has no letter. Failures are logged; the
// application still goes out with what it has.
func (h *Handler) autoTailorApplication(ctx context.Context, p *profile.Profile, app *Application) {
	if h.resumes == nil || app == nil {
		return
	}
	resumeID := ""
	if app.ResumeID != nil {
		resumeID = *app.ResumeID
	}
	if resumeID == "" {
		latest, found, err := h.resumes.LatestResumeIDForOwner(ctx, p.ID)
		if err != nil || !found {
			return
		}
		resumeID = latest
	}
	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, p.ID)
	if err != nil || !found || len(mapping) == 0 {
		return
	}
	title, company, department, description := h.resolveJobDescriptor(ctx, app.JobID, app.ID, p.ID)
	if strings.TrimSpace(description) == "" {
		return
	}
	job := JobMatchData{ID: app.JobID, Title: title, Department: department, Description: description, CompanyName: company}
	letterMapping := mapping
	if app.ResumeVariantID == nil || *app.ResumeVariantID == "" {
		variantID, tailored, _, _, err := h.createTailoredVariant(ctx, p.ID, resumeID, mapping, job, "Auto-tailored")
		if err != nil {
			slog.Warn("jobs: AI Apply auto-tailor failed", "profile", p.ID, "application", app.ID, "error", err)
		} else if variantID != "" {
			vid := variantID
			if _, err := h.repo.UpdateApplication(ctx, app.ID, p.ID, ApplicationUpdate{SetResumeVariant: true, ResumeVariantID: &vid}); err != nil {
				slog.Warn("jobs: AI Apply auto-tailor attach failed", "profile", p.ID, "application", app.ID, "error", err)
			} else {
				app.ResumeVariantID = &vid
				letterMapping = tailored
			}
		}
	}
	if app.CoverLetterID != nil && *app.CoverLetterID != "" {
		return
	}
	attacher, ok := h.repo.(coverLetterAttacher)
	if !ok {
		return
	}
	ai, err := h.resolveAllowedAI(ctx, p)
	if err != nil || ai == nil {
		return
	}
	// Drafting takes seconds; a swipe must not wait for it. The runner reads
	// the letter when it reaches the form, so a letter that lands first is used.
	appID, jobID := app.ID, app.JobID
	releaseSlot, claimed := claimAutoTailorLetterSlot(appID)
	if !claimed {
		return
	}
	started := h.spawnBackgroundTask(
		autoTailorLetterTTL,
		releaseSlot,
		"jobs: AI Apply cover letter draft panicked",
		[]any{"profile", p.ID, "application", appID},
		func(draftCtx context.Context) {
			select {
			case autoTailorLetterSem <- struct{}{}:
				defer func() { <-autoTailorLetterSem }()
			case <-draftCtx.Done():
				return
			}
			start := time.Now()
			text, err := jobai.GenerateCoverLetter(draftCtx, ai, letterMapping, title, company, description, "professional")
			h.noteAIUsage(draftCtx, p.ID, ai, start, err)
			if err != nil || strings.TrimSpace(text) == "" || hasUnresolvedTemplateFields(text) {
				if err != nil {
					slog.Warn("jobs: AI Apply cover letter draft failed", "profile", p.ID, "application", appID, "error", err)
				}
				return
			}
			var jobRef *string
			if jobID != "" {
				jobRef = &jobID
			}
			letter, err := h.repo.CreateCoverLetter(draftCtx, p.ID, jobRef, company+" — "+title, title, company, text, "professional", "ai", ai.Provider()+"/"+ai.Model())
			if err != nil {
				slog.Warn("jobs: AI Apply cover letter save failed", "profile", p.ID, "application", appID, "error", err)
				return
			}
			if err := attacher.AttachCoverLetterIfMissing(draftCtx, p.ID, appID, letter.ID); err != nil {
				slog.Warn("jobs: AI Apply cover letter attach failed", "profile", p.ID, "application", appID, "error", err)
			}
		},
	)
	if !started {
		releaseSlot()
	}
}
