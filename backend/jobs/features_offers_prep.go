package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// JobOfferDTO represents an offer and its computed annualized compensation.
type JobOfferDTO struct {
	ID              string     `json:"id"`
	ApplicationID   string     `json:"applicationId,omitempty"`
	CompanyName     string     `json:"companyName"`
	RoleTitle       string     `json:"roleTitle"`
	Currency        string     `json:"currency"`
	BaseSalary      int        `json:"baseSalary"`
	AnnualBonusPct  float64    `json:"annualBonusPct"`
	SignOnBonus     int        `json:"signOnBonus"`
	EquityTotal     int        `json:"equityTotal"`
	EquityVestYears int        `json:"equityVestYears"`
	BenefitsAnnual  int        `json:"benefitsAnnual"`
	PTODays         int        `json:"ptoDays"`
	Remote          bool       `json:"remote"`
	Location        string     `json:"location"`
	Status          string     `json:"status"`
	Notes           string     `json:"notes"`
	ExpiresAt       *time.Time `json:"expiresAt,omitempty"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
	// Derived Total Compensation metrics:
	AnnualBonusAmount  int `json:"annualBonusAmount"`
	AnnualEquity       int `json:"annualEquity"`
	Year1TotalComp     int `json:"year1TotalComp"`
	RecurringTotalComp int `json:"recurringTotalComp"`
	EffectiveHourly    int `json:"effectiveHourly"`
}

// JobOfferInput contains fields for creating or patching an offer.
type JobOfferInput struct {
	ApplicationID   string
	CompanyName     *string
	RoleTitle       *string
	Currency        *string
	BaseSalary      *int
	AnnualBonusPct  *float64
	SignOnBonus     *int
	EquityTotal     *int
	EquityVestYears *int
	BenefitsAnnual  *int
	PTODays         *int
	Remote          *bool
	Location        *string
	Status          *string
	Notes           *string
	SetExpiresAt    bool // a patch leaves ExpiresAt as it is unless set
	ExpiresAt       *time.Time
}

// InterviewPrepNoteDTO represents one interview round note/question bank/debrief.
type InterviewPrepNoteDTO struct {
	ID                    string              `json:"id"`
	ApplicationID         string              `json:"applicationId"`
	Company               string              `json:"jobCompany,omitempty"`
	RoleTitle             string              `json:"jobTitle,omitempty"`
	RoundName             string              `json:"roundName"`
	RoundType             string              `json:"roundType"`
	ScheduledAt           *time.Time          `json:"scheduledAt,omitempty"`
	Interviewers          string              `json:"interviewers"`
	QuestionsAsked        string              `json:"questionsAsked"`
	Notes                 string              `json:"notes"`
	Rating                *int                `json:"rating,omitempty"`
	Outcome               string              `json:"outcome"`
	PrepChecklist         []PrepChecklistItem `json:"prepChecklist,omitempty"`
	ThankYouSentAt        *time.Time          `json:"thankYouSentAt,omitempty"`
	RecommendedProblemIDs []string            `json:"recommendedProblemIds,omitempty"`
	CreatedAt             time.Time           `json:"createdAt"`
	UpdatedAt             time.Time           `json:"updatedAt"`
}

// SkillGapReportDTO summarizes resume readiness against a specific job posting.
type SkillGapReportDTO struct {
	JobID            string   `json:"jobId"`
	ResumeID         string   `json:"resumeId"`
	ReadinessPct     int      `json:"readinessPct"`
	Verdict          string   `json:"verdict"`
	Confidence       string   `json:"confidence"`
	MatchedSkills    []string `json:"matchedSkills"`
	MissingSkills    []string `json:"missingSkills"`
	ResumeOnlySkills []string `json:"resumeOnlySkills"`
	Recommendations  []string `json:"recommendations"`
}

type featureOffersPrepStore interface {
	ListJobOffers(ctx context.Context, profileID string) ([]JobOfferDTO, error)
	CreateJobOffer(ctx context.Context, profileID string, in JobOfferInput) (JobOfferDTO, error)
	UpdateJobOffer(ctx context.Context, id, profileID string, in JobOfferInput) (*JobOfferDTO, error)
	DeleteJobOffer(ctx context.Context, id, profileID string) (bool, error)
	ListInterviewPrepNotes(ctx context.Context, profileID, applicationID string) ([]InterviewPrepNoteDTO, error)
	CreateInterviewPrepNote(ctx context.Context, profileID, applicationID, roundName, roundType, interviewers, questionsAsked, notes, outcome string, scheduledAt *time.Time, rating *int) (InterviewPrepNoteDTO, error)
	UpdateInterviewPrepNote(ctx context.Context, id, profileID string, roundName, roundType, interviewers, questionsAsked, notes, outcome *string, setScheduledAt bool, scheduledAt *time.Time, rating *int) (*InterviewPrepNoteDTO, error)
	DeleteInterviewPrepNote(ctx context.Context, id, profileID string) (bool, error)
}

func (h *Handler) offersPrepStore() (featureOffersPrepStore, bool) {
	if s := h.storesView().featureOffersPrepStore; s != nil {
		return s, true
	}
	return nil, false
}

// computeTotalComp enriches an offer row with Year-1 and recurring annualized comp.
func computeTotalComp(o JobOfferDTO) JobOfferDTO {
	if o.EquityVestYears <= 0 {
		o.EquityVestYears = 4
	}
	if strings.TrimSpace(o.Currency) == "" {
		o.Currency = "USD"
	}
	o.AnnualBonusAmount = int(math.Round(float64(o.BaseSalary) * (o.AnnualBonusPct / 100.0)))
	o.AnnualEquity = int(math.Round(float64(o.EquityTotal) / float64(o.EquityVestYears)))
	o.RecurringTotalComp = o.BaseSalary + o.AnnualBonusAmount + o.AnnualEquity + o.BenefitsAnnual
	o.Year1TotalComp = o.RecurringTotalComp + o.SignOnBonus
	workHours := (260 - min(max(o.PTODays, 0), 60)) * 8
	if workHours <= 0 {
		workHours = 2080
	}
	if o.RecurringTotalComp > 0 {
		o.EffectiveHourly = int(math.Round(float64(o.RecurringTotalComp) / float64(workHours)))
	}
	return o
}

// --- #12 Offers CRUD & Total Comp ---

func (h *Handler) handleListOffers(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	offers, err := store.ListJobOffers(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	for i := range offers {
		offers[i] = computeTotalComp(offers[i])
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"offers": offers})
}

var offerStatuses = map[string]bool{
	"pending": true, "negotiating": true, "accepted": true, "declined": true, "expired": true,
}

// maxOfferAmount keeps the money columns (Postgres integer) from wrapping on the
// int32 conversion; no real sign-on, equity grant or benefits figure is near it.
const maxOfferAmount = 1_000_000_000

// validateOfferNumbers mirrors the jobtrace_offers check constraints (migration
// 392) so out-of-range input is a 400 instead of a constraint-violation 500.
// nil means "not sent" and is skipped.
func validateOfferNumbers(bonusPct *float64, signOn, equity, vestYears, benefits, pto *int) string {
	amount := func(v *int) bool { return v == nil || (*v >= 0 && *v <= maxOfferAmount) }
	switch {
	case bonusPct != nil && (*bonusPct < 0 || *bonusPct > 300):
		return "annualBonusPct must be 0-300"
	case !amount(signOn):
		return "invalid signOnBonus"
	case !amount(equity):
		return "invalid equityTotal"
	case !amount(benefits):
		return "invalid benefitsAnnual"
	case vestYears != nil && (*vestYears < 1 || *vestYears > 10):
		return "equityVestYears must be 1-10"
	case pto != nil && (*pto < 0 || *pto > 365):
		return "ptoDays must be 0-365"
	}
	return ""
}

// validateOfferText checks an offer's written fields; nil means "not sent".
func validateOfferText(company, role, location, notes *string) string {
	blank := func(v *string) bool { return v != nil && strings.TrimSpace(*v) == "" }
	long := func(v *string, limit int) bool { return v != nil && tooLong(strings.TrimSpace(*v), limit) }
	switch {
	case blank(company) || blank(role):
		return "Add the company and the role."
	case long(company, maxShortFieldLen) || long(role, maxShortFieldLen) || long(location, maxShortFieldLen):
		return fmt.Sprintf("Keep the company, role and location to %d characters each.", maxShortFieldLen)
	case long(notes, maxPrepTextLen):
		return fmt.Sprintf("Keep the offer notes to %d characters.", maxPrepTextLen)
	}
	return ""
}

func (h *Handler) handleCreateOffer(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	var body struct {
		ApplicationID   string  `json:"applicationId"`
		CompanyName     string  `json:"companyName"`
		RoleTitle       string  `json:"roleTitle"`
		Currency        string  `json:"currency"`
		BaseSalary      int     `json:"baseSalary"`
		AnnualBonusPct  float64 `json:"annualBonusPct"`
		SignOnBonus     int     `json:"signOnBonus"`
		EquityTotal     int     `json:"equityTotal"`
		EquityVestYears *int    `json:"equityVestYears"`
		BenefitsAnnual  int     `json:"benefitsAnnual"`
		PTODays         *int    `json:"ptoDays"`
		Remote          bool    `json:"remote"`
		Location        string  `json:"location"`
		Status          string  `json:"status"`
		Notes           string  `json:"notes"`
		ExpiresAt       string  `json:"expiresAt"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	company := strings.TrimSpace(body.CompanyName)
	role := strings.TrimSpace(body.RoleTitle)
	if msg := validateOfferText(&company, &role, &body.Location, &body.Notes); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	if body.BaseSalary < 0 || body.BaseSalary > 10_000_000 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid baseSalary")
		return
	}
	if msg := validateOfferNumbers(&body.AnnualBonusPct, &body.SignOnBonus, &body.EquityTotal,
		body.EquityVestYears, &body.BenefitsAnnual, body.PTODays); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	vestYears := 4
	if body.EquityVestYears != nil {
		vestYears = *body.EquityVestYears
	}
	pto := 15
	if body.PTODays != nil {
		pto = *body.PTODays
	}
	cur := strings.ToUpper(strings.TrimSpace(body.Currency))
	if cur == "" {
		cur = "USD"
	}
	if len(cur) > 6 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid currency")
		return
	}
	status := strings.TrimSpace(strings.ToLower(body.Status))
	if status == "" {
		status = "pending"
	}
	if !offerStatuses[status] {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid offer status")
		return
	}
	var expPtr *time.Time
	if strings.TrimSpace(body.ExpiresAt) != "" {
		t, err := parseFlexibleTime(body.ExpiresAt)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid expiresAt timestamp")
			return
		}
		expPtr = &t
	}
	loc := strings.TrimSpace(body.Location)
	notes := strings.TrimSpace(body.Notes)
	in := JobOfferInput{
		ApplicationID:   strings.TrimSpace(body.ApplicationID),
		CompanyName:     &company,
		RoleTitle:       &role,
		Currency:        &cur,
		BaseSalary:      &body.BaseSalary,
		AnnualBonusPct:  &body.AnnualBonusPct,
		SignOnBonus:     &body.SignOnBonus,
		EquityTotal:     &body.EquityTotal,
		EquityVestYears: &vestYears,
		BenefitsAnnual:  &body.BenefitsAnnual,
		PTODays:         &pto,
		Remote:          &body.Remote,
		Location:        &loc,
		Status:          &status,
		Notes:           &notes,
		ExpiresAt:       expPtr,
	}
	if in.ApplicationID != "" {
		if _, err := database.ParseUUID(in.ApplicationID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid applicationId")
			return
		}
		app, err := h.repo.GetApplication(r.Context(), in.ApplicationID, p.ID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if app == nil {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application not found")
			return
		}
	}
	offer, err := store.CreateJobOffer(r.Context(), p.ID, in)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"offer": computeTotalComp(offer)})
}

func (h *Handler) handleUpdateOffer(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	var body struct {
		CompanyName     *string  `json:"companyName"`
		RoleTitle       *string  `json:"roleTitle"`
		Currency        *string  `json:"currency"`
		BaseSalary      *int     `json:"baseSalary"`
		AnnualBonusPct  *float64 `json:"annualBonusPct"`
		SignOnBonus     *int     `json:"signOnBonus"`
		EquityTotal     *int     `json:"equityTotal"`
		EquityVestYears *int     `json:"equityVestYears"`
		BenefitsAnnual  *int     `json:"benefitsAnnual"`
		PTODays         *int     `json:"ptoDays"`
		Remote          *bool    `json:"remote"`
		Location        *string  `json:"location"`
		Status          *string  `json:"status"`
		Notes           *string  `json:"notes"`

		ExpiresAt json.RawMessage `json:"expiresAt"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Status != nil {
		s := strings.TrimSpace(strings.ToLower(*body.Status))
		if !offerStatuses[s] {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid offer status")
			return
		}
		body.Status = &s
	}
	if msg := validateOfferText(body.CompanyName, body.RoleTitle, body.Location, body.Notes); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	if body.Currency != nil {
		cur := strings.ToUpper(strings.TrimSpace(*body.Currency))
		if cur == "" || len(cur) > 6 {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid currency")
			return
		}
		body.Currency = &cur
	}
	if body.BaseSalary != nil && (*body.BaseSalary < 0 || *body.BaseSalary > 10_000_000) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid baseSalary")
		return
	}
	if msg := validateOfferNumbers(body.AnnualBonusPct, body.SignOnBonus, body.EquityTotal,
		body.EquityVestYears, body.BenefitsAnnual, body.PTODays); msg != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", msg)
		return
	}
	setExpires, expiresAt, err := parseClearableTime(body.ExpiresAt)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid expiresAt timestamp")
		return
	}
	updated, err := store.UpdateJobOffer(r.Context(), id, p.ID, JobOfferInput{
		CompanyName:     body.CompanyName,
		RoleTitle:       body.RoleTitle,
		Currency:        body.Currency,
		BaseSalary:      body.BaseSalary,
		AnnualBonusPct:  body.AnnualBonusPct,
		SignOnBonus:     body.SignOnBonus,
		EquityTotal:     body.EquityTotal,
		EquityVestYears: body.EquityVestYears,
		BenefitsAnnual:  body.BenefitsAnnual,
		PTODays:         body.PTODays,
		Remote:          body.Remote,
		Location:        body.Location,
		Status:          body.Status,
		Notes:           body.Notes,
		SetExpiresAt:    setExpires,
		ExpiresAt:       expiresAt,
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "offer not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"offer": computeTotalComp(*updated)})
}

func (h *Handler) handleDeleteOffer(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	id := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(id); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	deleted, err := store.DeleteJobOffer(r.Context(), id, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "offer not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

// --- Helpers ---

func parseFlexibleTime(raw string) (time.Time, error) {
	s := strings.TrimSpace(raw)
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC(), nil
	}
	if d, err := time.Parse("2006-01-02", s); err == nil {
		return d.UTC(), nil
	}
	return time.Time{}, fmt.Errorf("invalid timestamp")
}

// parseClearableTime is parseFlexibleTime for a patch field: left out keeps the
// stored time (set is false), null or "" clears it.
func parseClearableTime(raw json.RawMessage) (set bool, at *time.Time, err error) {
	if raw == nil {
		return false, nil, nil
	}
	var s string
	if err := json.Unmarshal(raw, &s); err != nil {
		return false, nil, err
	}
	if strings.TrimSpace(s) == "" {
		return true, nil, nil
	}
	t, err := parseFlexibleTime(s)
	if err != nil {
		return false, nil, err
	}
	return true, &t, nil
}

func floatToNumeric(f float64) pgtype.Numeric {
	var n pgtype.Numeric
	_ = n.Scan(strconv.FormatFloat(f, 'f', 2, 64))
	return n
}

func optText(p *string) pgtype.Text {
	if p == nil {
		return pgtype.Text{}
	}
	return pgtype.Text{String: strings.TrimSpace(*p), Valid: true}
}

func optInt4Ptr(p *int) pgtype.Int4 {
	if p == nil {
		return pgtype.Int4{}
	}
	return pgtype.Int4{Int32: database.Int32Clamp(*p), Valid: true}
}

func optInt2Ptr(p *int) pgtype.Int2 {
	if p == nil {
		return pgtype.Int2{}
	}
	return pgtype.Int2{Int16: database.Int16Clamp(*p), Valid: true}
}

func optBoolPtr(p *bool) pgtype.Bool {
	if p == nil {
		return pgtype.Bool{}
	}
	return pgtype.Bool{Bool: *p, Valid: true}
}
