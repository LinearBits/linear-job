package employer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	netmail "net/mail"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/LinearBits/linear-bits/shared/pgtext"

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/telemetry"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
)

const (
	maxRequestBytes = 2 << 20
	defaultPageSize = 30
	maxPageSize     = 100
	// maxApplicantBoardSize lets the candidates board load its whole bounded
	// pipeline (CANDIDATE_BOARD_LIMIT) in one page.
	maxApplicantBoardSize = 500
)

type Handler struct {
	repo      *Repository
	auth      profile.Authenticator
	mail      inviteMailer
	lookupTXT func(context.Context, string) ([]string, error)
	now       func() time.Time
	erpSync   *ERPSync
	// applyLimit returns the 402 body when the candidate's plan has no room for
	// another application today.
	applyLimit         func(ctx context.Context, p *profile.Profile, jobID string) (map[string]any, error)
	applyLimitWithUndo func(ctx context.Context, p *profile.Profile, jobID string) (map[string]any, func(), error)

	streamMu      sync.Mutex
	activeStreams map[string]int

	erpSyncMu       sync.Mutex
	erpSyncInFlight map[string]bool
	erpSyncLastAt   map[string]time.Time
}

func NewHandler(repo *Repository, auth profile.Authenticator, mailService *mail.Service) *Handler {
	repo.SetNotificationEmailAvailable(mailService != nil && mailService.Available())
	h := &Handler{
		repo: repo,
		auth: auth,
		lookupTXT: func(ctx context.Context, name string) ([]string, error) {
			return net.DefaultResolver.LookupTXT(ctx, name)
		},
		now:     time.Now,
		erpSync: newERPSync(repo),
	}
	if mailService != nil {
		h.mail = mailService
	}
	return h
}

// SetApplyLimit wires the plan allowance first-party applications count against.
func (h *Handler) SetApplyLimit(limit func(ctx context.Context, p *profile.Profile, jobID string) (map[string]any, error)) {
	h.applyLimit = limit
}

// SetApplyLimitWithUndo wires a refundable plan allowance check for first-party applications.
func (h *Handler) SetApplyLimitWithUndo(limit func(ctx context.Context, p *profile.Profile, jobID string) (map[string]any, func(), error)) {
	h.applyLimitWithUndo = limit
}

// SetResumeRenderer wires the PDF renderer first-party applications attach
// the candidate's picked résumé with.
func (h *Handler) SetResumeRenderer(render ResumeRenderer) {
	if h != nil {
		h.repo.SetResumeRenderer(render)
	}
}

// SetFileStore wires shared object storage for submitted résumé files.
func (h *Handler) SetFileStore(store profile.FileStore) {
	if h != nil {
		h.repo.SetFileStore(store)
	}
}

// PurgeSubmittedResumes deletes every bucket-backed résumé submitted by
// profileID ahead of GDPR account erasure.
func (h *Handler) PurgeSubmittedResumes(ctx context.Context, profileID string) {
	if h != nil {
		h.repo.PurgeSubmittedResumesForProfile(ctx, profileID)
	}
}

func (h *Handler) Register(mux access.Router) {
	mux.HandleFunc("GET /api/employer/organizations", h.handleListOrganizations)
	mux.HandleFunc("POST /api/employer/organizations", h.handleCreateOrganization)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}", h.handleGetOrganization)
	mux.HandleFunc("PATCH /api/employer/organizations/{orgId}", h.handleUpdateOrganization)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/claim", h.handleCreateClaim)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/verify-domain", h.handleVerifyDomain)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/manual-verification", h.handleManualVerification)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/manual-verification/approve", h.handleApproveManualVerification)
	mux.HandleFunc("GET /api/employer/invitations", h.handleListInvitations)
	mux.HandleFunc("POST /api/employer/invitations/{memberId}/accept", h.handleAnswerInvitation(true))
	mux.HandleFunc("POST /api/employer/invitations/{memberId}/decline", h.handleAnswerInvitation(false))
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/members", h.handleListMembers)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/members", h.handleAddMember)
	mux.HandleFunc("PATCH /api/employer/organizations/{orgId}/members/{memberId}", h.handleUpdateMember)
	mux.HandleFunc("DELETE /api/employer/organizations/{orgId}/members/{memberId}", h.handleDeleteMember)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/members/{memberId}/resend", h.handleResendInvite)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/jobs", h.handleListPostings)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/jobs", h.handleCreatePosting)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/jobs/{postingId}", h.handleGetPosting)
	mux.HandleFunc("PATCH /api/employer/organizations/{orgId}/jobs/{postingId}", h.handleUpdatePosting)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/jobs/{postingId}/{action}", h.handlePostingAction)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/applicants", h.handleListApplicants)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/applicants/{submissionId}", h.handleGetApplicant)
	mux.HandleFunc("PATCH /api/employer/organizations/{orgId}/applicants/{submissionId}/stage", h.handleApplicantStage)
	mux.HandleFunc("PATCH /api/employer/organizations/{orgId}/applicants/{submissionId}/assignment", h.handleApplicantAssignment)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/applicants/{submissionId}/interviews", h.handleInterviews)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/applicants/{submissionId}/interviews", h.handleInterviews)
	mux.HandleFunc("PATCH /api/employer/organizations/{orgId}/applicants/{submissionId}/interviews/{interviewId}", h.handleUpdateInterview)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/applicants/{submissionId}/notes", h.handleListApplicantNotes)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/applicants/{submissionId}/notes", h.handleAddApplicantNote)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards", h.handleListScorecards)
	mux.HandleFunc("PUT /api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards", h.handleUpsertScorecard)
	mux.HandleFunc("DELETE /api/employer/organizations/{orgId}/applicants/{submissionId}/scorecards/{scorecardId}", h.handleDeleteScorecard)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/applicants/{submissionId}/resume", h.handleApplicantResume)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/analytics", h.handleAnalytics)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/hiring-insights", h.handleHiringInsights)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/messages", h.handleListThreads)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/messages/{threadId}", h.handleListMessages)
	mux.HandleFunc("POST /api/employer/organizations/{orgId}/messages/{threadId}/reply", h.handleReply)
	mux.HandleFunc("GET /api/employer/organizations/{orgId}/notification-preferences", h.handleEmployerPreferences)
	mux.HandleFunc("PUT /api/employer/organizations/{orgId}/notification-preferences", h.handleEmployerPreferences)
	mux.HandleFunc("GET /api/jobs/notifications/preferences", h.handleCandidatePreferences)
	mux.HandleFunc("PUT /api/jobs/notifications/preferences", h.handleCandidatePreferences)
	mux.HandleFunc("GET /api/jobs/notifications/stream", h.handleNotificationStream)
	mux.HandleFunc("GET /api/employer/notifications/stream", h.handleNotificationStream)
	mux.HandleFunc("GET /api/jobs/first-party/messages", h.handleListCandidateMessageThreads)
	mux.HandleFunc("GET /api/jobs/first-party/messages/{threadId}", h.handleGetCandidateMessageThread)
	mux.HandleFunc("POST /api/jobs/first-party/messages/{threadId}/read", h.handleReadCandidateMessageThread)
	mux.HandleFunc("POST /api/jobs/applications/{applicationId}/messages/reply", h.handleCandidateReply)
	mux.HandleFunc("GET /api/jobs/employer/{orgId}/erp-link", h.handleGetERPLink)
	mux.HandleFunc("PUT /api/jobs/employer/{orgId}/erp-link", h.handlePutERPLink)
	mux.HandleFunc("DELETE /api/jobs/employer/{orgId}/erp-link", h.handleDeleteERPLink)
	mux.HandleFunc("POST /api/jobs/employer/{orgId}/erp-link/sync", h.handleSyncERPLink)
	mux.HandleFunc("GET /api/jobs/employer/{orgId}/erp-link/failures", h.handleListERPSyncFailures)
	mux.HandleFunc("POST /api/jobs/employer/{orgId}/erp-link/failures/retry", h.handleRetryERPSyncFailures)
	mux.HandleFunc("POST /api/jobs/jobs/{id}/apply", h.handleFirstPartyApply)
	mux.HandleFunc("POST /api/jobs/{id}/apply", h.handleFirstPartyApply)
}

func (h *Handler) signedIn(w http.ResponseWriter, r *http.Request) (*profile.Profile, bool) {
	if h == nil || h.auth == nil {
		httputil.WriteErrForRequest(w, r, http.StatusUnauthorized, "", "missing session")
		return nil, false
	}
	p, code, message := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", message)
		return nil, false
	}
	if p == nil || p.IsAnonymous {
		httputil.WriteErrForRequest(w, r, http.StatusUnauthorized, "", "sign in required")
		return nil, false
	}
	return p, true
}

type accessMode int

const (
	accessMember accessMode = iota
	accessAdmin
	accessPublish
	accessApplicants
)

func (h *Handler) access(w http.ResponseWriter, r *http.Request, mode accessMode, verified bool) (*profile.Profile, Access, bool) {
	p, ok := h.signedIn(w, r)
	if !ok {
		return nil, Access{}, false
	}
	orgID := r.PathValue("orgId")
	if !validUUID(orgID) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "organization not found")
		return nil, Access{}, false
	}
	a, err := h.repo.GetAccess(r.Context(), orgID, p.ID)
	if errors.Is(err, ErrNotFound) {
		telemetry.Event(
			r.Context(), "authorization.denied",
			"outcome", "failure",
			"workspace", "employer",
			"reason", "organization_not_found",
			"organizationId", orgID,
			"profileId", p.ID,
		)
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "organization not found")
		return nil, Access{}, false
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return nil, Access{}, false
	}
	allowed := true
	switch mode {
	case accessAdmin:
		allowed = a.CanAdminister()
	case accessPublish:
		allowed = a.CanPublish()
	case accessApplicants:
		allowed = a.CanWorkWithApplicants()
	}
	if !allowed {
		telemetry.Event(
			r.Context(), "authorization.denied",
			"outcome", "failure",
			"workspace", "employer",
			"reason", "insufficient_role",
			"organizationId", orgID,
			"profileId", p.ID,
			"requiredMode", int(mode),
		)
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "insufficient organization role")
		return nil, Access{}, false
	}
	if verified && !a.Verified() {
		telemetry.Event(
			r.Context(), "authorization.denied",
			"outcome", "failure",
			"workspace", "employer",
			"reason", "organization_unverified",
			"organizationId", orgID,
			"profileId", p.ID,
		)
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "verified organization required")
		return nil, Access{}, false
	}
	return p, a, true
}

func decodeJSON(w http.ResponseWriter, r *http.Request, target any) bool {
	if err := decodeStrict(w, r, target); err != nil {
		writeDecodeErr(w, r, err)
		return false
	}
	return true
}

// decodeStrict reads one JSON object with no unknown fields. The NUL and lone
// surrogate escapes PostgreSQL refuses are dropped, so pasted text cannot fail
// the insert. An empty body is io.EOF.
func decodeStrict(w http.ResponseWriter, r *http.Request, target any) error {
	body := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRequestBytes))
	var raw json.RawMessage
	if err := body.Decode(&raw); err != nil {
		return err
	}
	var trailing any
	if err := body.Decode(&trailing); !errors.Is(err, io.EOF) {
		if err == nil {
			err = errors.New("more than one JSON value")
		}
		return err
	}
	storable, err := pgtext.JSONB(raw)
	if err != nil {
		return err
	}
	decoder := json.NewDecoder(bytes.NewReader(storable))
	decoder.DisallowUnknownFields()
	return decoder.Decode(target)
}

func writeDecodeErr(w http.ResponseWriter, r *http.Request, err error) {
	if errors.As(err, new(*http.MaxBytesError)) {
		httputil.WriteErrForRequest(w, r, http.StatusRequestEntityTooLarge, "", "request too large")
		return
	}
	httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid json")
}

func decodeOptionalJSON(w http.ResponseWriter, r *http.Request, target any) bool {
	if r.Body == nil || r.ContentLength == 0 {
		return true
	}
	if err := decodeStrict(w, r, target); err != nil && !errors.Is(err, io.EOF) {
		writeDecodeErr(w, r, err)
		return false
	}
	return true
}

func pagination(r *http.Request) (int, int) {
	return paginationUpTo(r, maxPageSize)
}

// paginationUpTo reads limit (default defaultPageSize, at most max) and offset.
func paginationUpTo(r *http.Request, max int) (int, int) {
	limit := defaultPageSize
	if value, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && value > 0 && value <= max {
		limit = value
	}
	offset := 0
	if value, err := strconv.Atoi(r.URL.Query().Get("offset")); err == nil && value >= 0 {
		offset = value
	}
	return limit, offset
}

func parsePositiveInt64(raw string) int64 {
	value, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || value < 0 {
		return 0
	}
	return value
}

func parseOptionalBool(raw string) (bool, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", "false":
		return false, nil
	case "true":
		return true, nil
	default:
		return false, ErrInvalidMessage
	}
}

func validUUID(value string) bool {
	_, err := database.ParseUUID(value)
	return err == nil
}

func requireUUID(w http.ResponseWriter, r *http.Request, value, notFoundMessage string) bool {
	if validUUID(strings.TrimSpace(value)) {
		return true
	}
	httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", notFoundMessage)
	return false
}

func validHTTPURL(value string) bool {
	parsed, err := url.Parse(value)
	return err == nil && (parsed.Scheme == "https" || parsed.Scheme == "http") && parsed.Hostname() != ""
}

func validEmail(value string) bool {
	if value != strings.TrimSpace(value) || strings.Count(value, "@") != 1 {
		return false
	}
	at := strings.LastIndex(value, "@")
	if at <= 0 || at > 64 || at == len(value)-1 || len(value) > 254 {
		return false
	}
	address, err := netmail.ParseAddress(value)
	if err != nil || address.Address != value {
		return false
	}
	_, ok := normalizeDomain(value[at+1:])
	return ok
}

func writeRepositoryError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, ErrNotFound):
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
	case errors.Is(err, ErrLastOwner):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
	case errors.Is(err, ErrUnverified):
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", err.Error())
	case errors.Is(err, ErrInsufficientRole):
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", err.Error())
	case errors.Is(err, ErrAlreadyVerified):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "Your company is already verified for this domain.")
	case errors.Is(err, ErrInvalidAssignee):
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Choose an owner from your hiring team.")
	case errors.Is(err, ErrInvalidTransition), errors.Is(err, ErrConflict),
		errors.Is(err, ErrIdempotencyConflict), errors.Is(err, ErrJobNotAccepting),
		errors.Is(err, ErrStalePosting):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", err.Error())
	case errors.Is(err, ErrCandidateEmailRequired):
		httputil.WriteErrForRequest(w, r, http.StatusUnprocessableEntity, "", err.Error())
	case errors.Is(err, ErrInvalidPosting), errors.Is(err, ErrInvalidResume),
		errors.Is(err, ErrInvalidInterview),
		errors.Is(err, ErrInvalidAnswers), errors.Is(err, ErrInvalidMessage):
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", err.Error())
	case IsConflict(err):
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "conflict")
	default:
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "request failed")
	}
}
