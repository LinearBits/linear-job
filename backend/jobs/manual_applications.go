package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobparse"
)

// ManualApplicationInput creates a standalone tracked role or lead (with or
// without a posting URL or catalog job).
type ManualApplicationInput struct {
	Title          string
	Company        string
	Location       string
	URL            string
	Status         string
	Notes          string
	Description    string
	EmploymentType string
	ContractType   string
	WorkMode       string
	CompMin        *int
	CompMax        *int
	CompCurrency   string
	CompUnit       string
	Priority       string
	LeadSource     string
	Tags           []string
	NextFollowUpAt *time.Time
	NextAction     string
	AppliedAt      *time.Time
}

type manualApplicationStore interface {
	CreateManualApplication(ctx context.Context, profileID string, in ManualApplicationInput) (*Application, error)
}

func (h *Handler) handleCreateManualApplication(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store := h.storesView().manualApplicationStore
	ok = store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	var body struct {
		Title       string     `json:"title"`
		Company     string     `json:"company"`
		Location    string     `json:"location"`
		URL         string     `json:"url"`
		Status      string     `json:"status"`
		Notes       string     `json:"notes"`
		Description string     `json:"description"`
		AppliedAt   *time.Time `json:"appliedAt"`
		// Separate adds the role although the same job is already saved.
		Separate bool `json:"separate"`
		applicationLeadPatchPayload
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.AppliedAt != nil && !plausiblePastDate(*body.AppliedAt) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "appliedAt must be a past date")
		return
	}
	title := clampLen(strings.TrimSpace(pgtext.Text(body.Title)), maxTitleLen)
	company := clampLen(strings.TrimSpace(pgtext.Text(body.Company)), maxTitleLen)
	if title == "" || company == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "title and company are required")
		return
	}
	status := strings.ToLower(strings.TrimSpace(body.Status))
	if status == "" {
		status = "saved"
	}
	if !applicationStatuses[status] || status == "tentative" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid status")
		return
	}
	var lead ApplicationUpdate
	if msg := applyLeadPatchPayload(&lead, body.applicationLeadPatchPayload); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	cleanURL := ""
	if rawURL := strings.TrimSpace(body.URL); rawURL != "" {
		norm, uerr := canonicalizeExtensionURL(rawURL)
		if uerr != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid url")
			return
		}
		cleanURL = norm
	}
	in := ManualApplicationInput{
		Title:          title,
		Company:        company,
		Location:       clampLen(strings.TrimSpace(pgtext.Text(body.Location)), maxShortFieldLen),
		URL:            cleanURL,
		Status:         status,
		Notes:          clampLen(strings.TrimSpace(pgtext.Text(body.Notes)), maxCoverLetterLen),
		Description:    clampLen(strings.TrimSpace(pgtext.Text(body.Description)), aiApplyDescriptionLimit),
		EmploymentType: derefOr(lead.EmploymentType, ""),
		ContractType:   derefOr(lead.ContractType, ""),
		WorkMode:       derefOr(lead.WorkMode, ""),
		CompMin:        lead.CompMin,
		CompMax:        lead.CompMax,
		CompCurrency:   derefOr(lead.CompCurrency, ""),
		CompUnit:       derefOr(lead.CompUnit, ""),
		Priority:       derefOr(lead.Priority, "medium"),
		LeadSource:     derefOr(lead.LeadSource, ""),
		Tags:           lead.Tags,
		NextFollowUpAt: lead.NextFollowUpAt,
		NextAction:     derefOr(lead.NextAction, ""),
		AppliedAt:      body.AppliedAt,
	}
	// A contract subtype implies a contract role.
	if in.EmploymentType == "" && in.ContractType != "" {
		in.EmploymentType = "contract"
	}
	if h.refuseTrackedJob(w, r, p.ID, in, body.Separate) {
		return
	}
	undoDailyJob, err := h.takeDailyJob(ctx, p, "job-add:"+uuid.NewString())
	if writeDailyJobLimit(w, err) {
		return
	}
	app, err := store.CreateManualApplication(ctx, p.ID, in)
	if err != nil || app == nil {
		undoDailyJob()
	}
	if database.IsUniqueViolation(err) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "this posting is already on your tracker")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
		return
	}
	if app == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
		return
	}
	h.attachApplicationFits(ctx, p.ID, []*Application{app})
	h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
	h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", "", app.Status, trackedStageNote(app.Status))
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"application": app, "created": true})
}

// extractExtensionLeadMetadata pulls normalized employmentType, contractType,
// workMode, and compensation range from an extension capture payload/detection.
func extractExtensionLeadMetadata(title, description string, detection json.RawMessage) (empType, contractType, workMode string, compMin, compMax *int, compCurrency, compUnit string) {
	var hintEmp, hintMode string
	if len(detection) > 0 {
		var parsed struct {
			EmploymentType string `json:"employmentType"`
			Insights       struct {
				EmploymentTypes []string `json:"employmentTypes"`
				WorkplaceType   string   `json:"workplaceType"`
				ContractType    string   `json:"contractType"`
				Salary          *struct {
					Min      *float64 `json:"min"`
					Max      *float64 `json:"max"`
					Value    *float64 `json:"value"`
					Currency string   `json:"currency"`
					Unit     string   `json:"unit"`
				} `json:"salary"`
			} `json:"insights"`
		}
		if json.Unmarshal(detection, &parsed) == nil {
			hintEmp = firstNonBlank(parsed.EmploymentType, strings.Join(parsed.Insights.EmploymentTypes, " "))
			hintMode = parsed.Insights.WorkplaceType
			if ct := strings.ToLower(strings.TrimSpace(parsed.Insights.ContractType)); applicationContractTypes[ct] {
				contractType = ct
			}
			if parsed.Insights.Salary != nil {
				s := parsed.Insights.Salary
				if s.Min != nil && *s.Min > 0 && *s.Min <= float64(maxSalaryValue) {
					v := int(*s.Min)
					compMin = &v
				}
				if s.Max != nil && *s.Max > 0 && *s.Max <= float64(maxSalaryValue) {
					v := int(*s.Max)
					compMax = &v
				}
				if compMin == nil && compMax == nil && s.Value != nil && *s.Value > 0 && *s.Value <= float64(maxSalaryValue) {
					v := int(*s.Value)
					compMin = &v
					compMax = &v
				}
				if cur := strings.ToUpper(strings.TrimSpace(s.Currency)); payCurrencies[cur] {
					compCurrency = cur
				}
				switch strings.ToLower(strings.TrimSpace(s.Unit)) {
				case "hour", "hourly", "hr":
					compUnit = "hour"
				case "day", "daily":
					compUnit = "day"
				case "week", "weekly":
					compUnit = "week"
				case "month", "monthly":
					compUnit = "month"
				case "year", "yearly", "annual":
					compUnit = "year"
				}
			}
		}
	}
	empType = jobparse.DeriveEmploymentType(hintEmp, title, description)
	if contractType == "" {
		contractType = jobparse.DeriveContractType(hintEmp, title, description)
	}
	if empType == "" && contractType != "" {
		empType = "contract"
	}
	switch strings.ToLower(strings.TrimSpace(hintMode)) {
	case "remote":
		workMode = "remote"
	case "hybrid":
		workMode = "hybrid"
	case "on-site", "onsite", "on_site", "in-person":
		workMode = "on_site"
	default:
		workMode = jobparse.DeriveWorkMode("", false, "", title, description)
	}
	return empType, contractType, workMode, compMin, compMax, compCurrency, compUnit
}

func derefOr(v *string, fallback string) string {
	if v == nil || *v == "" {
		return fallback
	}
	return *v
}
