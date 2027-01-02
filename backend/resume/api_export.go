package resume

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"unicode"

	"github.com/LinearBits/linear-bits/shared/httputil"
	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"golang.org/x/text/unicode/norm"
)

// handleExportResume streams the résumé as a real .docx (selectable, ATS-parseable
// text). Access mirrors handleGetResume: owner or public, with owner PII redacted
// for non-owner viewers. Only DOCX is supported today; the raster PDF stays a
// client-side "visual snapshot".
func wantsRedact(r *http.Request) bool {
	v := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("redact")))
	return v == "1" || v == "true" || v == "yes"
}

func (h *Handler) handleExportResume(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	id := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "docx"
	}
	if format != "docx" && format != "pdf" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unsupported format (docx or pdf)")
		return
	}
	resume, err := h.repo.GetResume(ctx, id)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if resume == nil || (resume.OwnerProfileID != p.ID && !resume.IsPublic) {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	mapping := resume.Mapping
	if resume.OwnerProfileID != p.ID || wantsRedact(r) {
		mapping = redactContactForPublic(mapping)
	}
	data, contentType, err := renderResumeDocument(mapping, format)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, format+" export failed")
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", exportDisposition(resume.Title, format))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data) //nolint:gosec // G705: binary attachment download with explicit Content-Type and nosniff.
}

func (h *Handler) handleExportResumeToStorage(w http.ResponseWriter, r *http.Request) {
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
	format, redactContact, ok := storageExportOptions(w, r)
	if !ok {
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
	mapping := resume.Mapping
	if redactContact {
		mapping = redactContactForPublic(mapping)
	}
	data, contentType, err := renderResumeDocument(mapping, format)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, format+" export failed")
		return
	}
	h.writeStorageExport(w, r, p.ID, sanitizeExportFilename(resume.Title)+"."+format, contentType, data)
}

// handleExportVariant streams a tailored variant as a real .docx/.pdf built from
// the VARIANT's own mapping. Variants are never public, so this is owner-only —
// unlike handleExportResume there is no public/redacted path.
func (h *Handler) handleExportVariant(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	variantID := r.PathValue("variantID")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	format := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("format")))
	if format == "" {
		format = "docx"
	}
	if format != "docx" && format != "pdf" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unsupported format (docx or pdf)")
		return
	}
	variant, err := h.repo.GetResumeVariantExport(ctx, variantID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if variant == nil || variant.ResumeID != r.PathValue("id") {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if wantsRedact(r) {
		variantCopy := *variant
		variantCopy.Mapping = redactContactForPublic(variantCopy.Mapping)
		variant = &variantCopy
	}
	data, contentType, err := renderVariantDocument(variant, format)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, format+" export failed")
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", exportDisposition(variantExportTitle(variant), format))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data) //nolint:gosec // G705: binary attachment download with explicit Content-Type and nosniff.
}

func (h *Handler) handleExportVariantToStorage(w http.ResponseWriter, r *http.Request) {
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
	format, redactContact, ok := storageExportOptions(w, r)
	if !ok {
		return
	}
	variant, err := h.repo.GetResumeVariantExport(ctx, r.PathValue("variantID"), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	if variant == nil || variant.ResumeID != r.PathValue("id") {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	if redactContact {
		variantCopy := *variant
		variantCopy.Mapping = redactContactForPublic(variantCopy.Mapping)
		variant = &variantCopy
	}
	data, contentType, err := renderVariantDocument(variant, format)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, format+" export failed")
		return
	}
	h.writeStorageExport(w, r, p.ID, variantExportFilename(variant, format), contentType, data)
}

func storageExportOptions(w http.ResponseWriter, r *http.Request) (string, bool, bool) {
	var body struct {
		Format        string `json:"format"`
		RedactContact bool   `json:"redactContact"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxStorageExportRequestBytes))
	decoder.DisallowUnknownFields()
	err := decoder.Decode(&body)
	if err != nil && !errors.Is(err, io.EOF) {
		writeJSONBodyErr(w, r, err, "invalid json")
		return "", false, false
	}
	if err == nil {
		var trailing any
		if trailingErr := decoder.Decode(&trailing); !errors.Is(trailingErr, io.EOF) {
			writeJSONBodyErr(w, r, trailingErr, "invalid json")
			return "", false, false
		}
	}
	format := strings.ToLower(strings.TrimSpace(body.Format))
	if format == "" {
		format = "docx"
	}
	if format != "docx" && format != "pdf" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "unsupported format (docx or pdf)")
		return "", false, false
	}
	return format, body.RedactContact, true
}

func (h *Handler) writeStorageExport(w http.ResponseWriter, r *http.Request, profileID, filename, contentType string, data []byte) {
	uploader, ok := h.profiles.(storageUploader)
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotImplemented, "", "storage export unavailable")
		return
	}
	result, err := uploader.UploadToActiveStorage(r.Context(), profileID, filename, contentType, data)
	if err != nil {
		switch {
		case errors.Is(err, profile.ErrStorageNotConfigured):
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "active storage connection required")
		case errors.Is(err, profile.ErrStorageAuthorizationRequired):
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "storage authorization must be reconnected")
		case errors.Is(err, profile.ErrStorageProviderUnavailable):
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "storage provider unavailable")
		case errors.Is(err, profile.ErrStorageUploadInvalid):
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid storage export")
		case errors.Is(err, profile.ErrStorageUploadConflict):
			httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "storage connection changed; retry export")
		case errors.Is(err, context.DeadlineExceeded):
			httputil.WriteErrForRequest(w, r, http.StatusGatewayTimeout, "", "storage upload timed out")
		case errors.Is(err, profile.ErrStorageUploadFailed):
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusBadGateway, "storage upload failed", "profile_id", profileID)
		default:
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "storage export failed", "profile_id", profileID)
		}
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	httputil.WriteJSON(w, http.StatusCreated, result)
}

func renderResumeDocument(mapping json.RawMessage, format string) (data []byte, contentType string, err error) {
	switch format {
	case "pdf":
		if TypstAvailable() {
			if data, err = BuildResumePDFTypst(mapping); err == nil {
				return data, "application/pdf", nil
			}
		}
		data, err = buildHandSetPDFFromMapping(mapping)
		contentType = "application/pdf"
	case "docx":
		data, err = BuildResumeDocx(mapping)
		contentType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	default:
		return nil, "", errors.New("unsupported format (docx or pdf)")
	}
	return data, contentType, err
}

// renderVariantDocument builds document bytes from a variant's tailored mapping.
func renderVariantDocument(v *ResumeVariantExport, format string) (data []byte, contentType string, err error) {
	return renderResumeDocument(v.Mapping, format)
}

// variantExportFilename names the download after the parent résumé plus the
// variant's own label (or target role), so several tailored exports of one
// résumé don't all land as the same file.
func variantExportFilename(v *ResumeVariantExport, format string) string {
	return sanitizeExportFilename(variantExportTitle(v)) + "." + format
}

func variantExportTitle(v *ResumeVariantExport) string {
	title := strings.TrimSpace(v.ResumeTitle)
	if suffix := strings.TrimSpace(v.Label); suffix != "" {
		title += " " + suffix
	} else if suffix := strings.TrimSpace(v.TargetRole); suffix != "" {
		title += " " + suffix
	}
	return title
}

// exportDisposition names a download twice: an ASCII filename for old clients
// and, when the title holds other letters, a UTF-8 filename* (RFC 6266) so
// "Zoë Ångström" saves as Zoë_Ångström, not Zoe_Angstrom.
func exportDisposition(title, format string) string {
	ascii := sanitizeExportFilename(title) + "." + format
	disposition := `attachment; filename="` + ascii + `"`
	if full := unicodeExportFilename(title) + "." + format; full != ascii {
		disposition += "; filename*=UTF-8''" + url.PathEscape(full)
	}
	return disposition
}

// unicodeExportFilename is sanitizeExportFilename that keeps letters and
// digits in any script.
func unicodeExportFilename(title string) string {
	var b strings.Builder
	prevSep := false
	for _, r := range strings.TrimSpace(title) {
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r) || unicode.Is(unicode.Mn, r):
			b.WriteRune(r)
			prevSep = false
		case r == ' ' || r == '-' || r == '_' || r == '—' || r == '–':
			if !prevSep {
				b.WriteByte('_')
				prevSep = true
			}
		}
	}
	name := strings.Trim(b.String(), "_")
	if name == "" {
		return "resume"
	}
	if runes := []rune(name); len(runes) > 100 {
		name = string(runes[:100])
	}
	return name
}

// asciiFilenameLetters covers the Latin letters Unicode does not decompose.
var asciiFilenameLetters = strings.NewReplacer(
	"ß", "ss", "æ", "ae", "Æ", "AE", "œ", "oe", "Œ", "OE", "ø", "o", "Ø", "O",
	"ł", "l", "Ł", "L", "đ", "d", "Đ", "D", "ð", "d", "Ð", "D", "þ", "th", "Þ", "Th", "ı", "i",
)

// sanitizeExportFilename reduces a résumé title to a safe ASCII download name.
// Accented letters keep their base letter: AI Apply attaches the file under
// this name, and an employer should read "resume", not "rsum".
func sanitizeExportFilename(title string) string {
	title = norm.NFD.String(asciiFilenameLetters.Replace(strings.TrimSpace(title)))
	var b strings.Builder
	prevSep := false
	for _, r := range title {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9':
			b.WriteRune(r)
			prevSep = false
		case r == ' ' || r == '-' || r == '_' || r == '—':
			// Collapse any run of separators (incl. dropped punctuation) to one '_'.
			if !prevSep {
				b.WriteByte('_')
				prevSep = true
			}
		}
	}
	name := strings.Trim(b.String(), "_")
	if name == "" {
		return "resume"
	}
	if len(name) > 100 {
		name = name[:100]
	}
	return name
}

func (h *Handler) handleListVariants(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	list, err := h.repo.ListResumeVariants(ctx, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, list)
}

func (h *Handler) handleDeleteVariant(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	variantID := r.PathValue("variantID")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	if code, msg := h.requireResumesAccess(r.Context(), p); code != 0 {
		httputil.WriteErrForRequest(w, r, code, "", msg)
		return
	}
	// Scoped by the résumé in the path too: a variant id under another of the
	// owner's résumés is not this route's resource and 404s.
	ok, err := h.repo.DeleteResumeVariant(ctx, r.PathValue("id"), variantID, p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
