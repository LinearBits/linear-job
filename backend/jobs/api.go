// Package jobs exposes the Linear Pad REST API.
package jobs

import (
	"context"
	"encoding/json"
	"sync"
	"sync/atomic"
	"time"

	"net/http"

	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/mail"
	"github.com/LinearBits/linear-bits/shared/ttlcache"

	"github.com/LinearBits/linear-job/access"
	"github.com/LinearBits/linear-job/internal/careersite"
)

const defaultLimit = 30
const maxLimit = 100

// Store is the data-access interface for the jobs domain.
type Store interface {
	GetJob(ctx context.Context, id string) (*JobDetail, error)
	ListJobsForMatch(ctx context.Context, ids []string) ([]JobMatchData, error)
	ListApplications(ctx context.Context, profileID string, limit, offset int, status, search string) (ApplicationsPage, error)
	// Both lookups are owner-scoped and independent of tracker pagination.
	ListApplicationsByIDs(ctx context.Context, profileID string, ids []string) ([]Application, error)
	ListApplicationsByJobIDs(ctx context.Context, profileID string, jobIDs []string) ([]Application, error)
	// ExportApplications reads up to limit applications, newest first, in one
	// statement; status "" means every status.
	ExportApplications(ctx context.Context, profileID, status string, limit int) ([]Application, error)
	ApplicationStats(ctx context.Context, profileID string) (ApplicationCounts, error)
	GetApplication(ctx context.Context, id, profileID string) (*Application, error)
	CreateApplication(ctx context.Context, profileID, jobID, status, jobTitle, jobCompany string) (*Application, bool, error)
	UpdateApplication(ctx context.Context, id, profileID string, upd ApplicationUpdate) (*Application, error)
	DeleteApplication(ctx context.Context, id, profileID string) (bool, error)

	// Assisted auto-apply: vault, answers, cover letters, preferences,
	// review decisions, credits, notifications, kit + submit.
	GetApplicantProfile(ctx context.Context, profileID string) (*ApplicantProfile, error)
	UpsertApplicantProfile(ctx context.Context, profileID string, in ApplicantProfile) (ApplicantProfile, error)
	ListAnswers(ctx context.Context, profileID string) ([]Answer, error)
	PageAnswers(ctx context.Context, profileID, category, search string, limit, offset int, favoriteIDs []string) (AnswersPage, error)
	CreateAnswer(ctx context.Context, profileID, category, question, answer string, isDefault bool) (Answer, error)
	UpdateAnswer(ctx context.Context, id, profileID string, category, question, answer *string, isDefault *bool) (*Answer, error)
	DeleteAnswer(ctx context.Context, id, profileID string) (bool, error)
	ListCoverLetters(ctx context.Context, profileID string) ([]CoverLetter, error)
	PageCoverLetters(ctx context.Context, profileID, search string, limit, offset int) ([]CoverLetter, error)
	GetCoverLetter(ctx context.Context, id, profileID string) (*CoverLetter, error)
	CreateCoverLetter(ctx context.Context, profileID string, jobID *string, title, jobTitle, jobCompany, body, tone, source, model string) (CoverLetter, error)
	UpdateCoverLetter(ctx context.Context, id, profileID string, title, body, tone *string) (*CoverLetter, error)
	DeleteCoverLetter(ctx context.Context, id, profileID string) (bool, error)
	GetApplyPreferences(ctx context.Context, profileID string) (ApplyPreferences, error)
	UpsertApplyPreferences(ctx context.Context, profileID string, in ApplyPreferences) (ApplyPreferences, error)
	ListReviewedJobIDs(ctx context.Context, profileID string) (map[string]bool, error)
	RecordReviewDecision(ctx context.Context, profileID, jobID, decision, reason string) error
	GetCreditBalance(ctx context.Context, profileID string, initialGrant int) (int, error)
	AdjustCredits(ctx context.Context, profileID string, delta int, reason, refID string, initialGrant int) (balance int, ok bool, err error)
	ListCreditLedger(ctx context.Context, profileID string) ([]CreditLedgerEntry, error)
	CreateNotification(ctx context.Context, profileID, kind, title, body string, jobID, applicationID *string) (Notification, error)
	ListNotifications(ctx context.Context, profileID string, filter NotificationFilter) (NotificationsPage, error)
	MarkNotificationRead(ctx context.Context, id int64, profileID string) (bool, error)
	MarkAllNotificationsRead(ctx context.Context, profileID string) error
	// CountEmailAppliesInWindow returns how many email applies actually went out
	// for a profile in the last windowHours, so pacing can enforce a real
	// per-day send cap across passes and restarts.
	CountEmailAppliesInWindow(ctx context.Context, profileID string, windowHours int) (int, error)
	SetApplicationKit(ctx context.Context, id, profileID string, coverLetterID *string, answersSnapshot json.RawMessage) (bool, error)
	// SubmitApplication atomically claims a 'saved' application as 'applied'.
	// ok=false means it was not in 'saved' state (already applied / advanced /
	// concurrently claimed) — the caller must not spend a credit in that case.
	SubmitApplication(ctx context.Context, id, profileID, applyMethod string) (bool, error)
	// RevertApplicationApply rolls a just-claimed application back to 'saved'
	// when the credit charge or email send that followed the claim failed.
	RevertApplicationApply(ctx context.Context, id, profileID, applyMethod string) (bool, error)
	PrepareEmailApply(ctx context.Context, in EmailApplyPrepare) (EmailApplyPrepareResult, error)
	ClaimEmailApply(ctx context.Context) (*EmailApplyOperation, error)
	MarkEmailApplySent(ctx context.Context, op EmailApplyOperation, providerID string) (bool, error)
	RescheduleEmailApply(ctx context.Context, op EmailApplyOperation, next time.Time, deliveryErr string) (bool, error)
	QuarantineEmailApply(ctx context.Context, op EmailApplyOperation, reason string) (bool, error)
	CompleteEmailApply(ctx context.Context, op EmailApplyOperation) (bool, error)
	ListEmailApplyReviews(ctx context.Context, profileID string, beforeAt *time.Time, beforeID string, limit int) ([]EmailApplyReview, error)
	ResolveEmailApply(ctx context.Context, in EmailApplyResolutionInput) (EmailApplyResolutionResult, error)
	// GrantMonthlyCredits tops a profile's balance up to its plan allotment for
	// one billing cycle, idempotently keyed by periodRef. granted=false means
	// the cycle was already granted (a no-op).
	GrantMonthlyCredits(ctx context.Context, profileID string, allotment int, periodRef string) (granted bool, err error)

	EnableApplyInbox(ctx context.Context, profileID, domain string) (ApplicantProfile, error)
	GetApplicantProfileByInboxLocal(ctx context.Context, localPart string) (*ApplicantProfile, error)
	SetJobApplyEmail(ctx context.Context, jobID, applyEmail string) error
	GetJobApplyEmail(ctx context.Context, jobID string) (stored, applyURL string, err error)
	TryRecordResendWebhookEvent(ctx context.Context, eventID, eventType string) (bool, error)
	SearchEmailThreads(ctx context.Context, profileID, q string, limit, offset int32) ([]EmailThread, int, error)
	SearchEmailMessages(ctx context.Context, profileID, q, label string, limit, offset int32) ([]EmailMessage, error)
	GetEmailThread(ctx context.Context, threadID, profileID string) (*EmailThread, error)
	ListEmailMessages(ctx context.Context, threadID, profileID string) ([]EmailMessage, error)
	AppendEmailMessage(ctx context.Context, profileID string, applicationID, jobID *string, counterpart, subject, direction, providerID, from string, to []string, bodyText, bodyHTML string, raw json.RawMessage) (EmailThread, EmailMessage, error)
	AppendEmailMessageToThread(ctx context.Context, threadID, profileID, subject, direction, providerID, from string, to []string, bodyText, bodyHTML string, raw json.RawMessage) (EmailMessage, error)
	MarkEmailThreadRead(ctx context.Context, threadID, profileID string) (int, error)
	MarkAllEmailMessagesRead(ctx context.Context, profileID string) (int, error)
	CountEmailUnread(ctx context.Context, profileID string) (int, error)
	UpsertInterviewEvent(ctx context.Context, in InterviewEventInput) (InterviewEvent, error)
	ListInterviewEvents(ctx context.Context, profileID string, includeClosed bool) ([]InterviewEvent, error)
	SetInterviewEventStatus(ctx context.Context, id, profileID, status string) (*InterviewEvent, error)
	ScheduleInterviewEvent(ctx context.Context, id, profileID string, slot InterviewSchedule) (*InterviewEvent, error)
	ListUpcomingInterviewEvents(ctx context.Context, horizon time.Time) ([]InterviewEvent, error)
	ListStaleInterviewActions(ctx context.Context, cutoff time.Time) ([]InterviewEvent, error)
	ClaimInterviewReminder(ctx context.Context, eventID, reminderKey string) (bool, error)
}

// AIKeyStore exposes per-profile BYOK OpenAI key lookup (implemented by the
// profile repository) so cover-letter/why-it-fits generation can reuse a
// user's own key before falling back to the server-configured client.
type AIKeyStore interface {
	GetOpenAIKeyForProfile(ctx context.Context, profileID string) (string, bool, error)
}

type aiUsageRecorder interface {
	RecordAIUsageEvent(ctx context.Context, event jobcontract.AIUsageEvent) error
}

const (
	FeatureResume  = "resume"
	FeatureWriting = "writing"
	FeatureApply   = "apply"
)

type extensionResumeUploader interface {
	ExtensionUploadResume(w http.ResponseWriter, r *http.Request, profileID string)
}

// Handler holds the HTTP handlers for the jobs domain.
type Handler struct {
	repo                Store
	stores              atomic.Pointer[handlerStores]
	auth                jobcontract.Authenticator
	resumes             ResumeSource
	resumeUploader      extensionResumeUploader
	profiles            AIKeyStore
	ai                  *resumeopenai.Client
	hostedCoverLetters  HostedCoverLetterPilot
	mail                *mail.Service
	engine              jobcontract.EntitlementEngine
	applyInboxMXHealthy func(context.Context, string) bool
	atsHealthCache      *ttlCache[[]ATSProviderHealth]
	auditor             AdminAuditor
	connectorAudience   func(context.Context, *jobcontract.Profile) bool
	mcpFlags            jobcontract.FeatureGate
	mcpProvider         jobcontract.MCPProvider
	skillPrep           SkillPrepLookup
	files               jobcontract.FileStore
	hostManagedMCP      bool
	boards              companyBoardReader

	bgMu              sync.Mutex
	bg                *handlerBackgroundTasks
	ext               extensionRuntime
	shareGate         openingShareGate
	enrichment        *resumeEnrichmentRegistry
	autoTailor        *autoTailorGate
	pacing            *aiApplyPacingCache
	passwordReveals   *passwordRevealLimiter
	companyLogos      urlPreviewLimiter
	urlPreviews       *urlPreviewLimiter
	urlPreviewClient  *http.Client
	offerShareViewsMu sync.Mutex
	offerShareViews   *ttlcache.TTLCache[string, struct{}]
}

func (h *Handler) setRepo(repo Store) {
	if h == nil {
		return
	}
	h.repo = repo
	h.stores.Store(newHandlerStores(repo))
}

func (h *Handler) SetResumeUploader(u extensionResumeUploader) {
	if h != nil {
		h.resumeUploader = u
	}
}

func (h *Handler) SetMCPFlags(flags jobcontract.FeatureGate) { h.mcpFlags = flags }

func (h *Handler) SetMCPProvider(provider jobcontract.MCPProvider) { h.mcpProvider = provider }

func (h *Handler) SetHostManagedMCP(managed bool) { h.hostManagedMCP = managed }

func (h *Handler) mcpEnabled(ctx context.Context, key jobcontract.FeatureFlagKey) bool {
	return jobcontract.FlagEnabled(ctx, h.mcpFlags, key)
}

// SetConnectorAudience sets who connected apps and linked Telegram chats may
// act for; the hub supplies its preview rule. Unset, any member in good
// standing may.
func (h *Handler) SetConnectorAudience(allowed func(context.Context, *jobcontract.Profile) bool) {
	if h != nil {
		h.connectorAudience = allowed
	}
}

// connectorAllowed reports whether an MCP call or a Telegram action may run
// for p. It is asked on every call, so suspending an account or closing the
// preview takes effect without revoking tokens or unlinking chats.
func (h *Handler) connectorAllowed(ctx context.Context, p *jobcontract.Profile) bool {
	if p == nil || p.IsAnonymous || p.IsSuspended() {
		return false
	}
	return h.connectorAudience == nil || h.connectorAudience(ctx, p)
}

func NewHandler(repo Store, auth jobcontract.Authenticator, resumes ResumeSource, profiles AIKeyStore, ai *resumeopenai.Client, mailSvc *mail.Service) *Handler {
	mxCache := &applyInboxMXCache{lookup: defaultApplyInboxMXHealthy}
	h := &Handler{
		repo: repo, auth: auth, resumes: resumes, profiles: profiles, ai: ai, mail: mailSvc,
		applyInboxMXHealthy: mxCache.check,
		atsHealthCache:      newTTLCache[[]ATSProviderHealth](atsHealthTTL, 1),
		bg:                  newHandlerBackgroundTasks(),
		boards:              careersite.NewReader(nil),
		enrichment:          newResumeEnrichmentRegistry(),
		autoTailor:          newAutoTailorGate(),
		pacing:              newAIApplyPacingCache(),
		passwordReveals:     newPasswordRevealLimiter(),
	}
	h.ext.pairingLimiter = newPairingRedeemLimiter(pairingRedeemLimit, pairingLimitWindow, pairingRedeemKeyCap, pairingRedeemFailureBudget)
	h.stores.Store(newHandlerStores(repo))
	return h
}

// ResolveAIFeatureClient resolves the AI client for a given feature ('resume', 'writing', 'apply').
// Members bring their own key; only staff (owner and admins) fall back to the platform client.
func ResolveAIFeatureClient(
	ctx context.Context,
	profiles any,
	fallback *resumeopenai.Client,
	profileID string,
	feature string,
) (*resumeopenai.Client, error) {
	return jobcontract.ResolveAIFeatureClient(ctx, profiles, fallback, profileID, feature)
}

func (h *Handler) resolveAIFeatureClient(ctx context.Context, profileID, feature string) (*resumeopenai.Client, error) {
	return ResolveAIFeatureClient(ctx, h.profiles, h.ai, profileID, feature)
}

// Register mounts the jobs product routes, including its scoped extension API.
func (h *Handler) Register(mux access.Router) {
	mux.HandleFunc("POST /api/extension/v1/tokens", h.handleCreateExtensionToken)
	mux.HandleFunc("GET /api/extension/v1/tokens", h.handleListExtensionTokens)
	mux.HandleFunc("DELETE /api/extension/v1/tokens/{id}", h.handleRevokeExtensionToken)
	mux.HandleFunc("GET /api/extension/v1/bootstrap", h.handleExtensionBootstrap)
	mux.HandleFunc("POST /api/extension/v1/applications/status", h.handleExtensionApplicationStatus)
	mux.HandleFunc("POST /api/extension/v1/applications/batch-status", h.handleExtensionBatchStatus)
	mux.HandleFunc("PUT /api/extension/v1/applications/by-url", h.handleUpsertExtensionApplication)
	mux.HandleFunc("GET /api/extension/v1/applications", h.handleExtensionListApplications)
	mux.HandleFunc("PATCH /api/extension/v1/applications/{id}", h.handleExtensionPatchApplication)
	mux.HandleFunc("POST /api/extension/v1/catalog/match", h.handleExtensionCatalogMatch)
	mux.HandleFunc("GET /api/extension/v1/resumes", h.handleExtensionListResumes)
	resumeUploads := httproute.With(mux, httproute.Timeout(httproute.UploadTimeout), httproute.MaxBody((25<<20)+(512<<10)))
	resumeUploads.HandleFunc("POST /api/extension/v1/resumes", h.handleExtensionUploadResume)
	mux.HandleFunc("PUT /api/extension/v1/resumes/active", h.handleExtensionSetActiveResume)
	mux.HandleFunc("POST /api/extension/v1/resumes/recommend", h.handleExtensionRecommendResumes)
	mux.HandleFunc("GET /api/extension/v1/resumes/{id}/file", h.handleExtensionDownloadResume)
	mux.HandleFunc("POST /api/extension/v1/ats-score", h.handleExtensionATSScore)
	mux.HandleFunc("GET /api/extension/v1/cover-letters", h.handleExtensionListCoverLetters)
	mux.HandleFunc("POST /api/extension/v1/cover-letters/generate", h.handleExtensionGenerateCoverLetter)
	mux.HandleFunc("POST /api/extension/v1/answers", h.handleExtensionCreateAnswer)
	mux.HandleFunc("POST /api/extension/v1/answers/suggest", h.handleExtensionSuggestAnswer)
	mux.HandleFunc("GET /api/extension/v1/intel", h.handleExtensionIntel)
	mux.HandleFunc("GET /api/extension/v1/contacts", h.handleExtensionListContacts)
	mux.HandleFunc("POST /api/extension/v1/contacts", h.handleExtensionCreateContact)
	mux.HandleFunc("POST /api/extension/v1/contacts/{id}/outreach", h.handleExtensionContactOutreach)
	mux.HandleFunc("GET /api/extension/v1/network/overview", h.handleExtensionNetworkOverview)
	mux.HandleFunc("GET /api/extension/v1/follow-ups", h.handleExtensionListFollowUps)
	mux.HandleFunc("GET /api/extension/v1/follow-ups/history", h.handleExtensionListFollowUpHistory)
	mux.HandleFunc("POST /api/extension/v1/follow-ups/act", h.handleExtensionFollowUpAction)
	mux.HandleFunc("GET /api/extension/v1/daily-plan", h.handleExtensionDailyBattlePlan)
	mux.HandleFunc("POST /api/extension/v1/fast-track/playbook", h.handleExtensionRoleFastTrackPlaybook)
	mux.HandleFunc("PUT /api/extension/v1/goal", h.handleExtensionPutWeeklyGoal)
	mux.HandleFunc("PATCH /api/extension/v1/excluded-companies", h.handleExtensionPatchExcludedCompanies)
	mux.HandleFunc("GET /api/extension/v1/inbox/summary", h.handleExtensionInboxSummary)
	mux.HandleFunc("GET /api/extension/v1/inbox/threads", h.handleExtensionListInboxThreads)
	mux.HandleFunc("GET /api/extension/v1/inbox/threads/{id}", h.handleExtensionGetInboxThread)
	mux.HandleFunc("POST /api/extension/v1/inbox/threads/{id}/read", h.handleExtensionMarkInboxThreadRead)
	mux.HandleFunc("GET /api/extension/v1/credentials", h.handleExtensionCredentials)
	mux.HandleFunc("POST /api/extension/v1/credentials/reveal", h.handleExtensionRevealCredential)
	mux.HandleFunc("POST /api/extension/v1/accounts", h.handleExtensionCreateSiteAccount)

	mux.HandleFunc("POST /api/jobs/ats-score", h.handleATSScore)
	mux.HandleFunc("POST /api/jobs/resumes/recommend", h.handleRecommendResumes)
	mux.HandleFunc("GET /api/jobs/contacts", h.handleListContacts)
	mux.HandleFunc("POST /api/jobs/contacts", h.handleCreateContact)
	mux.HandleFunc("PATCH /api/jobs/contacts/{id}", h.handleUpdateContact)
	mux.HandleFunc("DELETE /api/jobs/contacts/{id}", h.handleDeleteContact)
	mux.HandleFunc("POST /api/jobs/contacts/{id}/touches", h.handleCreateContactTouch)
	mux.HandleFunc("POST /api/jobs/applications/{id}/contacts", h.handleApplicationContacts)
	mux.HandleFunc("GET /api/jobs/follow-ups", h.handleListFollowUps)
	mux.HandleFunc("GET /api/jobs/follow-ups/history", h.handleListFollowUpHistory)
	mux.HandleFunc("GET /api/jobs/pipeline/policy", h.handlePipelinePolicy)
	mux.HandleFunc("PUT /api/jobs/pipeline/policy", h.handlePipelinePolicy)
	mux.HandleFunc("POST /api/jobs/applications/{id}/review", h.handleReviewTentative)
	mux.HandleFunc("GET /api/jobs/postings/{id}", h.handleGetPosting)
	mux.HandleFunc("GET /api/jobs/applications", h.handleListApplications)
	mux.HandleFunc("GET /api/jobs/applications/resume-stats", h.handleResumeApplicationStats)
	mux.HandleFunc("GET /api/jobs/applications/sent-dates", h.handleListSentDates)
	mux.HandleFunc("GET /api/jobs/applications/{id}", h.handleGetApplication)
	mux.HandleFunc("GET /api/jobs/applications/{id}/portal", h.handleApplicationPortal)
	mux.HandleFunc("POST /api/jobs/applications/{id}/accept-offer", h.handleAcceptOffer)
	mux.HandleFunc("POST /api/jobs/applications", h.handleCreateApplication)
	mux.HandleFunc("POST /api/jobs/applications/manual", h.handleCreateManualApplication)
	mux.HandleFunc("PUT /api/jobs/applications/by-url", h.handleUpsertApplicationByURL)
	mux.HandleFunc("PATCH /api/jobs/applications/{id}", h.handleUpdateApplication)
	mux.HandleFunc("DELETE /api/jobs/applications/{id}", h.handleDeleteApplication)

	// Assisted auto-apply surface.
	mux.HandleFunc("GET /api/jobs/applicant-profile", h.handleGetApplicantProfile)
	mux.HandleFunc("PUT /api/jobs/applicant-profile", h.handlePutApplicantProfile)
	mux.HandleFunc("POST /api/jobs/applicant-profile/import", h.handleImportApplicantProfile)
	mux.HandleFunc("GET /api/jobs/applicant-profile/photo", h.handleGetApplicantPhoto)
	mux.HandleFunc("PUT /api/jobs/applicant-profile/photo", h.handlePutApplicantPhoto)
	mux.HandleFunc("DELETE /api/jobs/applicant-profile/photo", h.handleDeleteApplicantPhoto)
	mux.HandleFunc("GET /api/jobs/answers", h.handleListAnswers)
	mux.HandleFunc("POST /api/jobs/answers", h.handleCreateAnswer)
	mux.HandleFunc("PATCH /api/jobs/answers/{id}", h.handleUpdateAnswer)
	mux.HandleFunc("DELETE /api/jobs/answers/{id}", h.handleDeleteAnswer)
	mux.HandleFunc("POST /api/jobs/answers/suggest", h.handleSuggestAnswer)
	mux.HandleFunc("POST /api/jobs/answers/enrich-from-resume", h.handleEnrichAnswersFromResume)
	mux.HandleFunc("GET /api/jobs/enrichment-summary", h.handleGetEnrichmentSummary)
	mux.HandleFunc("GET /api/jobs/cover-letters", h.handleListCoverLetters)
	mux.HandleFunc("POST /api/jobs/cover-letters", h.handleCreateCoverLetter)
	mux.HandleFunc("POST /api/jobs/cover-letters/generate", h.handleGenerateCoverLetter)
	mux.HandleFunc("GET /api/jobs/kits", h.handleListKits)
	mux.HandleFunc("GET /api/jobs/mail/export", h.handleExportMail)
	// Connected apps: the MCP server and its OAuth 2.1 authorization server.
	// When embedded in LinearBits host with HostManagedMCP, the host owns these routes.
	if !h.hostManagedMCP {
		mux.HandleFunc(routeProtectedResource, h.handleProtectedResourceMetadata)
		mux.HandleFunc(routeProtectedResourceMCP, h.handleProtectedResourceMetadata)
		mux.HandleFunc(routeAuthorizationServer, h.handleAuthorizationServerMetadata)
		mux.HandleFunc(routeOAuthRegister, h.handleOAuthRegister)
		mux.HandleFunc(routeOAuthToken, h.handleOAuthToken)
		mux.HandleFunc(routeOAuthRevoke, h.handleOAuthRevoke)
		mux.HandleFunc("GET /api/mcp/oauth/clients/{id}", h.handleOAuthClientInfo)
		mux.HandleFunc("POST /api/mcp/oauth/authorize", h.handleOAuthAuthorize)
		mux.HandleFunc(routeMCP, h.handleMCP)
		mux.HandleFunc("GET /api/mcp/connected-apps", h.handleListConnectedApps)
		mux.HandleFunc("DELETE /api/mcp/connected-apps/{id}", h.handleRevokeConnectedApp)
	}
	mux.HandleFunc("GET /api/jobs/setup-status", h.handleSetupStatus)
	mux.HandleFunc("GET /api/jobs/telegram", h.handleGetTelegram)
	mux.HandleFunc("POST /api/jobs/telegram/link-code", h.handleTelegramLinkCode)
	mux.HandleFunc("PATCH /api/jobs/telegram", h.handlePatchTelegram)
	mux.HandleFunc("DELETE /api/jobs/telegram", h.handleDeleteTelegram)
	mux.HandleFunc(routeTelegramWebhook, h.handleTelegramWebhook)
	mux.HandleFunc("GET /api/jobs/roles", h.handleListRoles)
	mux.HandleFunc("POST /api/jobs/roles", h.handleCreateRole)
	mux.HandleFunc("PATCH /api/jobs/roles/{id}", h.handleUpdateRole)
	mux.HandleFunc("DELETE /api/jobs/roles/{id}", h.handleDeleteRole)
	mux.HandleFunc("POST /api/jobs/kits", h.handleCreateKit)
	mux.HandleFunc("GET /api/jobs/kits/{id}", h.handleGetKit)
	mux.HandleFunc("POST /api/jobs/applications/{id}/follow-up-draft", h.handleDraftFollowUp)
	mux.HandleFunc("POST /api/jobs/cover-letters/refine", h.handleRefineCoverLetter)
	mux.HandleFunc("PATCH /api/jobs/cover-letters/{id}", h.handleUpdateCoverLetter)
	mux.HandleFunc("DELETE /api/jobs/cover-letters/{id}", h.handleDeleteCoverLetter)
	mux.HandleFunc("GET /api/jobs/apply-preferences", h.handleGetApplyPreferences)
	mux.HandleFunc("PUT /api/jobs/apply-preferences", h.handlePutApplyPreferences)
	mux.HandleFunc("PUT /api/jobs/goal", h.handlePutWeeklyGoal)
	mux.HandleFunc("PUT /api/jobs/resumes/active", h.handleSetActiveResume)
	mux.HandleFunc("GET /api/jobs/credits", h.handleGetCredits)
	mux.HandleFunc("GET /api/jobs/access", h.handleFeatureAccess)
	mux.HandleFunc("GET /api/jobs/inbox", h.handleListInbox)
	mux.HandleFunc("POST /api/jobs/inbox/{id}/read", h.handleMarkInboxRead)
	mux.HandleFunc("POST /api/jobs/inbox/read-all", h.handleMarkAllInboxRead)
	mux.HandleFunc("POST /api/jobs/applications/{id}/kit", h.handleBuildKit)
	mux.HandleFunc("POST /api/jobs/applications/{id}/submit", h.handleSubmitApplication)
	mux.HandleFunc("POST /api/jobs/applications/{id}/apply-by-email", h.handleApplyByEmail)
	mux.HandleFunc("GET /api/jobs/email-apply-operations/review", h.handleListEmailApplyReviews)
	mux.HandleFunc("POST /api/jobs/email-apply-operations/{id}/resolve", h.handleResolveEmailApply)
	mux.HandleFunc("POST /api/jobs/apply-inbox/enable", h.handleProvisionApplyInbox)
	mux.HandleFunc("GET /api/jobs/apply-inbox/health", h.handleApplyInboxHealth)
	mux.HandleFunc("GET /api/jobs/mail/threads", h.handleListMailThreads)
	mux.HandleFunc("GET /api/jobs/mail/threads/{id}", h.handleGetMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/reply", h.handleReplyMailThread)
	mux.HandleFunc("POST /api/jobs/mail/send", h.handleSendMail)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/read", h.handleMarkMailThreadRead)
	mux.HandleFunc("POST /api/jobs/mail/read-all", h.handleMarkAllMailRead)
	mux.HandleFunc("GET /api/jobs/mail/messages", h.handleSearchMailMessages)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/archive", h.handleArchiveMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/delete", h.handleDeleteMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/restore", h.handleRestoreMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/link", h.handleLinkMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/label", h.handleLabelMailThread)
	mux.HandleFunc("POST /api/jobs/mail/messages/{id}/forward", h.handleForwardMailMessage)
	mux.HandleFunc("GET /api/jobs/mail/forwarding", h.handleGetMailForwarding)
	mux.HandleFunc("PUT /api/jobs/mail/forwarding", h.handlePutMailForwarding)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/star", h.handleStarMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/snooze", h.handleSnoozeMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/unread", h.handleUnreadMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/{id}/purge", h.handlePurgeMailThread)
	mux.HandleFunc("POST /api/jobs/mail/threads/bulk", h.handleBulkMailThreads)
	mux.HandleFunc("GET /api/jobs/mail/counts", h.handleMailCounts)
	mux.HandleFunc("GET /api/jobs/mail/applications", h.handleMailApplications)
	mux.HandleFunc("GET /api/jobs/mail/signature", h.handleGetMailSignature)
	mux.HandleFunc("PUT /api/jobs/mail/signature", h.handlePutMailSignature)
	mux.HandleFunc("GET /api/jobs/interview-events", h.handleListInterviewEvents)
	mux.HandleFunc("POST /api/jobs/interview-events/{id}/{action}", h.handleInterviewEventAction)
	mux.HandleFunc("GET /api/jobs/admin/autoapply-stats", h.handleAutoApplyAdminStats)
	mux.HandleFunc("GET /api/jobs/ai-apply", h.handleAIApplyOverview)
	mux.HandleFunc("GET /api/jobs/ai-apply/activity", h.handleAIApplyActivity)
	mux.HandleFunc("GET /api/jobs/ai-apply/active", h.handleAIApplyActive)
	mux.HandleFunc("GET /api/jobs/ai-apply/active-applications", h.handleAIApplyOpenApplications)
	mux.HandleFunc("GET /api/jobs/ai-apply/history", h.handleAIApplyHistory)
	mux.HandleFunc("GET /api/jobs/ai-apply/search", h.handleAIApplySearch)
	mux.HandleFunc("PUT /api/jobs/ai-apply/settings", h.handlePutAIApplySettings)
	mux.HandleFunc("GET /api/jobs/portal-identity", h.handleGetPortalIdentity)
	mux.HandleFunc("PUT /api/jobs/ai-apply/credentials", h.handlePutAIApplyCredentials)
	mux.HandleFunc("GET /api/jobs/ai-apply/credentials/password", h.handleRevealAIApplyDefaultPassword)
	mux.HandleFunc("POST /api/jobs/ai-apply/accounts", h.handleCreateSiteAccount)
	mux.HandleFunc("GET /api/jobs/ai-apply/accounts/{id}/password", h.handleRevealSiteAccountPassword)
	mux.HandleFunc("PATCH /api/jobs/ai-apply/accounts/{id}", h.handleUpdateSiteAccount)
	mux.HandleFunc("DELETE /api/jobs/ai-apply/accounts/{id}", h.handleDeleteSiteAccount)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs", h.handleQueueAIApply)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/{id}/cancel", h.handleCancelAIApplyRun)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/{id}/retry", h.handleRetryAIApplyRun)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/{id}/complete", h.handleCompleteAIApplyRun)
	mux.HandleFunc("GET /api/jobs/ai-apply/runs/{id}/answers", h.handleAIApplyRunAnswers)
	mux.HandleFunc("POST /api/jobs/ai-apply/runs/{id}/answers/review", h.handleReviewAIApplyRunAnswers)
	mux.HandleFunc("POST /api/jobs/ai-apply/preflight", h.handleAIApplyPreflight)
	mux.HandleFunc("POST /api/jobs/ai-apply/simulate", h.handleAIApplySimulate)
	mux.HandleFunc("GET /api/jobs/ai-apply/runs/{id}/proof", h.handleAIApplySubmissionProof)
	mux.HandleFunc("GET /api/jobs/answers/requests", h.handleListAnswerRequests)
	mux.HandleFunc("POST /api/jobs/answers/requests/answer", h.handleAnswerAnswerRequest)
	mux.HandleFunc("POST /api/jobs/answers/requests/dismiss", h.handleDismissAnswerRequest)
	mux.HandleFunc("GET /api/jobs/rejection-patterns", h.handleListRejectionPatterns)
	mux.HandleFunc("POST /api/jobs/rejection-patterns", h.handleAddRejectionPattern)
	mux.HandleFunc("POST /api/jobs/rejection-patterns/remove", h.handleRemoveRejectionPattern)
	mux.HandleFunc("GET /api/jobs/mock-interviews", h.handleListMockInterviews)
	mux.HandleFunc("POST /api/jobs/mock-interviews", h.handleCreateMockInterview)
	mux.HandleFunc("GET /api/jobs/mock-interviews/{id}", h.handleGetMockInterview)
	mux.HandleFunc("DELETE /api/jobs/mock-interviews/{id}", h.handleDeleteMockInterview)
	mux.HandleFunc("POST /api/jobs/mock-interviews/{id}/turns/{position}/answer", h.handleAnswerMockInterview)
	mux.HandleFunc("GET /api/extension/v1/ai-apply/status", h.handleRunnerStatus)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/import-and-queue", h.handleExtensionImportAndQueueAIApply)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/claim", h.handleRunnerClaim)
	mux.HandleFunc("GET /api/extension/v1/ai-apply/runs/{id}/resume", h.handleRunnerResume)
	mux.HandleFunc("GET /api/extension/v1/ai-apply/runs/{id}/photo", h.handleRunnerPhoto)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/runs/{id}/answers", h.handleRunnerAnswers)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/runs/{id}/account", h.handleRunnerAccount)
	mux.HandleFunc("GET /api/extension/v1/ai-apply/runs/{id}/verification", h.handleRunnerVerification)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/runs/{id}/events", h.handleRunnerEvent)
	mux.HandleFunc("POST /api/extension/v1/ai-apply/runs/{id}/finish", h.handleRunnerFinish)
	h.registerPersonalFeatureRoutes(mux)
	h.registerCommercialFeatureRoutes(mux)
	h.registerAdminOps(mux)
	h.registerWorkSearchRoutes(mux)
	h.registerDeviceNoteRoutes(mux)
	h.registerCompanyOpeningRoutes(mux)
	h.registerAIApplyControlRoutes(mux)
	h.registerNextLevelRoutes(mux)
	h.registerElasticModules(mux)
}
