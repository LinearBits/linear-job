package jobs

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	sharedcrypto "github.com/LinearBits/linear-bits/shared/crypto"
	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// AI Apply: the candidate picks jobs (or lets matching pick them), and an
// agent submits each application on the employer's site with the candidate's
// apply-inbox address and a generated site password. Jobs that take
// applications by email are sent server-side through the email-apply path;
// everything else is queued for the candidate's browser runner (the Linear Job
// Companion extension), which reports back through ai_apply_runner.go.

const (
	aiApplyBatchLimit = 25
	// aiApplyQueueFullMessage skips a job when the queue already holds as many
	// runs as the mode allows to wait; pacing would leave them idle for days.
	aiApplyQueueFullMessage = "your AI Apply queue is full; it fills again as queued applications start"
	// An address read from a public feed can be planted, so automatic runs
	// never send a résumé to it; the role stays saved for the candidate.
	untrustedAutoEmailMessage = "this role applies by email from a public feed; send it yourself from the role"
	aiApplyListLimit          = 100
	aiApplyHistoryPageLimit   = 50
	aiApplySearchPageMax      = 199
	aiApplyActivePageMax      = 5000

	// Incremental expanded-queue reads (`/active?updatedSince=`): how far back a
	// cursor may reach before a full reload is cheaper, how far ahead of the
	// database clock one is tolerated, and how much each read re-covers.
	aiApplyActiveCursorMaxAge  = time.Hour
	aiApplyActiveCursorSkew    = time.Minute
	aiApplyActiveCursorOverlap = time.Minute
)

type profileLoader interface {
	ProfileByID(ctx context.Context, id string) (*profile.Profile, error)
}

var errProfileNotFound = errors.New("profile not found")

// profileByID loads a full profile for requests authenticated without a
// session (extension token, background worker) so plan gates still apply.
func (h *Handler) profileByID(ctx context.Context, id string) (*profile.Profile, error) {
	loader, ok := h.profiles.(profileLoader)
	if !ok {
		return &profile.Profile{ID: id}, nil
	}
	p, err := loader.ProfileByID(ctx, id)
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, errProfileNotFound
	}
	return p, nil
}

// refuseWhileImpersonating writes 403 when an operator is acting as the
// member. AI Apply spends the member's credits, submits applications in their
// name and reveals their site passwords, so its writes and secrets stay with
// the member's own session.
func (h *Handler) refuseWhileImpersonating(w http.ResponseWriter, r *http.Request) bool {
	if h.impersonating(r.Context()) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "AI Apply changes are not available while impersonating a member")
		return true
	}
	return false
}

// refuseConnectionChangeWhileImpersonating writes 403 when an operator acting
// as the member tries to change one of the member's connections (a connected
// assistant, Telegram). Those belong to the member's own session.
func (h *Handler) refuseConnectionChangeWhileImpersonating(w http.ResponseWriter, r *http.Request) bool {
	if h.impersonating(r.Context()) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "change this from the member's own session, not while impersonating")
		return true
	}
	return false
}

// refuseCredentialWhileImpersonating writes 403 when an operator acting as
// the member asks for a credential that outlives the impersonation session (an
// extension token, a feed URL, a webhook). Minted into the operator's hands it
// would keep acting as the member, around every other impersonation check.
func (h *Handler) refuseCredentialWhileImpersonating(w http.ResponseWriter, r *http.Request) bool {
	if h.impersonating(r.Context()) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "connect this from the member's own session, not while impersonating")
		return true
	}
	return false
}

func (h *Handler) impersonating(ctx context.Context) bool {
	state, ok := h.auth.(impersonationState)
	return ok && state.IsImpersonating(ctx)
}

func (h *Handler) aiApplyStore(w http.ResponseWriter, r *http.Request) (aiApplyStore, bool) {
	store := h.storesView().aiApplyStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "AI Apply is unavailable")
		return nil, false
	}
	return store, true
}

// AIApplySiteAccountScope is the encryption scope of a site account's
// password; secretrekey re-encrypts under the same string when the secrets
// key rotates.
func AIApplySiteAccountScope(profileID, siteKey string) string {
	return profile.AIApplySiteAccountScope(profileID, siteKey)
}

func AIApplySitePasswordScope(profileID string) string {
	return profile.AIApplySitePasswordScope(profileID)
}

// aiApplySignupScope binds a sign-up password handed to the runner to the one
// run it was generated for (see runnerPacket.Account.PasswordRef).
func aiApplySignupScope(profileID, runID string) string {
	return "jobs/ai-apply/" + profileID + "/run/" + runID + "/signup"
}

// newSitePassword generates a fresh password for one employer site and its
// run-scoped reference.
func newSitePassword(profileID, runID string) (plain string, ref []byte, err error) {
	if !sharedcrypto.SecretsEncryptionConfigured() {
		return "", nil, errSecretsUnavailable
	}
	plain, err = generateSitePassword()
	if err != nil {
		return "", nil, err
	}
	ref, err = sharedcrypto.EncryptSecretScoped(plain, aiApplySignupScope(profileID, runID))
	return plain, ref, err
}

// aiApplySiteUsername returns the candidate's sign-up username, generating
// and storing it on first use (retrying on the rare collision).
func (h *Handler) aiApplySiteUsername(ctx context.Context, store aiApplyStore, profileID, fullName string) (string, error) {
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		candidate, err := generateSiteUsername(fullName, attempt)
		if err != nil {
			return "", err
		}
		username, err := store.EnsureAIApplySiteUsername(ctx, profileID, candidate)
		if err == nil {
			return username, nil
		}
		if !database.IsUniqueViolation(err) {
			return "", err
		}
		lastErr = err
	}
	return "", lastErr
}

func (h *Handler) siteAccountPassword(profileID string, account *SiteAccount) (string, error) {
	if account == nil || len(account.passwordEnc) == 0 {
		return "", errors.New("no stored password")
	}
	return sharedcrypto.DecryptSecretScoped(account.passwordEnc, AIApplySiteAccountScope(profileID, account.SiteKey))
}

type aiApplyIdentity struct {
	Email string `json:"email"`
	// Username is what AI Apply types where a site asks for a username as well
	// as (or instead of) the email.
	Username          string     `json:"username"`
	InboxStatus       string     `json:"inboxStatus"`
	ForwardsTo        string     `json:"forwardsTo,omitempty"`
	SecretsReady      bool       `json:"secretsReady"`
	HasCustomPassword bool       `json:"hasCustomPassword"`
	PasswordSetAt     *time.Time `json:"passwordSetAt,omitempty"`
	// SharedPasswordWeak: the saved shared password predates the 12-character
	// and common-password rule, so new sign-ups use per-site passwords.
	SharedPasswordWeak bool `json:"sharedPasswordWeak"`
}

type aiApplyRunner struct {
	Connected  bool       `json:"connected"`
	LastSeenAt *time.Time `json:"lastSeenAt,omitempty"`
}

// handleAIApplyActivity keeps live monitoring off the more expensive overview
// path, which also checks inbox health, account secrets, devices and credits.
func (h *Handler) handleAIApplyActivity(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	if err := h.releaseExpiredAIApplyRuns(r.Context(), store, p.ID); err != nil {
		slog.WarnContext(r.Context(), "jobs: AI Apply lease release failed", "profile", p.ID, "error", err)
	}
	runs, err := store.ListAIApplyRuns(r.Context(), p.ID, aiApplyListLimit)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "runs query failed")
		return
	}
	counts, err := store.CountAIApplyRuns(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "runs query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"runs": runs, "counts": counts})
}

func (h *Handler) handleAIApplyActive(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit < 1 || limit > aiApplyActivePageMax {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid active limit")
		return
	}
	sinceText := strings.TrimSpace(r.URL.Query().Get("updatedSince"))
	var since time.Time
	if sinceText != "" {
		since, err = time.Parse(time.RFC3339Nano, sinceText)
		if err != nil {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid active cursor")
			return
		}
	}
	if err := h.releaseExpiredAIApplyRuns(r.Context(), store, p.ID); err != nil {
		slog.WarnContext(r.Context(), "jobs: AI Apply lease release failed", "profile", p.ID, "error", err)
	}
	// The cursor is the database clock, read before the runs, so the next
	// incremental read covers every write this response might have missed.
	cursor, activeTotal, err := store.AIApplyActiveCursor(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "active runs query failed")
		return
	}
	body := map[string]any{
		"cursor":      cursor.UTC().Format(time.RFC3339Nano),
		"activeTotal": activeTotal,
		"incremental": sinceText != "",
	}
	if sinceText == "" {
		runs, err := store.ListAIApplyActiveRuns(r.Context(), p.ID, limit)
		if err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "active runs query failed")
			return
		}
		body["runs"] = runs
		w.Header().Set("Cache-Control", "no-store")
		httputil.WriteJSON(w, http.StatusOK, body)
		return
	}
	// A cursor the server did not just hand out (too old, or ahead of its
	// clock) is refused; the client answers with a full reload.
	if since.After(cursor.Add(aiApplyActiveCursorSkew)) || cursor.Sub(since) > aiApplyActiveCursorMaxAge {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "expired active cursor")
		return
	}
	// Overlap the window: updated_at is a transaction start time, so a write
	// that began before the last cursor can commit after it was read.
	runs, err := store.ListAIApplyActiveChanges(r.Context(), p.ID,
		since.Add(-aiApplyActiveCursorOverlap), aiApplyActivePageMax+1)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "active runs query failed")
		return
	}
	if len(runs) > aiApplyActivePageMax {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "too many active changes; reload the queue")
		return
	}
	body["runs"] = runs
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, body)
}

func (h *Handler) handleAIApplyOpenApplications(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	items, err := store.ListOpenAIApplyApplications(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "active applications query failed")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"applications": items})
}

func aiApplyRunCursor(r *http.Request, atParam, idParam string) (*time.Time, string, error) {
	beforeAtText := r.URL.Query().Get(atParam)
	beforeID := r.URL.Query().Get(idParam)
	if (beforeAtText == "") != (beforeID == "") {
		return nil, "", errors.New("invalid activity cursor")
	}
	var beforeAt *time.Time
	if beforeAtText != "" {
		parsed, err := time.Parse(time.RFC3339Nano, beforeAtText)
		if err != nil {
			return nil, "", errors.New("invalid activity cursor")
		}
		if _, err := database.ParseUUID(beforeID); err != nil {
			return nil, "", errors.New("invalid activity cursor")
		}
		beforeAt = &parsed
	}
	return beforeAt, beforeID, nil
}

func (h *Handler) handleAIApplyHistory(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	beforeAt, beforeID, err := aiApplyRunCursor(r, "beforeAt", "beforeId")
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	runs, err := store.ListAIApplyHistory(r.Context(), p.ID, beforeAt, beforeID, aiApplyHistoryPageLimit+1)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "history query failed")
		return
	}
	hasMore := len(runs) > aiApplyHistoryPageLimit
	if hasMore {
		runs = runs[:aiApplyHistoryPageLimit]
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"runs": runs, "hasMore": hasMore})
}

func aiApplySearchPageLimit(raw string) (int, error) {
	if raw == "" {
		return aiApplyHistoryPageLimit, nil
	}
	limit, err := strconv.Atoi(raw)
	if err != nil || limit < 1 || limit > aiApplySearchPageMax {
		return 0, errors.New("invalid activity limit")
	}
	return limit, nil
}

func (h *Handler) handleAIApplySearch(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.aiApplyStore(w, r)
	if !ok {
		return
	}
	params := r.URL.Query()
	pageLimit, err := aiApplySearchPageLimit(params.Get("limit"))
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	search := AIApplyRunSearch{
		Query:  strings.TrimSpace(params.Get("q")),
		Status: params.Get("status"),
		Origin: params.Get("origin"),
		Limit:  pageLimit + 1,
	}
	queryLength := utf8.RuneCountInString(search.Query)
	if !utf8.ValidString(search.Query) || queryLength > 120 || (queryLength > 0 && queryLength < 3) {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid activity search")
		return
	}
	switch search.Status {
	case "", aiRunQueued, aiRunRunning, aiRunNeedsUser, aiRunSubmitted, aiRunFailed, aiRunCanceled:
	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid activity status")
		return
	}
	switch search.Origin {
	case "", "manual", "auto", "hybrid":
	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid activity source")
		return
	}
	switch params.Get("order") {
	case "", "newest":
	case "oldest":
		search.OldestFirst = true
	default:
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid activity order")
		return
	}
	search.BeforeAt, search.BeforeID, err = aiApplyRunCursor(r, "cursorAt", "cursorId")
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
		return
	}
	runs, err := store.SearchAIApplyRuns(r.Context(), p.ID, search)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "activity search failed")
		return
	}
	hasMore := len(runs) > pageLimit
	if hasMore {
		runs = runs[:pageLimit]
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"runs": runs, "hasMore": hasMore})
}
