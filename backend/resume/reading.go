package resume

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/llm"
	"github.com/LinearBits/linear-bits/shared/resumeread"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

// resumeReading is a résumé read by the owner's AI provider, ready to store.
type resumeReading struct {
	mapping  json.RawMessage
	sections Mapping
	source   resumeread.Reading
}

// readResume is the only way résumé text becomes sections: one call to the
// owner's provider, no heuristics. fresh skips the recent-readings cache, for
// an explicit retry. The error is resumeread.ErrUnreadable when the provider
// answered without usable sections.
func (h *Handler) readResume(ctx context.Context, ownerID string, client *llm.Client, text string, fresh bool) (resumeReading, error) {
	start := time.Now()
	reading, err := h.reader.Read(ctx, client, resumeread.Request{
		Owner: ownerID, Text: text, Fresh: fresh,
		ExplainKnown: h.encyclopediaOpen == nil || !h.encyclopediaOpen(ctx),
	})
	if !reading.Cached {
		failed := err
		if errors.Is(failed, resumeread.ErrUnreadable) {
			failed = nil // the provider worked and was paid
		}
		h.recordResumeAIUsageTokens(ctx, ownerID, client, start, reading.PromptTokens, reading.CompletionTokens, failed)
	}
	if err != nil {
		return resumeReading{}, err
	}
	raw, err := reading.JSON()
	if err != nil {
		return resumeReading{}, err
	}
	mapping, ok := storableResumeMapping(raw)
	out := resumeReading{mapping: mapping, source: reading}
	if !ok || json.Unmarshal(mapping, &out.sections) != nil {
		return resumeReading{}, resumeread.ErrUnreadable
	}
	return out, nil
}

// diagnostics describes the reading for its review: which values are not in
// the file word for word, and which lines of the file no section holds.
func (r resumeReading) diagnostics(mapping json.RawMessage, text string, extraction *ExtractionInfo) *ResumeParseDiagnostics {
	out := laneParseDiagnostics("ai", mapping, extraction)
	out.Diagnostics.Ungrounded = groundMapping(mapping, text)
	out.Diagnostics.Unplaced = r.source.Unplaced
	if r.source.Truncated {
		out.Diagnostics.Warnings = append(out.Diagnostics.Warnings, "The file is very long, so only its first part was read.")
	}
	return out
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
