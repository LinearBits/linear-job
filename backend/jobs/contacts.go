package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

var contactRelationships = map[string]bool{
	"unknown": true, "recruiter": true, "hiring_manager": true, "referral": true,
	"colleague": true, "alum": true, "friend": true, "staffing_agency": true, "founder": true,
}

var touchChannels = map[string]bool{
	"email": true, "linkedin": true, "call": true, "meeting": true, "other": true,
}

// validateContactLinkedInURL enforces that a non-empty contact LinkedIn URL
// uses an http or https scheme with a non-empty host (blocking javascript:,
// data:, vbscript:, and protocol-relative URLs). Empty strings are allowed.
func validateContactLinkedInURL(raw string) (string, bool) {
	v := clampLen(strings.TrimSpace(raw), maxShortFieldLen)
	if v == "" {
		return "", true
	}
	if strings.ContainsAny(v, " \t\r\n") {
		return "", false
	}
	u, err := url.Parse(v)
	if err != nil {
		return "", false
	}
	scheme := strings.ToLower(u.Scheme)
	if (scheme != "http" && scheme != "https") || strings.TrimSpace(u.Hostname()) == "" {
		return "", false
	}
	return v, true
}

func (h *Handler) contactStore() (contactStore, bool) {
	s := h.storesView().contactStore
	ok := s != nil
	return s, ok
}

func normalizeRelationship(v string) string {
	v = strings.TrimSpace(strings.ToLower(v))
	if contactRelationships[v] {
		return v
	}
	return "unknown"
}

// contactListFilters reads the optional company and application filters. A
// malformed one is refused: the store drops it, which would list every contact.
func contactListFilters(w http.ResponseWriter, r *http.Request) (companyID, applicationID string, ok bool) {
	q := r.URL.Query()
	companyID, applicationID = strings.TrimSpace(q.Get("companyId")), strings.TrimSpace(q.Get("applicationId"))
	for _, f := range [...]struct{ name, value string }{{"companyId", companyID}, {"applicationId", applicationID}} {
		if f.value == "" {
			continue
		}
		if _, err := database.ParseUUID(f.value); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid "+f.name)
			return "", "", false
		}
	}
	return companyID, applicationID, true
}

func (h *Handler) handleListContacts(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	companyID, applicationID, ok := contactListFilters(w, r)
	if !ok {
		return
	}
	limit, offset, err := parseContactPage(r)
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	var (
		list  []Contact
		total int
	)
	if pager, paged := store.(contactPageStore); paged {
		list, err = pager.ListContactsPage(r.Context(), p.ID, companyID, applicationID, limit, offset)
		if err == nil {
			total, err = pager.CountContacts(r.Context(), p.ID, companyID, applicationID)
		}
	} else if list, err = store.ListContacts(r.Context(), p.ID, companyID, applicationID); err == nil {
		total = len(list)
		list = pageSlice(list, limit, offset)
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if list == nil {
		list = []Contact{}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"contacts": list, "total": total, "limit": limit, "offset": offset,
	})
}

const (
	defaultContactPageLimit = 50
	maxContactPageLimit     = 200
	maxContactPageOffset    = 1_000_000
)

// contactPageStore reads contacts a page at a time, so no list stops at a
// fixed cap without saying so.
type contactPageStore interface {
	ListContactsPage(ctx context.Context, profileID, companyID, applicationID string, limit, offset int) ([]Contact, error)
	CountContacts(ctx context.Context, profileID, companyID, applicationID string) (int, error)
}

// parseContactPage reads limit (default 50, at most 200) and offset.
func parseContactPage(r *http.Request) (limit, offset int, err error) {
	q := r.URL.Query()
	limit = defaultContactPageLimit
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		n, convErr := strconv.Atoi(raw)
		if convErr != nil || n < 1 {
			return 0, 0, errors.New("invalid limit")
		}
		limit = min(n, maxContactPageLimit)
	}
	if raw := strings.TrimSpace(q.Get("offset")); raw != "" {
		n, convErr := strconv.Atoi(raw)
		if convErr != nil || n < 0 || n > maxContactPageOffset {
			return 0, 0, errors.New("invalid offset")
		}
		offset = n
	}
	return limit, offset, nil
}

func pageSlice[T any](items []T, limit, offset int) []T {
	if offset >= len(items) {
		return []T{}
	}
	return items[offset:min(len(items), offset+limit)]
}

type contactBody struct {
	CompanyID      string          `json:"companyId"`
	CompanyName    string          `json:"companyName"`
	FullName       string          `json:"fullName"`
	Role           string          `json:"role"`
	Email          string          `json:"email"`
	LinkedInURL    string          `json:"linkedinUrl"`
	Relationship   string          `json:"relationship"`
	Notes          string          `json:"notes"`
	LeadStatus     string          `json:"leadStatus"`
	NextFollowUpAt json.RawMessage `json:"nextFollowUpAt"`
	Tags           []string        `json:"tags"`
}

// contactPatchBody uses pointers so PATCH can distinguish an omitted field
// (nil, leave unchanged) from an explicit "" (clear it).
type contactPatchBody struct {
	CompanyID      *string         `json:"companyId"`
	CompanyName    *string         `json:"companyName"`
	FullName       *string         `json:"fullName"`
	Role           *string         `json:"role"`
	Email          *string         `json:"email"`
	LinkedInURL    *string         `json:"linkedinUrl"`
	Relationship   *string         `json:"relationship"`
	Notes          *string         `json:"notes"`
	LeadStatus     *string         `json:"leadStatus"`
	NextFollowUpAt json.RawMessage `json:"nextFollowUpAt"`
	Tags           *[]string       `json:"tags"`
}

func (h *Handler) handleCreateContact(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	var body contactBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.FullName = clampLen(strings.TrimSpace(body.FullName), maxTitleLen)
	if body.FullName == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "fullName is required")
		return
	}
	email := clampLen(strings.TrimSpace(body.Email), maxShortFieldLen)
	linkedin, ok := validateContactLinkedInURL(body.LinkedInURL)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid linkedinUrl: must be an http or https URL")
		return
	}

	// Dedupe on (profile, lower(email)) and LinkedIn URL.
	if email != "" || linkedin != "" {
		dup, err := store.FindContactDuplicate(r.Context(), p.ID, email, linkedin)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
			return
		}
		if dup != nil {
			httputil.WriteJSON(w, http.StatusOK, map[string]any{"contact": dup, "deduped": true})
			return
		}
	}

	if !validContactFields(w, r, body.CompanyID, body.Notes) {
		return
	}

	setFollowUp, followUpAt, ferr := parseNullableTimestamp(body.NextFollowUpAt)
	if ferr != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid nextFollowUpAt")
		return
	}
	if strings.TrimSpace(body.LeadStatus) != "" && !validLeadStatus(body.LeadStatus) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid leadStatus")
		return
	}
	contact, err := store.CreateContact(r.Context(), ContactInput{
		ProfileID:         p.ID,
		CompanyID:         strings.TrimSpace(body.CompanyID),
		CompanyName:       clampLen(strings.TrimSpace(body.CompanyName), maxTitleLen),
		FullName:          body.FullName,
		Role:              clampLen(strings.TrimSpace(body.Role), maxTitleLen),
		Email:             email,
		LinkedInURL:       linkedin,
		Relationship:      normalizeRelationship(body.Relationship),
		Source:            "manual",
		Notes:             strings.TrimSpace(body.Notes),
		LeadStatus:        normalizeLeadStatus(body.LeadStatus),
		SetNextFollowUpAt: setFollowUp,
		NextFollowUpAt:    followUpAt,
		SetTags:           len(body.Tags) > 0,
		Tags:              normalizeLeadTags(body.Tags),
	})
	if database.IsForeignKeyViolation(err) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown companyId")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"contact": contact})
}

// validContactFields refuses a company id that is not one, and notes too long
// to keep whole.
func validContactFields(w http.ResponseWriter, r *http.Request, companyID, notes string) bool {
	if companyID = strings.TrimSpace(companyID); companyID != "" {
		if _, err := database.ParseUUID(companyID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid companyId")
			return false
		}
	}
	if tooLong(strings.TrimSpace(notes), maxCoverLetterLen) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Keep the notes to 20,000 characters or fewer.")
		return false
	}
	return true
}

func (h *Handler) handleUpdateContact(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	existing, err := store.GetContact(r.Context(), r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if existing == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "contact not found")
		return
	}
	var body contactPatchBody
	if !decodeJSONBody(w, r, &body) {
		return
	}
	in := ContactInput{
		ID:           existing.ID,
		ProfileID:    p.ID,
		CompanyID:    existing.CompanyID,
		CompanyName:  existing.CompanyName,
		FullName:     existing.FullName,
		Role:         existing.Role,
		Email:        existing.Email,
		LinkedInURL:  existing.LinkedInURL,
		Relationship: existing.Relationship,
		Notes:        existing.Notes,
	}
	if body.CompanyID != nil {
		in.CompanyID = strings.TrimSpace(*body.CompanyID)
	}
	if body.CompanyName != nil {
		in.CompanyName = clampLen(strings.TrimSpace(*body.CompanyName), maxTitleLen)
	}
	if body.FullName != nil {
		name := clampLen(strings.TrimSpace(*body.FullName), maxTitleLen)
		if name == "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "fullName cannot be empty")
			return
		}
		in.FullName = name
	}
	if body.Role != nil {
		in.Role = clampLen(strings.TrimSpace(*body.Role), maxTitleLen)
	}
	if body.Email != nil {
		in.Email = clampLen(strings.TrimSpace(*body.Email), maxShortFieldLen)
	}
	if body.LinkedInURL != nil {
		linkedin, ok := validateContactLinkedInURL(*body.LinkedInURL)
		if !ok {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid linkedinUrl: must be an http or https URL")
			return
		}
		in.LinkedInURL = linkedin
	}
	if body.Relationship != nil {
		in.Relationship = normalizeRelationship(*body.Relationship)
	}
	if body.Notes != nil {
		in.Notes = strings.TrimSpace(*body.Notes)
	}
	if body.LeadStatus != nil {
		if !validLeadStatus(*body.LeadStatus) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid leadStatus")
			return
		}
		in.LeadStatus = normalizeLeadStatus(*body.LeadStatus)
	}
	if body.NextFollowUpAt != nil {
		setFollowUp, followUpAt, ferr := parseNullableTimestamp(body.NextFollowUpAt)
		if ferr != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid nextFollowUpAt")
			return
		}
		in.SetNextFollowUpAt = setFollowUp
		in.NextFollowUpAt = followUpAt
	}
	if body.Tags != nil {
		in.SetTags = true
		in.Tags = normalizeLeadTags(*body.Tags)
	}
	if !validContactFields(w, r, in.CompanyID, in.Notes) {
		return
	}
	updated, err := store.UpdateContact(r.Context(), in)
	if database.IsForeignKeyViolation(err) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unknown companyId")
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "update failed")
		return
	}
	if updated == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "contact not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"contact": updated})
}

func (h *Handler) handleDeleteContact(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	deleted, err := store.DeleteContact(r.Context(), r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "contact not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"deleted": true})
}

func (h *Handler) handleApplicationContacts(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	applicationID := r.PathValue("id")
	var body struct {
		ContactID string `json:"contactId"`
		Action    string `json:"action"` // attach (default) | detach
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	body.ContactID = strings.TrimSpace(body.ContactID)
	if body.ContactID == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "contactId is required")
		return
	}
	if _, err := database.ParseUUID(applicationID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid applicationId")
		return
	}
	if _, err := database.ParseUUID(body.ContactID); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid contactId")
		return
	}
	if body.Action == "detach" {
		removed, err := store.DetachContact(r.Context(), p.ID, applicationID, body.ContactID)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "detach failed")
			return
		}
		if !removed {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "attachment not found")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"detached": true})
		return
	}
	attached, err := store.AttachContact(r.Context(), p.ID, applicationID, body.ContactID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "attach failed")
		return
	}
	if !attached {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "application or contact not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"attached": true})
}

func (h *Handler) handleCreateContactTouch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	contactID := r.PathValue("id")
	var body struct {
		ApplicationID string     `json:"applicationId"`
		Channel       string     `json:"channel"`
		Direction     string     `json:"direction"`
		Summary       string     `json:"summary"`
		FollowUpAt    *time.Time `json:"followUpAt"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	channel := strings.TrimSpace(strings.ToLower(body.Channel))
	if !touchChannels[channel] {
		channel = "email"
	}
	direction := strings.TrimSpace(strings.ToLower(body.Direction))
	if direction != "inbound" {
		direction = "outbound"
	}
	appID := strings.TrimSpace(body.ApplicationID)
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid applicationId")
			return
		}
	}
	touch, err := store.CreateContactTouch(r.Context(), ContactTouchInput{
		ProfileID:     p.ID,
		ContactID:     contactID,
		ApplicationID: appID,
		Channel:       channel,
		Direction:     direction,
		Summary:       clampLen(strings.TrimSpace(body.Summary), maxCoverLetterLen),
		FollowUpAt:    body.FollowUpAt,
	})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "log failed")
		return
	}
	if touch == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "contact or application not found")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"touch": touch})
}

func (h *Handler) handleListFollowUps(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.contactStore()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
		return
	}
	// One application's card asks for everything scheduled against it, upcoming
	// included; without a scope the list stays due/overdue only.
	var list []FollowUp
	var err error
	if appID := strings.TrimSpace(r.URL.Query().Get("applicationId")); appID != "" {
		if _, perr := database.ParseUUID(appID); perr != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid application id")
			return
		}
		list, err = store.ListApplicationFollowUps(r.Context(), p.ID, appID)
	} else {
		list, err = store.ListDueFollowUps(r.Context(), p.ID, time.Now().UTC())
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if list == nil {
		list = []FollowUp{}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"followUps": list})
}
