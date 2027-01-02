package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"
)

// maxExtensionUpsertBytes bounds a capture: a long CJK description and its
// snapshot fit, and anything larger gets a 413 the extension can trim and retry.
const maxExtensionUpsertBytes = 256 << 10

type extensionUpsertRequest struct {
	RefreshOnly bool `json:"refreshOnly"`
	// Separate saves the page on its own even when the same role is already
	// saved from another website.
	Separate      bool            `json:"separate"`
	ClientEventID string          `json:"clientEventId"`
	URL           string          `json:"url"`
	CanonicalURL  string          `json:"canonicalUrl"`
	ATS           string          `json:"ats"`
	ExternalJobID string          `json:"externalJobId"`
	Title         string          `json:"title"`
	Company       string          `json:"company"`
	CompanyURL    string          `json:"companyUrl"`
	Location      string          `json:"location"`
	Description   string          `json:"description"`
	Snapshot      string          `json:"snapshot"`
	Notes         *string         `json:"notes"`
	Status        string          `json:"status"`
	AppliedAt     *time.Time      `json:"appliedAt"`
	Detection     json.RawMessage `json:"detection"`
	CatalogJobID  string          `json:"catalogJobId"`
	// ApplicationID is the application an "Apply with Companion" tab was
	// opened for; the capture attaches to it when the profile owns it.
	ApplicationID   string          `json:"applicationId"`
	ApplyURL        string          `json:"applyUrl"`
	Post            json.RawMessage `json:"post"`
	ResumeID        string          `json:"resumeId"`
	ResumeVariantID string          `json:"resumeVariantId"`
	// ResumeChosen marks a résumé the person picked, which may replace the one
	// the application already has.
	ResumeChosen bool `json:"resumeChosen"`
	// ObservedUpdatedAt is the application's updatedAt when the extension last
	// read it; a newer row keeps its notes and lead fields.
	ObservedUpdatedAt applicationVersion `json:"observedUpdatedAt"`
	applicationLeadPatchPayload
}

type extensionPatchApplicationBody struct {
	Status            *string            `json:"status"`
	Notes             *string            `json:"notes"`
	ResumeID          json.RawMessage    `json:"resumeId"`
	ResumeVariantID   json.RawMessage    `json:"resumeVariantId"`
	ExpectedUpdatedAt applicationVersion `json:"expectedUpdatedAt"`
	// UndoCapture removes a job this capture just added, and nothing else.
	UndoCapture bool `json:"undoCapture"`
	applicationLeadPatchPayload
}

// decodeExtensionUpsert reads a capture body and answers it when it cannot be
// used: 413 past maxExtensionUpsertBytes, 400 for bad JSON or an appliedAt no
// one could have applied on.
func decodeExtensionUpsert(w http.ResponseWriter, r *http.Request, body *extensionUpsertRequest) bool {
	err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxExtensionUpsertBytes)).Decode(body)
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "payload_too_large", "payload too large")
	case err != nil:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
	case body.AppliedAt != nil && !plausiblePastDate(*body.AppliedAt):
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "appliedAt must be a past date")
	default:
		return true
	}
	return false
}

// addExtensionBootstrapVault adds the autofill vault to bootstrap: profile,
// saved answers and apply inbox address. A token without vault:read gets
// profile null, answers [] and applyInboxAddress "", and provisions nothing.
func (h *Handler) addExtensionBootstrapVault(w http.ResponseWriter, r *http.Request, ctx context.Context, profileID string, scopes []string, resp map[string]any) bool {
	resp["profile"], resp["answers"], resp["applyInboxAddress"] = nil, []Answer{}, ""
	if !slices.Contains(scopes, scopeVaultRead) {
		return true
	}
	provisioned, err := h.ensureApplyInbox(ctx, profileID)
	if err != nil {
		profile, getErr := h.repo.GetApplicantProfile(ctx, profileID)
		if getErr != nil {
			httputil.LogAndWriteErrForRequest(w, r, getErr, http.StatusInternalServerError, "vault query failed")
			return false
		}
		if profile != nil {
			provisioned = *profile
		}
	}
	answers, err := h.repo.ListAnswers(ctx, profileID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "answers query failed")
		return false
	}
	// A first-time user may have neither a vault row nor a provisioned inbox.
	// The authenticated connection still identifies the owner of local drafts.
	// When no dedicated apply-inbox alias is provisioned (for instance in local
	// or self-hosted deployments), keep the saved personal email rather than
	// blanking it out during interactive browser autofill.
	provisioned.ProfileID = profileID
	bootstrapProfile := provisioned
	if strings.TrimSpace(bootstrapProfile.ApplyInboxAddress) != "" {
		bootstrapProfile = applicantProfileForApplication(provisioned)
	}
	resp["profile"] = h.extensionVaultProfile(ctx, profileID, bootstrapProfile)
	resp["answers"], resp["applyInboxAddress"] = answers, provisioned.ApplyInboxAddress
	return true
}

// extensionStatusResponse answers /applications/status for a tracked job.
// Notes, tags and updatedAt also sit at the top level, so the extension can
// show the server's copy and send its version back.
func extensionStatusResponse(app *Application, capture *ExtensionCaptureRecord) map[string]any {
	return map[string]any{
		"tracked": true, "status": app.Status, "application": app, "capture": capture,
		"notes": app.Notes, "tags": nonNilSlice(app.Tags), "updatedAt": app.UpdatedAt, "matchedBy": capture.MatchedBy,
	}
}

func (lookup *ExtensionCaptureLookup) describe(title, company, location string) {
	lookup.Title = clampLen(strings.TrimSpace(pgtext.Text(title)), maxTitleLen)
	lookup.Company = clampLen(strings.TrimSpace(pgtext.Text(company)), maxTitleLen)
	lookup.Location = clampLen(strings.TrimSpace(pgtext.Text(location)), maxShortFieldLen)
}

// possibleDuplicateStore names a saved job that may be the one on the page.
// Handler fakes may leave it out.
type possibleDuplicateStore interface {
	FindPossibleDuplicate(ctx context.Context, profileID string, lookup ExtensionCaptureLookup) (*PossibleDuplicate, error)
}

func possibleDuplicate(ctx context.Context, store extensionDataStore, profileID string, lookup ExtensionCaptureLookup) *PossibleDuplicate {
	finder, ok := store.(possibleDuplicateStore)
	if !ok {
		return nil
	}
	possible, err := finder.FindPossibleDuplicate(ctx, profileID, lookup)
	if err != nil {
		slog.WarnContext(ctx, "jobs: possible duplicate lookup failed", "error", err)
		return nil
	}
	return possible
}

func (m extensionBatchStatusMatch) payload() map[string]any {
	return map[string]any{
		"tracked": true, "status": m.Status, "applicationId": m.ApplicationID,
		"updatedAt": m.UpdatedAt, "notes": m.Notes, "tags": nonNilSlice(m.Tags), "sameJob": m.SameJob,
	}
}

func extensionBatchMatchOf(app *Application) extensionBatchStatusMatch {
	return extensionBatchStatusMatch{ApplicationID: app.ID, Status: app.Status, UpdatedAt: app.UpdatedAt, Notes: app.Notes, Tags: app.Tags}
}

type extensionEditResult int

const (
	extensionEditsApplied extensionEditResult = iota
	extensionEditsKept
	extensionEditsMissing
)

// extensionCaptureEditStore writes a capture's notes and lead fields unless
// the row changed after the extension's observedUpdatedAt or the capture's
// clientEventId was already applied. Handler fakes may leave it out.
type extensionCaptureEditStore interface {
	ApplyExtensionCaptureEdits(ctx context.Context, profileID, applicationID string, upd ApplicationUpdate, clientEventID string, observedUpdatedAt *time.Time) (extensionEditResult, error)
}

// extensionCaptureEdits are the notes and lead fields a capture carries.
// pending means they still have to be written after the capture (a new row);
// kept means the server kept its own values.
type extensionCaptureEdits struct {
	update    ApplicationUpdate
	pending   bool
	kept      bool
	undoDaily func()
}

func (e extensionCaptureEdits) undo() {
	if e.undoDaily != nil {
		e.undoDaily()
	}
}

func newExtensionCaptureEdits(body extensionUpsertRequest) extensionCaptureEdits {
	if body.RefreshOnly {
		return extensionCaptureEdits{}
	}
	var upd ApplicationUpdate
	if body.Notes != nil {
		trimmed := clampLen(strings.TrimSpace(*body.Notes), maxCoverLetterLen)
		upd.Notes = &trimmed
	}
	// A bad lead field is dropped, not the rest.
	if msg := applyLeadPatchPayload(&upd, body.applicationLeadPatchPayload); msg != "" {
		slog.Info("jobs: extension upsert dropped lead field", "reason", msg)
	}
	return extensionCaptureEdits{update: upd, pending: upd.Notes != nil || upd.hasLeadFieldUpdates()}
}

// keepSaved drops edits to fields the saved application already has: a page on
// another website was filled in without seeing them.
func (e *extensionCaptureEdits) keepSaved(app *Application) {
	upd := &e.update
	drop := func(field **string, saved string) {
		if *field != nil && (strings.TrimSpace(**field) == "" || strings.TrimSpace(saved) != "") {
			*field = nil
		}
	}
	drop(&upd.Notes, app.Notes)
	drop(&upd.EmploymentType, app.EmploymentType)
	drop(&upd.ContractType, app.ContractType)
	drop(&upd.WorkMode, app.WorkMode)
	drop(&upd.CompCurrency, app.CompCurrency)
	drop(&upd.CompUnit, app.CompUnit)
	drop(&upd.LeadSource, app.LeadSource)
	drop(&upd.NextAction, app.NextAction)
	drop(&upd.Priority, app.Priority)
	upd.SetCompMin = upd.SetCompMin && upd.CompMin != nil && app.CompMin == nil
	upd.SetCompMax = upd.SetCompMax && upd.CompMax != nil && app.CompMax == nil
	upd.SetTags = upd.SetTags && len(upd.Tags) > 0 && len(app.Tags) == 0
	upd.SetNextFollowUpAt = upd.SetNextFollowUpAt && upd.NextFollowUpAt != nil && app.NextFollowUpAt == nil
	upd.SetSnoozedUntil = upd.SetSnoozedUntil && upd.SnoozedUntil != nil && app.SnoozedUntil == nil
	e.pending = upd.Notes != nil || upd.hasLeadFieldUpdates()
}

// conflicts names the sent fields the server kept, or nil.
func (e extensionCaptureEdits) conflicts(app *Application) []string {
	if !e.kept {
		return nil
	}
	return keptApplicationFields(e.update, app)
}

// prepareExtensionCapture returns the stage of the row a capture will update
// (attachID when set, else the row the lookup matches) and writes the
// capture's edits to that row first, while its version and last
// clientEventId are still the ones the extension saw.
func (h *Handler) prepareExtensionCapture(ctx context.Context, store extensionDataStore, profileID string, lookup ExtensionCaptureLookup, attachID string, body extensionUpsertRequest) (string, extensionCaptureEdits, error) {
	edits := newExtensionCaptureEdits(body)
	existing := &ExtensionCaptureRecord{ApplicationID: attachID}
	if attachID == "" {
		var err error
		if existing, err = store.FindExtensionCapture(ctx, profileID, lookup); err != nil {
			return "", edits, err
		}
		if existing == nil {
			return "", edits, nil
		}
	}
	prevStatus := ""
	prior, getErr := h.repo.GetApplication(ctx, existing.ApplicationID, profileID)
	if getErr != nil {
		return "", edits, getErr
	}
	if prior != nil {
		prevStatus = prior.Status
		if !body.RefreshOnly && existing.MatchedBy != "clientEventId" && prior.Status != "tentative" && startsApplying(prior.Status, body.Status) {
			undo, err := h.takeDailyApplyForWithUndo(ctx, profileID, prior)
			if err != nil {
				return "", edits, err
			}
			edits.undoDaily = undo
		}
		if (existing.MatchedBy == matchedBySameJob || attachID != "") && body.ObservedUpdatedAt.at == nil {
			edits.keepSaved(prior)
		}
	}
	guarded, ok := store.(extensionCaptureEditStore)
	if !edits.pending || !ok {
		return prevStatus, edits, nil
	}
	result, err := guarded.ApplyExtensionCaptureEdits(ctx, profileID, existing.ApplicationID, edits.update, body.ClientEventID, body.ObservedUpdatedAt.at)
	if err != nil {
		edits.undo()
		return prevStatus, edits, err
	}
	edits.pending = result == extensionEditsMissing
	edits.kept = result == extensionEditsKept
	return prevStatus, edits, nil
}

func (h *Handler) enrichExtensionBootstrap(ctx context.Context, profileID, tz string, resp map[string]any) {
	if h.repo == nil {
		return
	}
	if prefs, ok := resp["preferences"].(ApplyPreferences); ok {
		goal := prefs.WeeklyGoal
		if goal <= 0 {
			goal = 10
		}
		resp["weeklyGoal"] = goal
	} else {
		resp["weeklyGoal"] = 10
	}
	if store, ok := h.roles(); ok {
		if roles, rerr := h.listRolesWithDefault(ctx, store, profileID); rerr == nil && len(roles) > 0 {
			resp["searchRoles"] = roles
		}
	}
	if plan, perr := h.buildDailyPlanForProfile(ctx, profileID, tz); perr == nil {
		resp["followUpsDueCount"] = plan.FollowUpsDueCount
		resp["dailyPlanSummary"] = map[string]any{
			"weeklyGoal":        plan.WeeklyGoal,
			"appliedThisWeek":   plan.AppliedThisWeek,
			"appliedToday":      plan.AppliedToday,
			"followUpsDueCount": plan.FollowUpsDueCount,
			"needsContactCount": plan.NeedsContactCount,
			"staleSavedCount":   plan.StaleSavedCount,
			"topTask":           firstSprintTask(plan.SprintTasks),
		}
	}
}

func firstSprintTask(tasks []SprintTask) *SprintTask {
	if len(tasks) == 0 {
		return nil
	}
	t := tasks[0]
	return &t
}

func (h *Handler) applyExtensionUpsertLeadFields(ctx context.Context, profileID, appID string, body extensionUpsertRequest, edits extensionCaptureEdits) {
	if body.RefreshOnly {
		return
	}
	if edits.pending {
		if _, err := h.repo.UpdateApplication(ctx, appID, profileID, edits.update); err != nil {
			slog.WarnContext(ctx, "jobs: extension upsert lead fields failed", "error", err)
		}
	}
	leadStore := h.storesView().applicationLeadDefaultsStore
	ok := leadStore != nil
	if !ok {
		return
	}
	// Values read off the page only fill what is still empty, so a later
	// capture never overwrites what the user chose on the web.
	d := applicationLeadDefaults{LeadSource: "extension"}
	d.EmploymentType, d.ContractType, d.WorkMode, d.CompMin, d.CompMax, d.CompCurrency, d.CompUnit =
		extractExtensionLeadMetadata(body.Title, body.Description, body.Detection)
	if post := strings.TrimSpace(string(body.Post)); len(post) > 2 && post != "null" && post != "{}" {
		d.LeadSource = "hiring_post"
	}
	if err := leadStore.fillApplicationLeadDefaults(ctx, appID, profileID, d); err != nil {
		slog.WarnContext(ctx, "jobs: extension upsert lead defaults failed", "error", err)
	}
}

func (h *Handler) handleExtensionPutWeeklyGoal(w http.ResponseWriter, r *http.Request) {
	profileID, ok := h.requireExtensionProfile(w, r)
	if !ok {
		return
	}
	h.executePutWeeklyGoal(w, r, profileID)
}

func (h *Handler) handlePutWeeklyGoal(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	h.executePutWeeklyGoal(w, r, p.ID)
}

func (h *Handler) executePutWeeklyGoal(w http.ResponseWriter, r *http.Request, profileID string) {
	var body struct {
		WeeklyGoal int `json:"weeklyGoal"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	if body.WeeklyGoal < 1 || body.WeeklyGoal > 200 {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "weeklyGoal must be between 1 and 200")
		return
	}
	saved, err := h.patchApplyPreferences(r.Context(), profileID, ApplyPreferences{WeeklyGoal: body.WeeklyGoal}, []string{"weeklyGoal"})
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "failed to save weekly goal")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"weeklyGoal": saved.WeeklyGoal,
	})
}
