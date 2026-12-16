package employer

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
)

// ResumeRenderer draws a résumé mapping as PDF bytes (resume.BuildResumePDF).
type ResumeRenderer func(mapping json.RawMessage) ([]byte, error)

const (
	renderedResumeContentType = "application/pdf"
	maxResumeFilenameRunes    = 120
)

var errEmptyResumeRender = errors.New("résumé has no summary, skills or experience to render")

// submissionResume is the résumé a first-party application attaches.
type submissionResume struct {
	resumeID, title string
	mapping         json.RawMessage
	// variant is a tailored variant the candidate picked; otherwise the base
	// résumé, whose parseStatus says whether its mapping was really read.
	variant               bool
	parseStatus           string
	filename, contentType string
	original              []byte
}

// submissionResumeFile is the attachment a first-party application stores.
// A picked variant, or a ready base résumé, is drawn as a PDF named after its
// title. Everything else keeps the original upload: a résumé whose parse
// failed, needs review or is still running holds little more than its title,
// and a render of that would send the employer a blank page. A render that
// fails, or a mapping with no summary, skills or experience, also keeps the
// upload so the application still goes through.
func (r *Repository) submissionResumeFile(in submissionResume) (string, string, []byte) {
	keep := func() (string, string, []byte) { return in.filename, in.contentType, in.original }
	if r == nil || r.renderResume == nil {
		return keep()
	}
	if !in.variant && strings.TrimSpace(in.parseStatus) != "ready" {
		return keep()
	}
	data, err := renderSubmissionResume(r.renderResume, in.mapping)
	if err != nil {
		slog.Warn("employer: render submitted résumé; attaching the original upload",
			"resume_id", in.resumeID, "variant", in.variant, "err", err)
		return keep()
	}
	return renderedResumeFilename(in.title), renderedResumeContentType, data
}

func renderSubmissionResume(render ResumeRenderer, mapping json.RawMessage) (data []byte, err error) {
	if !hasResumeBody(mapping) {
		return nil, errEmptyResumeRender
	}
	defer func() {
		if recovered := recover(); recovered != nil {
			data, err = nil, fmt.Errorf("render panic: %v", recovered)
		}
	}()
	data, err = render(mapping)
	if err == nil && len(data) == 0 {
		err = errors.New("render produced no bytes")
	}
	return data, err
}

// hasResumeBody reports whether a mapping holds a summary, a skill or an
// experience entry: a page with only a name and title is not a résumé.
func hasResumeBody(mapping json.RawMessage) bool {
	var m struct {
		Summary    string            `json:"summary"`
		Skills     []json.RawMessage `json:"skills"`
		Experience []json.RawMessage `json:"experience"`
	}
	if err := json.Unmarshal(mapping, &m); err != nil {
		return false
	}
	if strings.TrimSpace(m.Summary) != "" {
		return true
	}
	for _, group := range [][]json.RawMessage{m.Skills, m.Experience} {
		for _, item := range group {
			if trimmed := strings.TrimSpace(string(item)); trimmed != "" &&
				trimmed != "null" && trimmed != `""` && trimmed != "{}" {
				return true
			}
		}
	}
	return false
}

// renderedResumeFilename is "<title>.pdf" with path and header-unsafe
// characters replaced, or "resume.pdf" when the title is empty.
func renderedResumeFilename(title string) string {
	trimmed := strings.TrimSpace(title)
	lower := strings.ToLower(trimmed)
	for _, ext := range []string{".pdf", ".docx", ".doc", ".txt"} {
		if strings.HasSuffix(lower, ext) {
			trimmed = strings.TrimSpace(trimmed[:len(trimmed)-len(ext)])
			break
		}
	}
	var b strings.Builder
	for _, ch := range trimmed {
		if ch < 0x20 || ch == 0x7f || strings.ContainsRune(`/\:*?"<>|`, ch) {
			b.WriteRune('-')
			continue
		}
		b.WriteRune(ch)
	}
	name := strings.Trim(strings.Join(strings.Fields(b.String()), " "), ". -")
	if runes := []rune(name); len(runes) > maxResumeFilenameRunes {
		name = strings.TrimRight(string(runes[:maxResumeFilenameRunes]), ". -")
	}
	if name == "" {
		name = "resume"
	}
	return name + ".pdf"
}
