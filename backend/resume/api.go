// Package resume handles resume parsing, generation, and AI-driven feedback.
package resume

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/access"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/resumefocus"
	"github.com/LinearBits/linear-bits/shared/aispend"
	"github.com/LinearBits/linear-bits/shared/httproute"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/pgtext"
)

const maxResumeTitle = 200
const maxStorageExportRequestBytes = 4 * 1024

// errAINotConfigured: platform AI is reserved for the owner and admins, so a
// member without a connected key has to bring their own.
const errAINotConfigured = "AI is not configured. Add your own AI provider key in Settings → AI to use AI résumé tools."

// Store defines the data access methods required by this domain.
type Store interface {
	ListResumes(ctx context.Context, ownerID string) ([]ResumeSummary, error)
	ListResumeDirectory(ctx context.Context) ([]ResumeDirectoryEntry, error)
	CreateResume(ctx context.Context, ownerID, title, filename, contentType string, rawPDF []byte, rawText string, mapping json.RawMessage, isPublic bool) (*Resume, error)
	GetResume(ctx context.Context, id string) (*Resume, error)
	GetResumeForOwner(ctx context.Context, id, ownerID string) (*Resume, error)
	// UpdateResume refuses with ErrResumeVersionConflict when expectedVersion
	// is set and the stored mapping_version has moved on.
	UpdateResume(ctx context.Context, id, ownerID string, title *string, mapping json.RawMessage, isPublic *bool, expectedVersion *int) (*Resume, bool, error)
	DeleteResume(ctx context.Context, id, ownerID string) (bool, error)
	CreateResumeVariant(ctx context.Context, resumeID, ownerID, label, focus, targetRole, mode string, mapping json.RawMessage, job VariantJob) (*ResumeVariant, error)
	GetResumeVariantExport(ctx context.Context, variantID, ownerID string) (*ResumeVariantExport, error)
	ListResumeVariants(ctx context.Context, resumeID, ownerID string) ([]ResumeVariant, error)
	DeleteResumeVariant(ctx context.Context, resumeID, variantID, ownerID string) (bool, error)
}

type ProfileStore interface {
	GetOpenAIKeyForProfile(ctx context.Context, profileID string) (string, bool, error)
}

type storageUploader interface {
	UploadToActiveStorage(ctx context.Context, profileID, filename, contentType string, data []byte) (jobcontract.StorageUploadResult, error)
}

type resumeIngestionStore interface {
	CreateResumeUpload(
		ctx context.Context,
		ownerID, title, filename, contentType string,
		fileBytes []byte,
		rawText string,
		mapping json.RawMessage,
		isPublic bool,
		parseStatus, parseMode, parseError string,
		diagnostics *ResumeParseDiagnostics,
		chunks []ResumeChunk,
	) (*Resume, error)
	BeginResumeProcessing(
		ctx context.Context,
		id, ownerID string,
		expectedVersion int,
	) (*Resume, bool, error)
	CompleteResumeProcessing(
		ctx context.Context,
		id, ownerID string,
		expectedVersion int,
		rawText string,
		mapping json.RawMessage,
		parseStatus, parseMode, parseError string,
		diagnostics *ResumeParseDiagnostics,
		chunks []ResumeChunk,
	) (*Resume, bool, error)
	// ProposeResumeParse ends a run with a reading for the owner to review
	// (nil when it matches the résumé); the mapping and its version stay put.
	ProposeResumeParse(
		ctx context.Context,
		id, ownerID string,
		rawText, parseStatus, parseError string,
		proposal *ResumeParseProposal,
	) (*Resume, bool, error)
}

// h.repo is asserted to resumeIngestionStore at runtime, so a drifted signature
// would silently disable background processing instead of failing the build.
// This pins the real implementation to the interface at compile time.
var _ resumeIngestionStore = (*Repository)(nil)

// Production always injects *Repository. The handler's optional-store checks
// keep test fakes small; these make a Repository that drops one a build
// failure rather than a fallback (or 501) in production.
var (
	_ resumeSourceStore       = (*Repository)(nil)
	_ resumeTrashStore        = (*Repository)(nil)
	_ deletedResumePurgeStore = (*Repository)(nil)
	_ shareStore              = (*Repository)(nil)
	_ uploadBudgetStore       = (*Repository)(nil)
	_ verifiedPortfolioStore  = (*Repository)(nil)
	_ hostedDraftLeaseStore   = (*Repository)(nil)
)

type resumeSourceStore interface {
	ResumeFileForOwner(ctx context.Context, resumeID, ownerID string) (filename, contentType string, data []byte, ok bool, err error)
}

type resumeChunkStore interface {
	HydrateResumeChunks(ctx context.Context, resumeID string, mapping json.RawMessage, rawText string) ([]ResumeChunk, error)
	SyncResumeChunks(ctx context.Context, resumeID string, chunks []ResumeChunk) error
}

var _ resumeChunkStore = (*Repository)(nil)

// resumeChunkIndexStore upgrades a saved mapping's chunks to provider
// embeddings without changing the résumé's parse status.
type resumeChunkIndexStore interface {
	IndexResumeChunks(ctx context.Context, id, ownerID string, expectedVersion int, chunks []ResumeChunk) (bool, error)
}

var _ resumeChunkIndexStore = (*Repository)(nil)

// Handler serves resume upload, CRUD, customization, and variant routes.
// MappingChangedFunc is notified when a resume mapping is persisted (upload
// processing complete or manual remap). Jobs uses this to invalidate and
// board-score match rows.
type MappingChangedFunc func(ctx context.Context, resumeID, profileID string, mapping json.RawMessage)

type Handler struct {
	repo             Store
	profiles         ProfileStore
	auth             jobcontract.Authenticator
	ai               *resumeopenai.Client
	python           *PythonParserClient
	processor        *resumeBackgroundProcessor
	onMapping        MappingChangedFunc
	engine           jobcontract.EntitlementEngine
	hostedDraftGuard *aispend.AccountGuard
	files            FileStore // media storage for original sources; nil keeps them in the DB only
	skillPrep        SkillPrepProvider
	vectorSync       vectorSyncLimiter
}

func NewHandler(repo Store, profiles ProfileStore, auth jobcontract.Authenticator, ai *resumeopenai.Client) *Handler {
	return &Handler{
		repo: repo, profiles: profiles, auth: auth, ai: ai,
		processor: newResumeBackgroundProcessor(),
	}
}

func (h *Handler) SetPythonParserClient(client *PythonParserClient) {
	h.python = client
}

// SetMappingChangedHook registers a callback invoked after a resume mapping is
// successfully persisted. Safe to call once during service wiring.
func (h *Handler) SetMappingChangedHook(fn MappingChangedFunc) {
	if h == nil {
		return
	}
	h.onMapping = fn
}

func (h *Handler) notifyMappingChanged(ctx context.Context, resumeID, profileID string, mapping json.RawMessage) {
	if h == nil || h.onMapping == nil || resumeID == "" {
		return
	}
	h.onMapping(ctx, resumeID, profileID, mapping)
}

func (h *Handler) Register(mux access.Router) {
	mux.HandleFunc("GET /api/resumes", h.handleListResumes)
	// The upload handlers accept up to maxResumeFileBytes of source file
	// (migration 120) and cap the multipart body themselves, at the ceiling this
	// deployment's extractor allows; the cap declared here only has to stay out
	// of their way.
	uploads := httproute.With(mux, httproute.Timeout(httproute.UploadTimeout), httproute.MaxBody(maxResumeFileBytes+(512<<10)))
	uploads.HandleFunc("POST /api/resumes", h.handleCreateResume)
	mux.HandleFunc("POST /api/resumes/drafts", h.handleCreateResumeDraft)
	uploads.HandleFunc("POST /api/resumes/preview", h.handlePreviewResume)
	mux.HandleFunc("GET /api/resumes/formats", h.handleListResumeFormats)
	mux.HandleFunc("GET /api/resumes/directory", h.handleResumeDirectory)
	mux.HandleFunc("GET /api/resumes/deleted", h.handleListDeletedResumes)
	mux.HandleFunc("GET /api/resumes/ai-route", h.handleGetAIRoute)
	mux.HandleFunc("GET /api/resumes/{id}", h.handleGetResume)
	mux.HandleFunc("POST /api/resumes/{id}/process", h.handleProcessResume)
	mux.HandleFunc("POST /api/resumes/{id}/parse-proposal/accept", h.handleAcceptParseProposal)
	mux.HandleFunc("POST /api/resumes/{id}/parse-proposal/dismiss", h.handleDismissParseProposal)
	mux.HandleFunc("GET /api/resumes/{id}/source", h.handleDownloadResumeSource)
	mux.HandleFunc("GET /api/resumes/{id}/source/layout", h.handleGetResumeSourceLayout)
	mux.HandleFunc("GET /api/resumes/{id}/export", h.handleExportResume)
	mux.HandleFunc("POST /api/resumes/{id}/export-to-storage", h.handleExportResumeToStorage)
	mux.HandleFunc("PUT /api/resumes/{id}", h.handleUpdateResume)
	mux.HandleFunc("DELETE /api/resumes/{id}", h.handleDeleteResume)
	mux.HandleFunc("POST /api/resumes/{id}/restore", h.handleRestoreResume)
	mux.HandleFunc("POST /api/resumes/{id}/customize", h.handleCustomize)
	mux.HandleFunc("POST /api/resumes/{id}/translate", h.handleTranslateResume)
	mux.HandleFunc("GET /api/resumes/{id}/share", h.handleGetResumeShare)
	mux.HandleFunc("PUT /api/resumes/{id}/share", h.handlePutResumeShare)
	mux.HandleFunc(publicResumeRoute, h.handlePublicResume)
	mux.HandleFunc("POST /api/resumes/{id}/rewrite-bullet", h.handleRewriteBullet)
	mux.HandleFunc("POST /api/resumes/{id}/ai/polish", h.handlePolishResume)
	mux.HandleFunc("POST /api/resumes/{id}/ai/edit", h.handleEditResume)
	mux.HandleFunc("POST /api/resumes/{id}/ai/redesign", h.handleRedesignResume)
	mux.HandleFunc("POST /api/resumes/{id}/ai/infer", h.handleInferResume)
	mux.HandleFunc("GET /api/resumes/{id}/history", h.handleListSnapshots)
	mux.HandleFunc("POST /api/resumes/{id}/history", h.handleCreateSnapshot)
	mux.HandleFunc("PATCH /api/resumes/{id}/history/{snapshotID}", h.handleUpdateSnapshot)
	mux.HandleFunc("DELETE /api/resumes/{id}/history/{snapshotID}", h.handleDeleteSnapshot)
	mux.HandleFunc("GET /api/resumes/{id}/vector-status", h.handleGetResumeVectorStatus)
	mux.HandleFunc("POST /api/resumes/{id}/vector-sync", h.handleSyncResumeVectors)
	mux.HandleFunc("GET /api/resumes/{id}/variants", h.handleListVariants)
	mux.HandleFunc("GET /api/resumes/{id}/variants/{variantID}/export", h.handleExportVariant)
	mux.HandleFunc("POST /api/resumes/{id}/variants/{variantID}/export-to-storage", h.handleExportVariantToStorage)
	mux.HandleFunc("DELETE /api/resumes/{id}/variants/{variantID}", h.handleDeleteVariant)
	mux.HandleFunc("POST /api/resumes/{id}/skill-prep", h.handleResumeSkillPrep)
}

type aiUsageRecorder interface {
	RecordAIUsageEvent(ctx context.Context, event jobcontract.AIUsageEvent) error
}

type aiSpecificProviderLookup interface {
	GetAIProviderForProfile(ctx context.Context, profileID, provider string) (jobcontract.AIProviderCredential, bool, error)
}

func (h *Handler) resolveAIFeatureClient(ctx context.Context, profileID, feature, mode string) (*resumeopenai.Client, error) {
	return jobcontract.ResolveAIFeatureClient(ctx, h.profiles, h.ai, profileID, feature, mode)
}

func (h *Handler) resolveAIClient(ctx context.Context, profileID string) (*resumeopenai.Client, error) {
	return h.resolveAIFeatureClient(ctx, profileID, jobcontract.FeatureResume, jobcontract.ModeUser)
}

func (h *Handler) resolveAIClientWithOverride(ctx context.Context, profileID, providerOverride, modelOverride string) (*resumeopenai.Client, error) {
	providerOverride = strings.ToLower(strings.TrimSpace(providerOverride))
	modelOverride = strings.TrimSpace(modelOverride)
	if providerOverride != "" && providerOverride != "default" && h.profiles != nil {
		if lookup, ok := h.profiles.(aiSpecificProviderLookup); ok {
			cred, configured, err := lookup.GetAIProviderForProfile(ctx, profileID, providerOverride)
			if err == nil && configured && strings.TrimSpace(cred.APIKey) != "" {
				model := modelOverride
				if model == "" {
					model = cred.Model
				}
				if client, cErr := resumeopenai.NewClientForProvider(cred.Provider, cred.APIKey, model); cErr == nil && client != nil {
					return client, nil
				}
			}
		}
	}
	client, err := h.resolveAIFeatureClient(ctx, profileID, jobcontract.FeatureResume, jobcontract.ModeUser)
	if err != nil || client == nil {
		return client, err
	}
	if modelOverride != "" {
		client = client.WithModel(modelOverride)
	}
	return client, nil
}

func (h *Handler) loadEmbeddedChunks(ctx context.Context, res *Resume) []ResumeChunk {
	if res == nil {
		return nil
	}
	if cs, ok := h.repo.(resumeChunkStore); ok {
		if chunks, err := cs.HydrateResumeChunks(ctx, res.ID, res.Mapping, res.RawText); err == nil {
			return EnsureLocalChunkEmbeddings(chunks)
		}
	}
	return EnsureLocalChunkEmbeddings(BuildResumeChunks(res.Mapping, res.RawText))
}

func requireSignedIn(p *jobcontract.Profile) (int, string) {
	if p == nil || p.IsAnonymous {
		return http.StatusUnauthorized, "sign in required"
	}
	return 0, ""
}

func sanitizeResumeTitle(title string) string {
	title = strings.TrimSpace(pgtext.Text(title))
	if title == "" {
		return "My Resume"
	}
	if len(title) > maxResumeTitle {
		// Cap by rune count, not bytes, so a multibyte rune (emoji/CJK/accent)
		// is never sliced in half into invalid UTF-8 that Postgres rejects.
		runes := []rune(title)
		if len(runes) > maxResumeTitle {
			runes = runes[:maxResumeTitle]
		}
		title = string(runes)
	}
	return title
}

func (h *Handler) handleListResumes(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	list, err := h.repo.ListResumes(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, list)
}

func (h *Handler) handleResumeDirectory(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	viewer, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	list, err := h.repo.ListResumeDirectory(ctx)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	for i := range list {
		list[i].IsMine = viewer != nil && list[i].OwnerProfileID == viewer.ID
	}
	httputil.WriteJSON(w, http.StatusOK, list)
}

// emptyPublicContact is the fail-closed fallback when a résumé mapping cannot
// be safely redacted — never return the original bytes to non-owners.
var emptyPublicContact = json.RawMessage(`{"contact":{"email":"","phone":"","location":"","links":null}}`)

// redactContactForPublic blanks owner PII (email, phone, location, links) from a
// résumé mapping before it is served to a non-owner viewer. The display name and
// the résumé body (summary/skills/experience/projects/education) are the public
// showcase value and are kept, except sections the owner hid. Parse/marshal
// failures fail closed with stripped contact fields rather than leaking the
// original mapping.
func redactContactForPublic(mapping json.RawMessage) json.RawMessage {
	if len(mapping) == 0 {
		return emptyPublicContact
	}
	var document map[string]json.RawMessage
	if err := json.Unmarshal(mapping, &document); err != nil || document == nil {
		return emptyPublicContact
	}
	resumefocus.KeepPublicSections(document)
	var contact map[string]json.RawMessage
	if rawContact, ok := document["contact"]; ok {
		if err := json.Unmarshal(rawContact, &contact); err != nil {
			document["contact"] = json.RawMessage(`{"email":"","phone":"","location":"","links":null}`)
			redacted, err := json.Marshal(document)
			if err != nil {
				return emptyPublicContact
			}
			return redacted
		}
	}
	if contact == nil {
		contact = make(map[string]json.RawMessage)
	}
	contact["email"] = json.RawMessage(`""`)
	contact["phone"] = json.RawMessage(`""`)
	contact["location"] = json.RawMessage(`""`)
	contact["links"] = json.RawMessage(`null`)
	redactedContact, err := json.Marshal(contact)
	if err != nil {
		return emptyPublicContact
	}
	document["contact"] = redactedContact
	redacted, err := json.Marshal(document)
	if err != nil {
		return emptyPublicContact
	}
	return redacted
}

func (h *Handler) handleGetResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	resume, err := h.repo.GetResume(ctx, id)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if resume.OwnerProfileID != p.ID && !resume.IsPublic {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	// Browse is open to any session; for non-owners strip raw text and redact
	// owner PII from the mapping, keeping only the public showcase (name + body).
	if resume.OwnerProfileID != p.ID {
		resume.RawText = ""
		resume.FileSHA256 = ""
		resume.ParseDiagnostics = nil
		resume.ParseProposal = nil
		resume.Mapping = redactContactForPublic(resume.Mapping)
	}
	httputil.WriteJSON(w, http.StatusOK, resume)
}

func (h *Handler) handleUpdateResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	var body struct {
		Title    *string         `json:"title"`
		Mapping  json.RawMessage `json:"mapping"`
		IsPublic *bool           `json:"isPublic"`
		// ExpectedVersion is the mappingVersion the editor last read; a save
		// from a stale copy is refused instead of overwriting newer edits.
		ExpectedVersion *int `json:"expectedVersion"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid json")
		return
	}
	if body.Title != nil {
		t := sanitizeResumeTitle(*body.Title)
		body.Title = &t
	}
	// When a mapping is supplied, require that it conforms to the Mapping shape
	// (a JSON object of the expected fields) rather than persisting arbitrary
	// JSON straight to the DB. A nil field means "leave mapping unchanged".
	if body.Mapping != nil {
		mapping, ok := storableResumeMapping(body.Mapping)
		if !ok {
			httputil.WriteErr(w, http.StatusBadRequest, "invalid mapping")
			return
		}
		body.Mapping = sanitizeMappingSourceStyle(mapping)
	}
	resume, ok, err := h.repo.UpdateResume(ctx, id, p.ID, body.Title, body.Mapping, body.IsPublic, body.ExpectedVersion)
	if errors.Is(err, ErrResumeVersionConflict) {
		httputil.WriteJSON(w, http.StatusConflict, map[string]string{
			"error": "this résumé changed since you opened it",
			"code":  "resume_version_conflict",
		})
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "save failed")
		return
	}
	if !ok {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	if body.Mapping != nil {
		h.notifyMappingChanged(ctx, resume.ID, p.ID, resume.Mapping)
	}
	// Every mapping save is already in the vector store: Repository.UpdateResume
	// rewrites linear_job.resume_chunks in the same transaction, keeping neural
	// embeddings whose content hash is unchanged and filling local ones. The AI
	// pass below only upgrades new chunks to provider embeddings, in the
	// background and without touching parse_status: a save is not a re-parse
	// (the editor pauses autosave while one runs), and vector-status reports
	// the upgrade.
	if body.Mapping != nil && h.aiIndexingEnabled(r.Context(), p) {
		h.enqueueMappingIndex(resume.ID, p.ID, resume.MappingVersion, resume.Mapping, resume.RawText)
	}
	httputil.WriteJSON(w, http.StatusOK, resume)
}

func (h *Handler) handleDeleteResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	// The file, edits and history stay for the restore window; the purge
	// removes them, and the stored original, once it closes.
	ok, err := h.repo.DeleteResume(ctx, id, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !ok {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{
		"ok":              true,
		"restorableUntil": time.Now().UTC().Add(deletedResumeRetention),
	})
}

// storableResumeMapping validates a mapping a client sent to be saved and
// returns it in a form a jsonb column accepts. Text pasted out of a PDF carries
// NULs, and JSON.stringify writes those, and half an emoji, as escapes Postgres
// refuses, so one such character failed every later save of the résumé.
func storableResumeMapping(mapping json.RawMessage) (json.RawMessage, bool) {
	if !validResumeMapping(mapping) {
		return nil, false
	}
	safe, err := database.JSONBSafe(mapping)
	return safe, err == nil
}

func validResumeMapping(mapping json.RawMessage) bool {
	trimmed := strings.TrimSpace(string(mapping))
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return false
	}
	var m Mapping
	return json.Unmarshal(mapping, &m) == nil && validResumePresentation(m.Presentation)
}

// clampRunes limits s to at most max runes without splitting a multibyte rune.
func clampRunes(s string, max int) string {
	if max <= 0 {
		return ""
	}
	runes := []rune(s)
	if len(runes) <= max {
		return s
	}
	return string(runes[:max])
}

func (h *Handler) handleGetResumeVectorStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	chunks := h.loadEmbeddedChunks(ctx, resume)
	status := BuildResumeVectorStatus(resume.ID, resume.Mapping, resume.RawText, chunks)
	httputil.WriteJSON(w, http.StatusOK, status)
}

func (h *Handler) handleSyncResumeVectors(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if !h.allowVectorSync(p.ID, time.Now()) {
		httputil.WriteErr(w, http.StatusTooManyRequests, "too many vector sync requests; try again later")
		return
	}
	resume, err := h.repo.GetResume(ctx, resumeID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || resume.OwnerProfileID != p.ID {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	chunks := h.embedResumeChunksAuthorized(ctx, p, resume.ID, BuildResumeChunks(resume.Mapping, resume.RawText))
	chunks = EnsureLocalChunkEmbeddings(chunks)
	if is, ok := h.repo.(resumeChunkIndexStore); ok {
		current, err := is.IndexResumeChunks(ctx, resume.ID, p.ID, resume.MappingVersion, chunks)
		if err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "vector sync failed")
			return
		}
		if !current {
			httputil.WriteErr(w, http.StatusConflict, "résumé changed while syncing; sync again")
			return
		}
	} else if cs, ok := h.repo.(resumeChunkStore); ok {
		if err := cs.SyncResumeChunks(ctx, resume.ID, chunks); err != nil {
			httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "vector sync failed")
			return
		}
	}
	httputil.WriteJSON(w, http.StatusOK, BuildResumeVectorStatus(resume.ID, resume.Mapping, resume.RawText, chunks))
}
