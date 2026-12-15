// Package jobai holds the Jobs prompts: résumé edits, cover letters,
// screening answers, fit notes, follow-ups and inbox classification. Each is a
// function over the host's *llm.Client, which owns transport, metering and
// schema checks; the prompts themselves are Jobs product decisions.
package jobai

import (
	"context"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/llm"
)

// completeJSON asks for a JSON reply under the host's résumé-coach system
// prompt and its default output budget.
func completeJSON(ctx context.Context, c *llm.Client, prompt, schemaName string, schema map[string]any) (json.RawMessage, error) {
	return c.CompleteJSON(ctx, llm.ResumeCoachSystemPrompt, prompt, schemaName, schema, 0)
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	for max > 0 && !utf8.RuneStart(s[max]) {
		max--
	}
	return s[:max]
}

func firstNonEmpty(values ...string) string {
	for _, v := range values {
		if strings.TrimSpace(v) != "" {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
