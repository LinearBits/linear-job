package jobs

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// Several role searches per candidate (migration 407). The default role is the
// candidate's apply preferences; other roles overlay their own targeting on
// the shared settings (daily cap, sources, excluded companies, autopilot).

const (
	maxSearchRoles      = 5
	defaultSearchRole   = "Main search"
	maxSearchRoleName   = 60
	searchRoleQueryName = "roleId"
)

// RoleTargeting is what one role searches for.
type RoleTargeting struct {
	Titles           []string       `json:"titles"`
	Locations        []string       `json:"locations"`
	RemotePref       string         `json:"remotePref"`
	MatchFloor       int            `json:"matchFloor"`
	ExperienceLevels []string       `json:"experienceLevels"`
	JobTypes         []string       `json:"jobTypes"`
	ContractTypes    []string       `json:"contractTypes"`
	Industries       []string       `json:"industries"`
	LocationPrefs    []LocationPref `json:"locationPrefs"`
	RadiusKm         *int           `json:"radiusKm"`
	MinSalary        *int           `json:"minSalary"`
	MinHourlyRate    *int           `json:"minHourlyRate"`
	SalaryCurrency   string         `json:"salaryCurrency"`
}

// SearchRole is one named search.
type SearchRole struct {
	ID               string        `json:"id"`
	Name             string        `json:"name"`
	ResumeID         string        `json:"resumeId,omitempty"`
	IsDefault        bool          `json:"isDefault"`
	Paused           bool          `json:"paused"`
	Position         int           `json:"position"`
	Targeting        RoleTargeting `json:"targeting"`
	ApplicationCount int           `json:"applicationCount"`
	CreatedAt        time.Time     `json:"createdAt"`
}

func targetingOf(p ApplyPreferences) RoleTargeting {
	return RoleTargeting{
		Titles: p.Titles, Locations: p.Locations, RemotePref: p.RemotePref, MatchFloor: p.MatchFloor,
		ExperienceLevels: p.ExperienceLevels, JobTypes: p.JobTypes, ContractTypes: p.ContractTypes,
		Industries: p.Industries, LocationPrefs: p.LocationPrefs, RadiusKm: p.RadiusKm,
		MinSalary: p.MinSalary, MinHourlyRate: p.MinHourlyRate, SalaryCurrency: p.SalaryCurrency,
	}
}

// withTargeting is the shared preferences with one role's targeting on top.
func withTargeting(shared ApplyPreferences, t RoleTargeting) ApplyPreferences {
	out := shared
	out.Titles, out.Locations, out.RemotePref, out.MatchFloor = nonNilSlice(t.Titles), nonNilSlice(t.Locations), t.RemotePref, t.MatchFloor
	out.ExperienceLevels, out.JobTypes, out.ContractTypes, out.Industries = t.ExperienceLevels, t.JobTypes, t.ContractTypes, t.Industries
	out.LocationPrefs, out.RadiusKm, out.MinSalary, out.MinHourlyRate, out.SalaryCurrency = t.LocationPrefs, t.RadiusKm, t.MinSalary, t.MinHourlyRate, t.SalaryCurrency
	if !remotePrefValues[out.RemotePref] {
		out.RemotePref = "any"
	}
	if out.MatchFloor < 0 || out.MatchFloor > 100 {
		out.MatchFloor = 60
	}
	fillPreferenceDefaults(&out)
	return out
}

// roleStore is optional so handler fakes need not implement it.
type roleStore interface {
	EnsureDefaultSearchRole(ctx context.Context, profileID string) (SearchRole, error)
	ListSearchRoles(ctx context.Context, profileID string) ([]SearchRole, error)
	GetSearchRole(ctx context.Context, profileID, roleID string) (*SearchRole, error)
	CreateSearchRole(ctx context.Context, profileID, name, resumeID string, targeting RoleTargeting) (SearchRole, error)
	UpdateSearchRole(ctx context.Context, profileID, roleID string, name, resumeID *string, paused *bool, targeting *RoleTargeting) (*SearchRole, error)
	DeleteSearchRole(ctx context.Context, profileID, roleID string) (bool, error)
	SetApplicationRole(ctx context.Context, profileID, applicationID, roleID string) error
}

func (h *Handler) roles() (roleStore, bool) {
	store := h.storesView().roleStore
	ok := store != nil
	return store, ok
}

// rolePreferences resolves the preferences a request works with: the shared
// row, overlaid with the requested role's targeting. An empty or default role
// id is the shared row itself. found is false for an unknown role.
func (h *Handler) rolePreferences(ctx context.Context, profileID, roleID string) (prefs ApplyPreferences, role *SearchRole, found bool, err error) {
	shared, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return ApplyPreferences{}, nil, false, err
	}
	roleID = strings.TrimSpace(roleID)
	if roleID == "" {
		return shared, nil, true, nil
	}
	store, ok := h.roles()
	if !ok {
		return shared, nil, true, nil
	}
	if _, perr := database.ParseUUID(roleID); perr != nil {
		return ApplyPreferences{}, nil, false, nil //nolint:nilerr // malformed UUID treated as not found
	}
	role, err = store.GetSearchRole(ctx, profileID, roleID)
	if err != nil || role == nil {
		return ApplyPreferences{}, nil, false, err
	}
	if role.IsDefault {
		return shared, role, true, nil
	}
	return withTargeting(shared, role.Targeting), role, true, nil
}

// allTargetTitles is every title any of the candidate's roles targets, so a
// decline in one role never teaches against another role's titles.
func (h *Handler) allTargetTitles(ctx context.Context, profileID string, shared ApplyPreferences) ([]string, error) {
	titles := append([]string{}, shared.Titles...)
	store, ok := h.roles()
	if !ok {
		return titles, nil
	}
	roles, err := store.ListSearchRoles(ctx, profileID)
	if err != nil {
		return nil, err
	}
	for _, role := range roles {
		if !role.IsDefault {
			titles = append(titles, role.Targeting.Titles...)
		}
	}
	return titles, nil
}

// normalizeRoleName collapses whitespace and returns the name, or the plain
// sentence to show when it cannot be used.
func normalizeRoleName(name string) (string, string) {
	name = strings.Join(strings.Fields(name), " ")
	if name == "" {
		return "", msgRoleNameMissing
	}
	if len([]rune(name)) > maxSearchRoleName {
		return "", msgRoleNameTooLong
	}
	return name, ""
}

// What a seeker reads when a role search cannot be saved.
const (
	msgRoleNameMissing = "Give the role search a name."
	msgRoleNameTooLong = "Keep the role name to 60 characters or fewer."
	msgRoleLimit       = "You can run up to 5 role searches. Remove one to add another."
	msgRoleNameTaken   = "You already have a role search with that name."
)

// normalizeTargeting bounds a role's targeting like the preference fields.
func normalizeTargeting(t RoleTargeting) (RoleTargeting, error) {
	p := withTargeting(defaultApplyPreferences(), t)
	p.Titles = clampSlice(p.Titles, maxPrefArrayItems, maxPrefItemLen)
	p.Locations = clampSlice(p.Locations, maxPrefArrayItems, maxPrefItemLen)
	if err := normalizePreferenceFields(&p); err != nil {
		return RoleTargeting{}, err
	}
	return targetingOf(p), nil
}

// copyTargeting copies the chosen parts of one role's targeting into another.
var roleCopyParts = map[string]bool{"places": true, "pay": true, "levels": true, "types": true, "industries": true, "floor": true, "titles": true}

func copyTargeting(into, from RoleTargeting, parts []string) RoleTargeting {
	for _, part := range parts {
		switch part {
		case "places":
			into.Locations, into.LocationPrefs, into.RadiusKm, into.RemotePref = from.Locations, from.LocationPrefs, from.RadiusKm, from.RemotePref
		case "pay":
			into.MinSalary, into.MinHourlyRate, into.SalaryCurrency = from.MinSalary, from.MinHourlyRate, from.SalaryCurrency
		case "levels":
			into.ExperienceLevels = from.ExperienceLevels
		case "types":
			into.JobTypes, into.ContractTypes = from.JobTypes, from.ContractTypes
		case "industries":
			into.Industries = from.Industries
		case "floor":
			into.MatchFloor = from.MatchFloor
		case "titles":
			into.Titles = from.Titles
		}
	}
	return into
}

func (h *Handler) roleStoreOrError(w http.ResponseWriter, r *http.Request) (roleStore, bool) {
	store, ok := h.roles()
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "role searches are not available")
	}
	return store, ok
}

// listRolesWithDefault makes sure the default role exists and fills its
// targeting from the shared preferences.
var (
	errSearchRoleLimit     = errors.New("search role limit reached")
	errSearchRoleNameTaken = errors.New("search role name taken")
)

func (h *Handler) listRolesWithDefault(ctx context.Context, store roleStore, profileID string) ([]SearchRole, error) {
	if _, err := store.EnsureDefaultSearchRole(ctx, profileID); err != nil {
		return nil, err
	}
	roles, err := store.ListSearchRoles(ctx, profileID)
	if err != nil {
		return nil, err
	}
	shared, err := h.repo.GetApplyPreferences(ctx, profileID)
	if err != nil {
		return nil, err
	}
	for i := range roles {
		if roles[i].IsDefault {
			roles[i].Targeting = targetingOf(shared)
		}
	}
	return roles, nil
}

func (h *Handler) handleListRoles(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.roleStoreOrError(w, r)
	if !ok {
		return
	}
	roles, err := h.listRolesWithDefault(r.Context(), store, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"roles": roles, "limit": maxSearchRoles})
}

func (h *Handler) handleCreateRole(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.roleStoreOrError(w, r)
	if !ok {
		return
	}
	var body createRoleRequest
	if !decodeJSONBody(w, r, &body) {
		return
	}
	name, problem := normalizeRoleName(body.Name)
	if problem != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", problem)
		return
	}
	roles, err := h.listRolesWithDefault(ctx, store, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if len(roles) >= maxSearchRoles {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", msgRoleLimit)
		return
	}
	for _, role := range roles {
		if strings.EqualFold(role.Name, name) {
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", msgRoleNameTaken)
			return
		}
	}
	targeting := targetingOf(defaultApplyPreferences())
	if body.CopyFrom != "" {
		var from *SearchRole
		for i := range roles {
			if roles[i].ID == body.CopyFrom {
				from = &roles[i]
			}
		}
		if from == nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "That role search is gone. Pick another to copy from.")
			return
		}
		var parts []string
		for _, part := range body.Copy {
			if roleCopyParts[part] {
				parts = append(parts, part)
			}
		}
		targeting = copyTargeting(targeting, from.Targeting, parts)
		if body.ResumeID == "" && containsFold(body.Copy, "resume") {
			body.ResumeID = from.ResumeID
		}
	}
	applyCreateRoleOverrides(&targeting, body.Titles, body.JobTypes, body.ContractTypes, body.RemotePref, body.MinSalary, body.MinHourlyRate)
	if targeting, err = normalizeTargeting(targeting); err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	resumeID, ok := h.ownedResumeID(w, r, p.ID, body.ResumeID)
	if !ok {
		return
	}
	role, err := store.CreateSearchRole(ctx, p.ID, name, resumeID, targeting)
	if errors.Is(err, errSearchRoleLimit) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", msgRoleLimit)
		return
	}
	if errors.Is(err, errSearchRoleNameTaken) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", msgRoleNameTaken)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"role": role})
}

// ownedResumeID checks a role's résumé belongs to the caller ("" = latest).
func (h *Handler) ownedResumeID(w http.ResponseWriter, r *http.Request, profileID, resumeID string) (string, bool) {
	resumeID = strings.TrimSpace(resumeID)
	if resumeID == "" {
		return "", true
	}
	if _, err := database.ParseUUID(resumeID); err != nil || h.resumes == nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Pick one of your résumés.")
		return "", false
	}
	if _, found, err := h.resumes.ResumeMappingForOwner(r.Context(), resumeID, profileID); err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return "", false
	} else if !found {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Pick one of your résumés.")
		return "", false
	}
	return resumeID, true
}

func (h *Handler) handleUpdateRole(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.roleStoreOrError(w, r)
	if !ok {
		return
	}
	var body struct {
		Name     *string `json:"name"`
		ResumeID *string `json:"resumeId"`
		Paused   *bool   `json:"paused"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.Name != nil {
		name, problem := normalizeRoleName(*body.Name)
		if problem != "" {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", problem)
			return
		}
		body.Name = &name
	}
	if body.ResumeID != nil {
		resumeID, ok := h.ownedResumeID(w, r, p.ID, *body.ResumeID)
		if !ok {
			return
		}
		body.ResumeID = &resumeID
	}
	role, err := store.UpdateSearchRole(ctx, p.ID, r.PathValue("id"), body.Name, body.ResumeID, body.Paused, nil)
	if errors.Is(err, errSearchRoleNameTaken) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", msgRoleNameTaken)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	if role == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "That role search is gone. Reopen the list to see your current ones.")
		return
	}
	if role.IsDefault {
		if shared, prefErr := h.repo.GetApplyPreferences(ctx, p.ID); prefErr == nil {
			role.Targeting = targetingOf(shared)
		}
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"role": role})
}

func (h *Handler) handleDeleteRole(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.roleStoreOrError(w, r)
	if !ok {
		return
	}
	deleted, err := store.DeleteSearchRole(r.Context(), p.ID, r.PathValue("id"))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "That role search is already gone, or it is your main search, which always stays.")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// tagApplicationRole records which role found a newly created application.
func (h *Handler) tagApplicationRole(ctx context.Context, profileID, applicationID string, role *SearchRole) {
	if role == nil || applicationID == "" {
		return
	}
	if store, ok := h.roles(); ok {
		if err := store.SetApplicationRole(ctx, profileID, applicationID, role.ID); err != nil {
			slog.WarnContext(ctx, "jobs: role tag failed", "profile", profileID, "application", applicationID, "error", err)
		}
	}
}

// --- Repository ---
