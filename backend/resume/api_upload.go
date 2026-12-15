package resume

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/LinearBits/linear-job/internal/resumefocus"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"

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
	if err := r.ParseMultipartForm(256 << 10); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) {
			writeResumeExtractionErr(w, extractionOutcome{
				Status: http.StatusRequestEntityTooLarge, Code: "file_too_large", Message: tooLarge,
			})
			return nil, false
		}
		httputil.WriteErr(w, http.StatusBadRequest, "invalid multipart form")
		return nil, false
	}
	if r.MultipartForm != nil {
		defer r.MultipartForm.RemoveAll() //nolint:errcheck
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "missing file field")
		return nil, false
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, ceiling+1))
	if err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "read failed")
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

// handlePreviewResume extracts text and returns a basic mapping without persisting
// the source. Anonymous sessions are allowed so guest clients can seed local drafts.
func (h *Handler) handlePreviewResume(w http.ResponseWriter, r *http.Request) {
	p, code, msg := h.auth.ProfileFromRequest(r.Context(), r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	release, admitted := beginResumeIntake(w, r)
	if !admitted {
		return
	}
	defer release()
	pythonAvailable := h.python != nil && h.python.Available()
	upload, ok := parseResumeUploadForm(w, r, h.uploadCeiling(), pythonAvailable)
	if !ok {
		return
	}
	owner := ""
	if p != nil {
		owner = p.ID
	}
	if !h.admitUploadProcessing(w, r, owner, len(upload.data)) {
		return
	}
	// Preview is a best-effort guest path: an unreadable file still returns 200
	// with an empty draft rather than an error, but it now carries the same
	// machine-readable code as the upload path so the intake UI can render one
	// consistent set of guidance.
	extracted, outcome := h.extractResumeText(r.Context(), upload.filename, upload.contentType, upload.data)
	basicMapping, err := BasicMappingFromText(extracted.Text, upload.title)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "mapping failed")
		return
	}
	parseError, parseErrorCode := "", ""
	if outcome != nil {
		parseError, parseErrorCode = outcome.Message, outcome.Code
	}
	body := map[string]any{
		"title":            upload.title,
		"originalFilename": upload.filename,
		"contentType":      upload.contentType,
		"mapping":          json.RawMessage(basicMapping),
		"parseMode":        "basic",
		"parseError":       parseError,
		"parseErrorCode":   parseErrorCode,
	}
	// The file's design rides alongside, not inside, the mapping: a guest's new
	// draft adopts it, while "update from file" keeps the résumé's own design.
	// A file whose text could not be read has no design worth measuring, and
	// this path is open to anonymous callers, so it is not read twice.
	if outcome == nil {
		if layout, err := AnalyzeSourceLayout(upload.filename, upload.contentType, upload.data); err == nil && layout != nil {
			body["sourceLayout"] = layout
		}
	}
	httputil.WriteJSON(w, http.StatusOK, body)
}

func (h *Handler) handleCreateResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	existing, err := h.repo.ListResumes(ctx, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if len(existing) >= MaxResumesPerOwner {
		writeResumeQuotaError(w, len(existing))
		return
	}

	release, admitted := beginResumeIntake(w, r)
	if !admitted {
		return
	}
	defer release()
	canUsePython := h.python != nil && h.python.Available()
	upload, ok := parseResumeUploadForm(w, r, h.uploadCeiling(), canUsePython)
	if !ok {
		return
	}

	if !h.admitUploadProcessing(w, r, p.ID, len(upload.data)) {
		return
	}
	extracted, extractionOutcome := h.extractResumeText(ctx, upload.filename, upload.contentType, upload.data)
	rawText := extracted.Text
	var extractionErr error
	if extractionOutcome != nil {
		// A deterministic verdict (spoofed, encrypted, corrupt, no text) is a
		// user-fixable problem, so reject instead of storing a source that can
		// never be parsed and would sit in the four-resume quota forever.
		// Oversized sources also reject on availability failure: the Go
		// fallback can never recover them, so persisting would burn a slot.
		if extractionOutcome.Status != http.StatusServiceUnavailable ||
			int64(len(upload.data)) > maxGoExtractorFileBytes {
			writeResumeExtractionErr(w, *extractionOutcome)
			return
		}
		extractionErr = errors.New(extractionOutcome.Code)
	}
	useAI := h.aiResumeEnabled(r.Context(), p)
	var basicMapping json.RawMessage
	if useAI {
		basicMapping, err = BasicMappingFromText(rawText, upload.title)
	} else {
		basicMapping, err = minimalSeedMapping(upload.title)
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "mapping failed")
		return
	}
	basicMapping = withUploadSourceLayout(upload.filename, upload.contentType, upload.data, basicMapping)

	ingestion, supportsIngestion := h.repo.(resumeIngestionStore)
	parseStatus := "ready"
	parseError := ""
	if extractionErr != nil {
		parseStatus = "failed"
		parseError = "The source was saved, but the document reader was unavailable. Reprocess it from the editor."
	}
	if supportsIngestion && useAI && extractionErr == nil {
		parseStatus = "processing"
	} else if supportsIngestion && extractionErr == nil && !useAI {
		parseStatus = "needs_review"
		parseError = parseErrAIKeyRequired
	}

	chunks := BuildResumeChunks(basicMapping, rawText)
	initialDiagnostics := basicParseDiagnostics(basicMapping, extracted.Extraction)
	var resume *Resume
	if supportsIngestion {
		resume, err = ingestion.CreateResumeUpload(
			ctx, p.ID, upload.title, upload.filename, upload.contentType, upload.data, rawText, basicMapping, upload.isPublic,
			parseStatus, "basic", parseError,
			initialDiagnostics,
			chunks,
		)
	} else {
		resume, err = h.repo.CreateResume(ctx, p.ID, upload.title, upload.filename, upload.contentType, upload.data, rawText, basicMapping, upload.isPublic)
	}
	if err != nil {
		if errors.Is(err, ErrResumeLimitReached) {
			writeResumeQuotaError(w, MaxResumesPerOwner)
			return
		}
		if errors.Is(err, ErrResumeRetainedLimitReached) {
			httputil.WriteJSON(w, http.StatusConflict, map[string]any{"error": "You have reached the 64 retained-résumé limit. Files in trash count until their recovery period ends.", "code": "resume_retained_limit_reached", "limit": MaxRetainedResumes})
			return
		}
		if errors.Is(err, ErrResumeStorageLimitReached) {
			httputil.WriteJSON(w, http.StatusConflict, map[string]any{"error": "Your retained résumé files have reached the 512 MiB storage limit. Files in trash count until their recovery period ends.", "code": "resume_storage_limit_reached", "byteLimit": MaxRetainedResumeBytes})
			return
		}
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "create failed")
		return
	}
	h.storeOriginalFile(ctx, p.ID, resume.ID, upload.filename, upload.contentType, upload.data)
	if supportsIngestion && extractionErr == nil && useAI {
		job := resumeProcessingJob{
			kind: resumeProcessSource, resumeID: resume.ID, ownerID: p.ID,
			expectedVersion: resume.MappingVersion, rawText: rawText,
			mapping: basicMapping, parseMode: "basic", useAI: true, initialUpload: true,
			extraction: extracted.Extraction,
		}
		if !h.enqueueResumeProcessing(ingestion, job) {
			if updated := h.finishUnqueuedResumeProcessing(ctx, ingestion, job, "needs_review",
				"The source is safe, but processing is busy. Retry from the resume editor.", chunks); updated != nil {
				resume = updated
			}
		}
	}
	httputil.WriteJSON(w, http.StatusCreated, resume)
}

func minimalSeedMapping(title string) (json.RawMessage, error) {
	name := strings.TrimSpace(title)
	if name == "" || name == "My Resume" {
		name = "Resume"
	}
	return json.Marshal(Mapping{
		Contact: Contact{
			Name:  name,
			Links: []string{},
		},
		Skills:         []Skill{},
		Experience:     []Experience{},
		Projects:       []Project{},
		Education:      []Education{},
		Certifications: []Certification{},
		TemplateID:     "classic",
	})
}

func writeResumeQuotaError(w http.ResponseWriter, count int) {
	httputil.WriteJSON(w, http.StatusConflict, map[string]any{
		"error": "You can store up to four source resumes. Delete one before uploading another.",
		"code":  "resume_limit_reached",
		"limit": MaxResumesPerOwner,
		"count": count,
	})
}

func (h *Handler) handleProcessResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	ingestion, ok := h.repo.(resumeIngestionStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotImplemented, "resume processing unavailable")
		return
	}
	resume, err := h.repo.GetResumeForOwner(ctx, r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	// Refused before the daily budget is reserved: a retry that cannot run
	// must not spend an attempt.
	if !h.aiResumeEnabled(r.Context(), p) {
		httputil.WriteErr(w, http.StatusForbidden, aiKeyRequiredMessage)
		return
	}
	release, admitted := beginResumeIntake(w, r)
	if !admitted {
		return
	}
	defer release()
	if !h.admitUploadProcessing(w, r, p.ID, int(max(1, resume.FileSizeBytes))) {
		return
	}
	rawText := resume.RawText
	fallbackMapping := resume.Mapping
	parseMode := resume.ParseMode
	var draft json.RawMessage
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
			httputil.WriteErr(w, http.StatusUnprocessableEntity, "no readable resume text is available to process")
			return
		}
		filename, contentType, source, found, sourceErr := sources.ResumeFileForOwner(ctx, resume.ID, p.ID)
		if sourceErr != nil {
			httputil.LogAndWriteErr(w, sourceErr, http.StatusInternalServerError, "source query failed")
			return
		}
		if !found {
			httputil.WriteErr(w, http.StatusUnprocessableEntity, "no readable resume text is available to process")
			return
		}
		extracted, outcome := h.extractResumeText(ctx, filename, contentType, source)
		if outcome != nil {
			writeResumeExtractionErr(w, *outcome)
			return
		}
		if strings.TrimSpace(extracted.Text) == "" {
			httputil.WriteErr(w, http.StatusUnprocessableEntity, "no readable resume text is available to process")
			return
		}
		recoveredMapping, mapErr := BasicMappingFromText(extracted.Text, resume.Title)
		if mapErr != nil {
			httputil.LogAndWriteErr(w, mapErr, http.StatusInternalServerError, "mapping failed")
			return
		}
		rawText = extracted.Text
		// The stored mapping may hold the owner's edits: the fresh draft is only
		// offered for review if no engine reads the file, never written over it.
		draft = resumefocus.PreservePresentationMetadata(resume.Mapping, recoveredMapping)
		extraction = extracted.Extraction
	}
	processing, current, err := ingestion.BeginResumeProcessing(
		ctx, resume.ID, p.ID, resume.MappingVersion,
	)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "processing failed")
		return
	}
	if !current || processing == nil {
		httputil.WriteErr(w, http.StatusConflict, "resume changed; reload and retry")
		return
	}

	initialEditable := resume.ParseMode != "ai" && (resume.MappingVersion <= 1 || materiallyEmptyResumeMapping(resume.Mapping))
	job := resumeProcessingJob{
		kind: resumeProcessSource, resumeID: processing.ID, ownerID: p.ID,
		expectedVersion: processing.MappingVersion, rawText: rawText,
		mapping: fallbackMapping, draft: draft, parseMode: parseMode,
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
		httputil.WriteErr(w, http.StatusServiceUnavailable, "resume processing is busy; retry shortly")
		return
	}
	httputil.WriteJSON(w, http.StatusAccepted, processing)
}

// handleDownloadResumeSource returns only the immutable file uploaded by its
// owner. Public resume visibility never grants access to raw source bytes.
func (h *Handler) handleDownloadResumeSource(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := requireSignedIn(p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	// The original kept in media storage first; the database copy otherwise.
	if h.serveStoredOriginal(w, r, r.PathValue("id"), p.ID) {
		return
	}
	store, ok := h.repo.(resumeSourceStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotImplemented, "source download unavailable")
		return
	}
	filename, contentType, data, found, err := store.ResumeFileForOwner(ctx, r.PathValue("id"), p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	writeResumeSourceHeaders(w, filename, contentType)
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}
