package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
)

// buildInferredAnswerSeeds turns extracted résumé facts into ready-to-use,
// factual screening answers (zero placeholders, zero LLM calls).
func buildInferredAnswerSeeds(sig extractedResumeSignals) []inferredAnswerSeed {
	seeds := make([]inferredAnswerSeed, 0, 12)
	add := func(category, question, answer string, isDefault bool) {
		question = strings.TrimSpace(question)
		answer = clampLen(strings.TrimSpace(answer), maxLongFieldLen)
		if question == "" || answer == "" || answerTextProblem(question, answer) != "" {
			return
		}
		seeds = append(seeds, inferredAnswerSeed{
			Category:  category,
			Question:  question,
			Answer:    answer,
			IsDefault: isDefault,
		})
	}

	if sig.FirstName != "" {
		add("general", "First Name", sig.FirstName, true)
	}
	if sig.LastName != "" {
		add("general", "Last Name", sig.LastName, true)
	}
	if sig.Contact.name != "" {
		add("general", "Full Name", sig.Contact.name, true)
	}
	if sig.CurrentTitle != "" {
		add("general", "Current Job Title", sig.CurrentTitle, true)
	}
	if sig.CurrentCompany != "" {
		add("general", "Current Employer", sig.CurrentCompany, true)
	}
	if sig.YearsExperience > 0 {
		unit := "years"
		if sig.YearsExperience == 1 {
			unit = "year"
		}
		add("general", "How many years of professional experience do you have?", fmt.Sprintf("%d %s", sig.YearsExperience, unit), true)
	}
	if sig.HighestDegree != "" {
		eduAnswer := sig.HighestDegree
		if sig.School != "" {
			eduAnswer += " — " + sig.School
		}
		add("general", "What is your highest level of education?", eduAnswer, true)
	}
	if len(sig.TopSkills) > 0 {
		top := sig.TopSkills
		if len(top) > 10 {
			top = top[:10]
		}
		add("general", "Which tools or technologies have you used?", strings.Join(top, ", "), true)
	}
	if sig.Summary != "" {
		add("general", "Tell us about yourself", clampLen(sig.Summary, 1200), false)
	}
	if sig.TopProject != "" {
		add("general", "Tell us about a recent project you are proud of.", clampLen(sig.TopProject, 1200), false)
	}
	if len(sig.Languages) > 0 {
		add("general", "What languages do you speak?", strings.Join(sig.Languages, ", "), false)
	}
	if len(sig.Certifications) > 0 {
		add("general", "What relevant certifications do you hold?", strings.Join(sig.Certifications, ", "), false)
	}
	return seeds
}

func readResumeEnrichmentMetadata(extra json.RawMessage) (ResumeEnrichmentMetadata, bool) {
	if len(extra) == 0 {
		return ResumeEnrichmentMetadata{}, false
	}
	var root map[string]json.RawMessage
	if json.Unmarshal(extra, &root) != nil {
		return ResumeEnrichmentMetadata{}, false
	}
	raw, ok := root[resumeEnrichmentExtraKey]
	if !ok || len(raw) == 0 {
		return ResumeEnrichmentMetadata{}, false
	}
	var meta ResumeEnrichmentMetadata
	if json.Unmarshal(raw, &meta) != nil {
		return ResumeEnrichmentMetadata{}, false
	}
	return meta, true
}

func writeResumeEnrichmentMetadata(extra json.RawMessage, meta ResumeEnrichmentMetadata) json.RawMessage {
	root := map[string]json.RawMessage{}
	if len(extra) > 0 {
		_ = json.Unmarshal(extra, &root)
	}
	if encoded, err := json.Marshal(meta); err == nil {
		root[resumeEnrichmentExtraKey] = encoded
	}
	if out, err := json.Marshal(root); err == nil {
		return out
	}
	return extra
}

// EnrichFromResumeMapping runs a Parse-Once, Fan-Out Everywhere pass from a
// parsed résumé mapping into the user's ApplicantProfile vault, Answer Library,
// and ApplyPreferences. Strictly fill-blank-only: user-edited fields and
// existing answers are never overwritten.
func (h *Handler) EnrichFromResumeMapping(
	ctx context.Context,
	profileID, resumeID string,
	mapping json.RawMessage,
	opts ResumeEnrichmentOptions,
) (ApplicantProfile, ResumeEnrichmentResult, error) {
	var result ResumeEnrichmentResult
	if h == nil || h.repo == nil || strings.TrimSpace(profileID) == "" {
		return ApplicantProfile{}, result, nil
	}
	now := time.Now().UTC()
	sig, ok := ExtractResumeEnrichment(mapping, now)
	if !ok {
		existing, err := h.repo.GetApplicantProfile(ctx, profileID)
		if err != nil {
			return ApplicantProfile{}, result, err
		}
		if existing != nil {
			return *existing, result, nil
		}
		return ApplicantProfile{}, result, nil
	}

	existing, err := h.repo.GetApplicantProfile(ctx, profileID)
	if err != nil {
		return ApplicantProfile{}, result, err
	}
	merged := ApplicantProfile{}
	if existing != nil {
		merged = *existing
	}
	prevMeta, hasPrev := readResumeEnrichmentMetadata(merged.Extra)
	if !opts.Force && hasPrev && prevMeta.MappingHash != "" && prevMeta.MappingHash == sig.MappingHash {
		result.SkippedDuplicate = true
		result.Metadata = prevMeta
		return merged, result, nil
	}

	// 1. Applicant Profile Vault — strictly fill-blank-only.
	fillField := func(name string, dst *string, val string) {
		if strings.TrimSpace(*dst) == "" && strings.TrimSpace(val) != "" {
			*dst = clampLen(strings.TrimSpace(val), maxShortFieldLen)
			result.ProfileFieldsFilled = append(result.ProfileFieldsFilled, name)
		}
	}
	fillField("fullName", &merged.FullName, sig.Contact.name)
	fillField("email", &merged.Email, sig.Contact.email)
	fillField("phone", &merged.Phone, sig.Contact.phone)
	fillField("location", &merged.Location, sig.Contact.location)
	fillField("city", &merged.City, sig.City)
	fillField("region", &merged.Region, sig.Region)
	fillField("country", &merged.Country, sig.Country)
	fillField("linkedinUrl", &merged.LinkedInURL, sig.Contact.linkedin)
	fillField("githubUrl", &merged.GitHubURL, sig.Contact.github)
	fillField("portfolioUrl", &merged.PortfolioURL, sig.Contact.portfolio)
	fillField("employmentStatus", &merged.EmploymentStatus, sig.EmploymentStatus)
	if merged.GPA == nil && sig.GPA != nil {
		g := *sig.GPA
		merged.GPA = &g
		result.ProfileFieldsFilled = append(result.ProfileFieldsFilled, "gpa")
		if merged.GPAScale == nil && sig.GPAScale != nil {
			s := *sig.GPAScale
			merged.GPAScale = &s
		}
	}

	// 2. Answer Library — fill-blank-only by normalized question key.
	inferredAnswerIDs := append([]string{}, prevMeta.InferredAnswerIDs...)
	if opts.IncludeAnswers {
		existingAnswers, listErr := h.repo.ListAnswers(ctx, profileID)
		if listErr != nil {
			slog.Warn("jobs: resume enrichment list answers failed", "profile", profileID, "error", listErr)
		} else {
			seenQuestions := make(map[string]bool, len(existingAnswers))
			validExistingIDs := make(map[string]bool, len(existingAnswers))
			for _, a := range existingAnswers {
				if key := normalizeQuestion(a.Question); key != "" {
					seenQuestions[key] = true
				}
				validExistingIDs[a.ID] = true
			}
			// Prune deleted answer IDs from provenance history.
			keptIDs := make([]string, 0, len(inferredAnswerIDs))
			for _, id := range inferredAnswerIDs {
				if validExistingIDs[id] {
					keptIDs = append(keptIDs, id)
				}
			}
			inferredAnswerIDs = keptIDs

			for _, seed := range buildInferredAnswerSeeds(sig) {
				key := normalizeQuestion(seed.Question)
				if key == "" || seenQuestions[key] {
					continue
				}
				created, cErr := h.repo.CreateAnswer(ctx, profileID, seed.Category, seed.Question, seed.Answer, seed.IsDefault)
				if cErr != nil {
					slog.Warn("jobs: resume enrichment create answer failed", "profile", profileID, "question", seed.Question, "error", cErr)
					continue
				}
				seenQuestions[key] = true
				inferredAnswerIDs = append(inferredAnswerIDs, created.ID)
				result.AnswersCreated++
				result.AnswerQuestions = append(result.AnswerQuestions, created.Question)
			}
			if len(inferredAnswerIDs) > maxInferredAnswerIDs {
				inferredAnswerIDs = inferredAnswerIDs[len(inferredAnswerIDs)-maxInferredAnswerIDs:]
			}
		}
	}

	// 3. Apply Preferences — fill-blank-only (titles, locations, experienceLevels).
	if opts.IncludePreferences {
		prefs, pErr := h.repo.GetApplyPreferences(ctx, profileID)
		if pErr != nil {
			slog.Warn("jobs: resume enrichment read preferences failed", "profile", profileID, "error", pErr)
		} else {
			prefsChanged := false
			if len(prefs.Titles) == 0 && len(sig.TargetTitles) > 0 {
				prefs.Titles = sig.TargetTitles
				result.PreferencesFilled = append(result.PreferencesFilled, "titles")
				prefsChanged = true
			}
			if len(prefs.LocationPrefs) == 0 && sig.Contact.location != "" && !sig.RemoteOnly {
				place := clampLen(sig.Contact.location, 80)
				prefs.Locations = []string{place}
				prefs.LocationPrefs = []LocationPref{{Name: place}}
				result.PreferencesFilled = append(result.PreferencesFilled, "locations")
				prefsChanged = true
			}
			if prefs.RemotePref == "" && sig.RemoteOnly {
				prefs.RemotePref = "remote"
				result.PreferencesFilled = append(result.PreferencesFilled, "remotePref")
				prefsChanged = true
			}
			if len(prefs.ExperienceLevels) == 0 && sig.SeniorityLevel != "" {
				prefs.ExperienceLevels = []string{sig.SeniorityLevel}
				result.PreferencesFilled = append(result.PreferencesFilled, "experienceLevels")
				prefsChanged = true
			}
			if prefsChanged {
				if _, uErr := h.repo.UpsertApplyPreferences(ctx, profileID, prefs); uErr != nil {
					slog.Warn("jobs: resume enrichment save preferences failed", "profile", profileID, "error", uErr)
				}
			}
		}
	}

	// Merge inferred field provenance across passes.
	mergedInferredFields := cleanStringList(append(append([]string{}, prevMeta.InferredFields...), result.ProfileFieldsFilled...), 25)
	meta := ResumeEnrichmentMetadata{
		SourceResumeID:        resumeID,
		MappingHash:           sig.MappingHash,
		EnrichedAt:            now.Format(time.RFC3339),
		FirstName:             sig.FirstName,
		LastName:              sig.LastName,
		Headline:              sig.Headline,
		CurrentTitle:          sig.CurrentTitle,
		CurrentCompany:        sig.CurrentCompany,
		PastEmployers:         sig.PastEmployers,
		YearsOfExperience:     sig.YearsExperience,
		SeniorityLevel:        sig.SeniorityLevel,
		RoleCategory:          sig.RoleCategory,
		Country:               sig.Country,
		RemoteOnly:            sig.RemoteOnly,
		HighestDegree:         sig.HighestDegree,
		School:                sig.School,
		PrimaryTrack:          sig.PrimaryTrack,
		PrimaryCodingLanguage: sig.PrimaryLanguage,
		TopSkills:             sig.TopSkills,
		TargetTitles:          sig.TargetTitles,
		SmartSearchQuery:      sig.SmartSearchQuery,
		InferredFields:        mergedInferredFields,
		InferredAnswerIDs:     cleanStringList(inferredAnswerIDs, maxInferredAnswerIDs),
	}
	merged.Extra = writeResumeEnrichmentMetadata(merged.Extra, meta)
	result.Metadata = meta

	saved, err := h.repo.UpsertApplicantProfile(ctx, profileID, merged)
	if err != nil {
		return ApplicantProfile{}, result, err
	}
	return saved, result, nil
}

type resumeEnrichmentWork struct {
	h        *Handler
	baseCtx  context.Context
	resumeID string
	mapping  json.RawMessage
}

type resumeEnrichmentSlot struct {
	cancel  context.CancelFunc
	pending *resumeEnrichmentWork
}

// resumeEnrichmentRegistry coalesces and serializes detached resume enrichment
// passes per profile so rapid saves cancel stale runs and never race on
// ApplicantProfile read-modify-write.
type resumeEnrichmentRegistry struct {
	mu    sync.Mutex
	slots map[string]*resumeEnrichmentSlot
}

var resumeEnrichmentRuns = &resumeEnrichmentRegistry{slots: map[string]*resumeEnrichmentSlot{}}

func (r *resumeEnrichmentRegistry) enqueue(profileID string, work resumeEnrichmentWork) {
	r.mu.Lock()
	if slot, exists := r.slots[profileID]; exists {
		slot.pending = &work
		cancel := slot.cancel
		r.mu.Unlock()
		if cancel != nil {
			cancel()
		}
		return
	}
	slot := &resumeEnrichmentSlot{}
	r.slots[profileID] = slot
	r.mu.Unlock()

	go func(cur resumeEnrichmentWork) {
		defer func() {
			if rec := recover(); rec != nil {
				slog.Error("jobs: resume enrichment panicked; recovered",
					"profile", profileID, "resume", cur.resumeID, "panic", rec, "stack", string(debug.Stack()))
				r.mu.Lock()
				delete(r.slots, profileID)
				r.mu.Unlock()
			}
		}()
		for {
			r.runOne(profileID, slot, cur)
			r.mu.Lock()
			slot.cancel = nil
			if slot.pending != nil {
				cur = *slot.pending
				slot.pending = nil
				r.mu.Unlock()
				continue
			}
			delete(r.slots, profileID)
			r.mu.Unlock()
			return
		}
	}(work)
}

func (r *resumeEnrichmentRegistry) runOne(profileID string, slot *resumeEnrichmentSlot, cur resumeEnrichmentWork) {
	detached, cancel := context.WithTimeout(context.WithoutCancel(cur.baseCtx), resumeEnrichmentTimeout)
	r.mu.Lock()
	slot.cancel = cancel
	r.mu.Unlock()
	defer cancel()
	defer func() {
		if rec := recover(); rec != nil {
			slog.Error("jobs: resume enrichment panicked; recovered",
				"profile", profileID, "resume", cur.resumeID, "panic", rec, "stack", string(debug.Stack()))
		}
	}()
	_, res, err := cur.h.EnrichFromResumeMapping(detached, profileID, cur.resumeID, cur.mapping, ResumeEnrichmentOptions{
		IncludeAnswers:     true,
		IncludePreferences: true,
		Force:              false,
	})
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			slog.Warn("jobs: background resume enrichment failed", "profile", profileID, "resume", cur.resumeID, "error", err)
		}
		return
	}
	if len(res.ProfileFieldsFilled) > 0 || res.AnswersCreated > 0 || len(res.PreferencesFilled) > 0 {
		slog.Info("jobs: resume fan-out enrichment applied",
			"profile", profileID,
			"resume", cur.resumeID,
			"profile_fields", len(res.ProfileFieldsFilled),
			"answers_created", res.AnswersCreated,
			"preferences_filled", len(res.PreferencesFilled),
		)
	}
}

// EnrichFromResumeMappingDetached runs Parse-Once fan-out enrichment off the
// request path when a résumé mapping is parsed or updated. Per-profile runs are
// coalesced and serialized so newer saves supersede stale runs without racing.
func (h *Handler) EnrichFromResumeMappingDetached(ctx context.Context, profileID, resumeID string, mapping json.RawMessage) {
	if h == nil || h.repo == nil || strings.TrimSpace(profileID) == "" || len(bytes.TrimSpace(mapping)) == 0 {
		return
	}
	mappingCopy := append(json.RawMessage(nil), mapping...)
	resumeEnrichmentRuns.enqueue(profileID, resumeEnrichmentWork{
		h:        h,
		baseCtx:  ctx,
		resumeID: resumeID,
		mapping:  mappingCopy,
	})
}

// handleEnrichAnswersFromResume serves POST /api/jobs/answers/enrich-from-resume.
// Runs a fill-blank-only zero-token enrichment pass from the chosen résumé (or
// the member's latest résumé when resumeId is omitted) into ApplicantProfile,
// Answer Library, and ApplyPreferences.
func (h *Handler) handleEnrichAnswersFromResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	var body struct {
		ResumeID string `json:"resumeId"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if !decodeJSONBody(w, r, &body) {
			return
		}
	}
	if h.resumes == nil {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "resume store not available")
		return
	}
	resumeID := strings.TrimSpace(body.ResumeID)
	if resumeID == "" {
		latestID, found, err := h.resumes.LatestResumeIDForOwner(ctx, p.ID)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
			return
		}
		if !found || latestID == "" {
			httputil.WriteErr(w, http.StatusNotFound, "Upload a résumé first to auto-fill your answers.")
			return
		}
		resumeID = latestID
	} else if _, err := database.ParseUUID(resumeID); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid resumeId")
		return
	}

	mapping, found, err := h.resumes.ResumeMappingForOwner(ctx, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "resume not found")
		return
	}

	savedProfile, enrichment, err := h.EnrichFromResumeMapping(ctx, p.ID, resumeID, mapping, ResumeEnrichmentOptions{
		IncludeAnswers:     true,
		IncludePreferences: true,
		Force:              true,
	})
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "enrichment failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"profile":    savedProfile,
		"enrichment": enrichment,
	})
}

// answerFromEnrichmentMetadata answers common non-sensitive factual screening
// fields directly from Extra["resumeEnrichment"] at zero LLM token cost.
func answerFromEnrichmentMetadata(label string, vault *ApplicantProfile) (string, bool) {
	if vault == nil || len(vault.Extra) == 0 {
		return "", false
	}
	meta, ok := readResumeEnrichmentMetadata(vault.Extra)
	if !ok {
		return "", false
	}
	nonEmpty := func(s string) (string, bool) { return s, strings.TrimSpace(s) != "" }
	switch {
	case profileFieldLabel(label, "current title", "current job title", "job title", "current role", "title", "headline"):
		return nonEmpty(firstNonBlank(meta.CurrentTitle, meta.Headline))
	case profileFieldLabel(label, "current company", "current employer", "employer", "company name", "current organization"):
		return nonEmpty(meta.CurrentCompany)
	case profileFieldLabel(label, "years of experience", "total years of experience", "years of professional experience", "how many years of experience do you have", "how many years of professional experience do you have"):
		if meta.YearsOfExperience > 0 {
			return strconv.Itoa(meta.YearsOfExperience), true
		}
	case profileFieldLabel(label, "highest degree", "highest level of education", "education level", "degree"):
		return nonEmpty(meta.HighestDegree)
	case profileFieldLabel(label, "school", "university", "college", "alma mater", "institution"):
		return nonEmpty(meta.School)
	case profileFieldLabel(label, "skills", "technical skills", "core skills", "tools and technologies"):
		if len(meta.TopSkills) > 0 {
			top := meta.TopSkills
			if len(top) > 10 {
				top = top[:10]
			}
			return strings.Join(top, ", "), true
		}
	}
	return "", false
}

// EnrichmentSummaryDTO exposes the candidate's zero-token Parse-Once career
// signals so Salaries, Launchpad, Saved Searches, Cover Letters, and Learn/Prep
// can pre-configure defaults in a single read without re-calling any LLM.
type EnrichmentSummaryDTO struct {
	Available bool                      `json:"available"`
	Metadata  *ResumeEnrichmentMetadata `json:"metadata,omitempty"`
}

func (h *Handler) handleGetEnrichmentSummary(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	vault, err := h.repo.GetApplicantProfile(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if vault == nil {
		httputil.WriteJSON(w, http.StatusOK, EnrichmentSummaryDTO{Available: false})
		return
	}
	meta, ok := readResumeEnrichmentMetadata(vault.Extra)
	if !ok || meta.MappingHash == "" {
		httputil.WriteJSON(w, http.StatusOK, EnrichmentSummaryDTO{Available: false})
		return
	}
	httputil.WriteJSON(w, http.StatusOK, EnrichmentSummaryDTO{
		Available: true,
		Metadata:  &meta,
	})
}
