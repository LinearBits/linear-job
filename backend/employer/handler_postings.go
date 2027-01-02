package employer

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/telemetry"
)

func (h *Handler) handleListPostings(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	postings, err := h.repo.ListPostings(r.Context(), r.PathValue("orgId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"jobs": postings})
}

func (h *Handler) handleGetPosting(w http.ResponseWriter, r *http.Request) {
	_, _, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("postingId"), "job not found") {
		return
	}
	posting, err := h.repo.GetPosting(r.Context(), r.PathValue("orgId"), r.PathValue("postingId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"job": posting})
}

func (h *Handler) handleCreatePosting(w http.ResponseWriter, r *http.Request) {
	p, _, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	var input PostingInput
	if !decodeJSON(w, r, &input) {
		return
	}
	if input.IdempotencyKey == "" {
		input.IdempotencyKey = strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	}
	posting, created, err := h.repo.CreatePosting(r.Context(), r.PathValue("orgId"), p.ID, input)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	status := http.StatusCreated
	if !created {
		status = http.StatusOK
	}
	httputil.WriteJSON(w, status, map[string]any{"job": posting, "created": created})
}

type postingPatch struct {
	ExpectedVersion    *int             `json:"expectedVersion"`
	Title              *string          `json:"title"`
	Department         *string          `json:"department"`
	Location           *string          `json:"location"`
	WorkMode           *string          `json:"workMode"`
	EmploymentType     *string          `json:"employmentType"`
	Seniority          *string          `json:"seniority"`
	Industry           *string          `json:"industry"`
	CompanySize        *string          `json:"companySize"`
	SalaryMin          json.RawMessage  `json:"salaryMin"`
	SalaryMax          json.RawMessage  `json:"salaryMax"`
	SalaryCurrency     *string          `json:"salaryCurrency"`
	Sponsorship        *bool            `json:"sponsorship"`
	Skills             *[]string        `json:"skills"`
	Benefits           *[]string        `json:"benefits"`
	Description        *string          `json:"description"`
	ScreeningQuestions *json.RawMessage `json:"screeningQuestions"`
	ApplicationRoute   *string          `json:"applicationRoute"`
	ApplyURL           *string          `json:"applyUrl"`
	ApplyEmail         *string          `json:"applyEmail"`
}

func (h *Handler) handleUpdatePosting(w http.ResponseWriter, r *http.Request) {
	p, access, ok := h.access(w, r, accessMember, false)
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("postingId"), "job not found") {
		return
	}
	var patch postingPatch
	if !decodeJSON(w, r, &patch) {
		return
	}
	if patch.ExpectedVersion == nil || *patch.ExpectedVersion < 1 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "expectedVersion is required")
		return
	}
	current, err := h.repo.GetPosting(r.Context(), r.PathValue("orgId"), r.PathValue("postingId"))
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	input, err := mergePostingPatch(current, patch)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Salary must be a whole number.")
		return
	}
	posting, err := h.repo.UpdatePosting(
		r.Context(), r.PathValue("orgId"), r.PathValue("postingId"), p.ID,
		input, *patch.ExpectedVersion, access.CanPublish(),
	)
	if err != nil {
		writeRepositoryError(w, r, err)
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"job": posting})
}

func (h *Handler) handlePostingAction(w http.ResponseWriter, r *http.Request) {
	action := r.PathValue("action")
	switch action {
	case "publish", "pause", "close", "duplicate":
	default:
		// Not a lifecycle action at all: the route does not exist, rather than a
		// refused transition.
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	mode := accessPublish
	if action == "duplicate" {
		mode = accessMember
	}
	p, _, ok := h.access(w, r, mode, action == "publish")
	if !ok {
		return
	}
	if !requireUUID(w, r, r.PathValue("postingId"), "job not found") {
		return
	}
	var posting Posting
	var err error
	if action == "duplicate" {
		posting, err = h.repo.DuplicatePosting(r.Context(), r.PathValue("orgId"), r.PathValue("postingId"), p.ID)
	} else {
		posting, err = h.repo.TransitionPosting(r.Context(), r.PathValue("orgId"), r.PathValue("postingId"), p.ID, action)
	}
	if err != nil {
		telemetry.Failure(
			r.Context(), "employer.posting.transition", err,
			"organizationId", r.PathValue("orgId"),
			"postingId", r.PathValue("postingId"),
			"action", action,
		)
		writeRepositoryError(w, r, err)
		return
	}
	status := http.StatusOK
	if action == "duplicate" {
		status = http.StatusCreated
	}
	telemetry.Event(
		r.Context(), "employer.posting.transition",
		"outcome", "success",
		"organizationId", r.PathValue("orgId"),
		"postingId", posting.ID,
		"action", action,
		"status", posting.Status,
	)
	httputil.WriteJSON(w, status, map[string]any{"job": posting})
}

func mergePostingPatch(current Posting, patch postingPatch) (PostingInput, error) {
	input := postingToInput(current)
	assignString := func(source *string, target *string) {
		if source != nil {
			*target = *source
		}
	}
	assignString(patch.Title, &input.Title)
	assignString(patch.Department, &input.Department)
	assignString(patch.Location, &input.Location)
	assignString(patch.WorkMode, &input.WorkMode)
	assignString(patch.EmploymentType, &input.EmploymentType)
	assignString(patch.Seniority, &input.Seniority)
	assignString(patch.Industry, &input.Industry)
	assignString(patch.CompanySize, &input.CompanySize)
	assignString(patch.SalaryCurrency, &input.SalaryCurrency)
	assignString(patch.Description, &input.Description)
	assignString(patch.ApplicationRoute, &input.ApplicationRoute)
	assignString(patch.ApplyURL, &input.ApplyURL)
	assignString(patch.ApplyEmail, &input.ApplyEmail)
	if patch.Sponsorship != nil {
		input.Sponsorship = *patch.Sponsorship
	}
	if patch.Skills != nil {
		input.Skills = *patch.Skills
	}
	if patch.Benefits != nil {
		input.Benefits = *patch.Benefits
	}
	if patch.ScreeningQuestions != nil {
		input.ScreeningQuestions = *patch.ScreeningQuestions
	}
	var err error
	if len(patch.SalaryMin) > 0 {
		input.SalaryMin, err = nullableInt(patch.SalaryMin)
		if err != nil {
			return PostingInput{}, err
		}
	}
	if len(patch.SalaryMax) > 0 {
		input.SalaryMax, err = nullableInt(patch.SalaryMax)
		if err != nil {
			return PostingInput{}, err
		}
	}
	return input, nil
}

func nullableInt(raw json.RawMessage) (*int, error) {
	if string(raw) == "null" {
		return nil, nil
	}
	var value int
	if err := json.Unmarshal(raw, &value); err != nil {
		return nil, err
	}
	return &value, nil
}
