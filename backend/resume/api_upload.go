package resume

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/LinearBits/linear-bits/shared/resumeread"

	learnresume "github.com/LinearBits/linear-bits/shared/resumekit"
)

type resumeUploadForm struct {
	filename    string
	contentType string
	title       string
	isPublic    bool
	data        []byte
}

// parseResumeUploadForm reads the multipart upload. ceiling is the size this
// request may accept, which depends on whether the hardened extractor is
// reachable, and pythonAvailable widens the accepted format list to match.
func parseResumeUploadForm(
	w http.ResponseWriter, r *http.Request, ceiling int64, pythonAvailable bool,
) (*resumeUploadForm, bool) {
	tooLarge := "resume files must be " + formatFileSizeLimit(ceiling) + " or smaller"
	r.Body = http.MaxBytesReader(w, r.Body, ceiling+(512<<10))
	if err := r.ParseMultipartForm(256 << 10); err != nil { //nolint:gosec // G120: r.Body is wrapped in http.MaxBytesReader above.
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeResumeExtractionErr(w, extractionOutcome{
				Status: http.StatusRequestEntityTooLarge, Code: "file_too_large", Message: tooLarge,
			})
			return nil, false
		}
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid multipart form")
		return nil, false
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll() //nolint:errcheck
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "missing file field")
		return nil, false
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, ceiling+1))
	if err != nil {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "read failed")
		return nil, false
	}
	if int64(len(data)) > ceiling {
		writeResumeExtractionErr(w, extractionOutcome{
			Status: http.StatusRequestEntityTooLarge, Code: "file_too_large", Message: tooLarge,
		})
		return nil, false
	}

	filename := ""
	contentType := ""
	if header != nil {
		// Stored as text: a crafted client can send a name Postgres refuses.
		filename = pgtext.Text(filepath.Base(strings.TrimSpace(header.Filename)))
		contentType = header.Header.Get("Content-Type")
	}
	contentType, err = NormalizeResumeUploadType(filename, contentType, data, pythonAvailable)
	if err != nil {
		writeResumeExtractionErr(w, extractionOutcome{
			Status: http.StatusUnsupportedMediaType, Code: "unsupported_format", Message: err.Error(),
		})
		return nil, false
	}
	title := sanitizeResumeTitle(r.FormValue("title"))
	if title == "My Resume" && filename != "" {
		if dot := strings.LastIndex(filename, "."); dot > 0 {
			title = sanitizeResumeTitle(filename[:dot])
		}
	}
	isPublic := false
	if v := strings.ToLower(strings.TrimSpace(r.FormValue("isPublic"))); v == "true" || v == "1" {
		isPublic = true
	}
	return &resumeUploadForm{
		filename: filename, contentType: contentType, title: title,
		isPublic: isPublic, data: data,
	}, true
}

// A preview and a new upload use the same structured reading. Nothing is
// written until the provider has returned a usable mapping.
func (h *Handler) handlePreviewResume(w http.ResponseWriter, r *http.Request) {
	h.readResumeUpload(w, r, true)
}

func (h *Handler) handleCreateResume(w http.ResponseWriter, r *http.Request) {
	h.readResumeUpload(w, r, false)
}

// ExtensionUploadResume handles an owner-scoped résumé upload authenticated
// via a Jobs extension token rather than a browser session cookie.
func (h *Handler) ExtensionUploadResume(w http.ResponseWriter, r *http.Request, profileID string) {
	ctx := r.Context()
	loader, ok := h.profiles.(shareOwnerLoader)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "profile lookup unavailable")
		return
	}
	p, err := loader.ProfileByID(ctx, strings.TrimSpace(profileID))
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "profile lookup failed")
		return
	}
	if p == nil {
		httputil.WriteErrForRequest(w, r, http.StatusUnauthorized, "", "unauthorized")
		return
	}
	if p.IsSuspended() {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "account suspended")
		return
	}
	h.readResumeUploadForProfile(w, r, p, false)
}

func (h *Handler) readResumeUpload(w http.ResponseWriter, r *http.Request, preview bool) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	h.readResumeUploadForProfile(w, r, p, preview)
}

func (h *Handler) readResumeUploadForProfile(w http.ResponseWriter, r *http.Request, p *jobcontract.Profile, preview bool) {
	ctx := WithSourceLimit(r.Context(), h.profileSourceLimit(r.Context(), p))
	r = r.WithContext(ctx)
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if !preview && !h.hasResumeSlot(w, r, p.ID) {
		return
	}
	release, admitted := beginResumeIntake(w, r)
	if !admitted {
		return
	}
	defer release()
	client := h.requireResumeParseClient(w, r, p)
	if client == nil {
		return
	}
	upload, ok := parseResumeUploadForm(w, r, h.uploadCeiling(), h.python != nil && h.python.Available())
	if !ok || !h.admitUploadProcessing(w, r, p.ID, len(upload.data)) {
		return
	}
	keepBudget := false
	defer func() {
		if !keepBudget {
			h.releaseUploadProcessing(ctx, p.ID, len(upload.data))
		}
	}()
	extracted, outcome := h.extractResumeText(ctx, upload.filename, upload.contentType, upload.data)
	if outcome != nil {
		writeResumeExtractionErr(w, *outcome)
		return
	}
	if strings.TrimSpace(extracted.Text) == "" {
		writeResumeExtractionErr(w, pythonExtractionErrorOutcome(&PythonServiceError{Code: "no_text"}))
		return
	}

	reading, err := h.readResume(ctx, p.ID, client, extracted.Text, false)
	if errors.Is(err, resumeread.ErrUnreadable) {
		writeResumeExtractionErr(w, extractionOutcome{http.StatusUnprocessableEntity, "resume_ai_empty",
			"AI couldn’t separate the résumé sections reliably. Check the text or try another model."})
		return
	}
	if err != nil {
		status, message := llm.ErrorResponse(err, "Your AI provider could not parse this résumé. Check the provider and model in Settings → AI, then try again.")
		writeResumeExtractionErr(w, extractionOutcome{status, "resume_ai_parse_failed", message})
		return
	}
	if preview {
		// The editor only merges explicitly selected sections, keeping its own design.
		sections := reading.sections
		sections.TemplateID = ""
		sections.Presentation = nil
		body := map[string]any{
			"title": upload.title, "originalFilename": upload.filename, "contentType": upload.contentType,
			"mapping": sections, "parseMode": "ai", "unplaced": reading.source.Unplaced,
		}
		if layout, err := AnalyzeSourceLayout(upload.filename, upload.contentType, upload.data); err == nil && layout != nil {
			body["sourceLayout"] = layout
		}
		keepBudget = true
		httputil.WriteJSON(w, http.StatusOK, body)
		return
	}
	mapping := adoptParsedSectionTitlesOver(nil, adoptSuggestedTemplateOver(nil, reading.mapping))
	mapping = withUploadSourceLayout(upload.filename, upload.contentType, upload.data, mapping)
	keepBudget = h.saveNewResume(w, r, p.ID, upload, extracted, mapping, reading.diagnostics(mapping, extracted.Text, extracted.Extraction))
}

// Studio drafts carry an already edited mapping, never an uploaded source.
// A filename such as resume.txt is not an exemption on the upload endpoint.
func (h *Handler) handleCreateResumeDraft(w http.ResponseWriter, r *http.Request) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	r = r.WithContext(WithSourceLimit(r.Context(), h.profileSourceLimit(r.Context(), p)))
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if !h.hasResumeSlot(w, r, p.ID) {
		return
	}
	body, err := httputil.DecodeJSON[struct {
		Title    string
		Mapping  json.RawMessage
		IsPublic bool
	}](w, r, maxGoExtractorFileBytes)
	mapping, ok := storableResumeMapping(body.Mapping)
	if err != nil || !ok {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid résumé draft")
		return
	}
	title := sanitizeResumeTitle(body.Title)
	draft := &resumeUploadForm{filename: "resume.txt", contentType: "text/plain", title: title, data: []byte(title), isPublic: body.IsPublic}
	h.saveNewResume(w, r, p.ID, draft, extractedResume{}, sanitizeMappingSourceStyle(mapping), nil)
}

func (h *Handler) hasResumeSlot(w http.ResponseWriter, r *http.Request, owner string) bool {
	existing, err := h.repo.ListResumes(r.Context(), owner)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return false
	}
	limit, err := h.sourceLimit(r.Context(), owner)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return false
	}
	if len(existing) >= limit {
		writeResumeQuotaError(w, limit, len(existing))
		return false
	}
	return true
}

// saveNewResume stores a new résumé and reports whether it was saved.
// diagnostics describe the AI reading of an uploaded file, and are nil for a
// draft made in the Studio.
func (h *Handler) saveNewResume(w http.ResponseWriter, r *http.Request, owner string, upload *resumeUploadForm, extracted extractedResume, mapping json.RawMessage, diagnostics *ResumeParseDiagnostics) bool {
	ctx := r.Context()
	mode := "basic"
	if diagnostics != nil {
		mode = "ai"
	}
	var resume *Resume
	var err error
	if ingestion, ok := h.repo.(resumeIngestionStore); ok {
		resume, err = ingestion.CreateResumeUpload(
			ctx, owner, upload.title, upload.filename, upload.contentType, upload.data, extracted.Text, mapping, upload.isPublic,
			"ready", mode, "", diagnostics, BuildResumeChunks(mapping, extracted.Text),
		)
	} else {
		resume, err = h.repo.CreateResume(ctx, owner, upload.title, upload.filename, upload.contentType, upload.data, extracted.Text, mapping, upload.isPublic)
	}
	if err != nil {
		if errors.Is(err, ErrResumeLimitReached) {
			limit, limitErr := h.sourceLimit(ctx, owner)
			if limitErr != nil {
				httputil.LogAndWriteErrForRequest(w, r, limitErr, http.StatusInternalServerError, "query failed")
				return false
			}
			writeResumeQuotaError(w, limit, limit)
			return false
		}
		if errors.Is(err, ErrResumeRetainedLimitReached) {
			p := httputil.NewProblem(r, http.StatusConflict, "resume_retained_limit_reached", "You have reached the 64 retained-résumé limit. Files in trash count until their recovery period ends.")
			p.Details = map[string]any{"limit": MaxRetainedResumes}
			httputil.WriteProblem(w, r, p)
			return false
		}
		if errors.Is(err, ErrResumeStorageLimitReached) {
			p := httputil.NewProblem(r, http.StatusConflict, "resume_storage_limit_reached", "Your retained résumé files have reached the 512 MiB storage limit. Files in trash count until their recovery period ends.")
			p.Details = map[string]any{"byteLimit": MaxRetainedResumeBytes}
			httputil.WriteProblem(w, r, p)
			return false
		}
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "create failed")
		return false
	}
	if mode == "ai" {
		h.storeOriginalFile(ctx, owner, resume.ID, upload.filename, upload.contentType, upload.data)
	}
	h.notifyMappingChanged(ctx, resume.ID, owner, mapping)
	httputil.WriteJSON(w, http.StatusCreated, resume)
	return true
}

func writeResumeQuotaError(w http.ResponseWriter, limit, count int) {
	message := fmt.Sprintf("You can store up to %d source resumes. Delete one before uploading another.", limit)
	if limit == MaxResumesPerOwner {
		message = "You can store up to four source resumes. Delete one before uploading another."
	}
	prob := httputil.NewProblem(nil, http.StatusConflict, "resume_limit_reached", message)
	prob.Fields = map[string]any{"limit": limit, "count": count}
	httputil.WriteProblem(w, nil, prob)
}

func (h *Handler) handleProcessResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	ingestion, ok := h.repo.(resumeIngestionStore)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotImplemented, "", "resume processing unavailable")
		return
	}
	resume, err := h.repo.GetResumeForOwner(ctx, r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	// Refused before the daily budget is reserved: a retry that cannot run
	// must not spend an attempt.
	if h.requireResumeParseClient(w, r, p) == nil {
		return
	}
	release, admitted := beginResumeIntake(w, r)
	if !admitted {
		return
	}
	defer release()
	budgetSize := max(1, resume.FileSizeBytes)
	if !h.admitUploadProcessing(w, r, p.ID, budgetSize) {
		return
	}
	keepBudget := false
	defer func() {
		if !keepBudget {
			h.releaseUploadProcessing(ctx, p.ID, budgetSize)
		}
	}()
	rawText := resume.RawText
	fallbackMapping := resume.Mapping
	parseMode := resume.ParseMode
	var extraction *ExtractionInfo
	if resume.ParseDiagnostics != nil {
		extraction = resume.ParseDiagnostics.Extraction
	}
	// Text saved by an older fallback reader can be font tables rather than
	// words; re-read the stored file instead of re-parsing that noise.
	if strings.TrimSpace(rawText) != "" && !learnresume.LooksLikeReadableText(rawText) {
		if sources, ok := h.repo.(resumeSourceStore); ok {
			if _, _, _, found, err := sources.ResumeFileForOwner(ctx, resume.ID, p.ID); err == nil && found {
				rawText = ""
			}
		}
	}
	if strings.TrimSpace(rawText) == "" {
		sources, supportsSources := h.repo.(resumeSourceStore)
		if !supportsSources {
			httputil.WriteErrForRequest(w, r, http.StatusUnprocessableEntity, "", "no readable resume text is available to process")
			return
		}
		filename, contentType, source, found, sourceErr := sources.ResumeFileForOwner(ctx, resume.ID, p.ID)
		if sourceErr != nil {
			httputil.LogAndWriteErrForRequest(w, r, sourceErr, http.StatusInternalServerError, "source query failed")
			return
		}
		if !found {
			httputil.WriteErrForRequest(w, r, http.StatusUnprocessableEntity, "", "no readable resume text is available to process")
			return
		}
		extracted, outcome := h.extractResumeText(ctx, filename, contentType, source)
		if outcome != nil {
			writeResumeExtractionErr(w, *outcome)
			return
		}
		if strings.TrimSpace(extracted.Text) == "" {
			httputil.WriteErrForRequest(w, r, http.StatusUnprocessableEntity, "", "no readable resume text is available to process")
			return
		}
		rawText = extracted.Text
		// LLM-only parsing: never run deterministic heuristic structuring as a
		// fallback draft when re-reading the source file.
		extraction = extracted.Extraction
	}
	processing, current, err := ingestion.BeginResumeProcessing(
		ctx, resume.ID, p.ID, resume.MappingVersion,
	)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "processing failed")
		return
	}
	if !current || processing == nil {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "resume changed; reload and retry")
		return
	}

	initialEditable := resume.ParseMode != "ai" && (resume.MappingVersion <= 1 || materiallyEmptyResumeMapping(resume.Mapping))
	job := resumeProcessingJob{
		kind: resumeProcessSource, resumeID: processing.ID, ownerID: p.ID,
		expectedVersion: processing.MappingVersion, rawText: rawText,
		mapping: fallbackMapping, parseMode: parseMode,
		useAI:         true,
		initialUpload: initialEditable,
		extraction:    extraction,
	}
	if !h.enqueueResumeProcessing(ingestion, job) {
		chunks := BuildResumeChunks(job.mapping, job.rawText)
		h.finishUnqueuedResumeProcessing(
			ctx, ingestion, job, "needs_review",
			"Processing is busy. Retry from the resume editor.", chunks,
		)
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "resume processing is busy; retry shortly")
		return
	}
	keepBudget = true
	httputil.WriteJSON(w, http.StatusAccepted, processing)
}

// handleDownloadResumeSource returns only the immutable file uploaded by its
// owner. Public resume visibility never grants access to raw source bytes.
func (h *Handler) handleDownloadResumeSource(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	// The original kept in media storage first; the database copy otherwise.
	if h.serveStoredOriginal(w, r, r.PathValue("id"), p.ID) {
		return
	}
	store, ok := h.repo.(resumeSourceStore)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotImplemented, "", "source download unavailable")
		return
	}
	filename, contentType, data, found, err := store.ResumeFileForOwner(ctx, r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	writeResumeSourceHeaders(w, filename, contentType)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data) //nolint:gosec // G705: binary attachment download with explicit Content-Type and nosniff.
}
