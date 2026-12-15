package jobai

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/llm"
)

// fakeChat serves one chat completion with content and records the request.
func fakeChat(t *testing.T, content string) (*llm.Client, *map[string]any) {
	t.Helper()
	var body map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": content}}},
		})
	}))
	t.Cleanup(srv.Close)
	t.Setenv("OPENAI_BASE_URL", srv.URL)
	t.Setenv("OPENAI_API_KEY", "sk-test")
	t.Setenv("OPENAI_MODEL", "")
	return llm.NewClient(), &body
}

func TestGenerateCoverLetterUsesFullTextBudget(t *testing.T) {
	c, body := fakeChat(t, "Dear Hiring Manager,\n\nI am writing...")
	if _, err := GenerateCoverLetter(context.Background(), c, json.RawMessage(`{}`), "Eng", "Acme", "Build stuff", "professional"); err != nil {
		t.Fatal(err)
	}
	if maxTok, ok := (*body)["max_tokens"].(float64); !ok || int(maxTok) != 4096 {
		t.Fatalf("max_tokens=%v want 4096", (*body)["max_tokens"])
	}
}

func TestExtractJobHeaderUsesResumeCoachPrompt(t *testing.T) {
	c, body := fakeChat(t, `{"title":" Engineer ","company":"Acme","location":""}`)
	got, err := ExtractJobHeader(context.Background(), c, "We are hiring an engineer at Acme.")
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "Engineer" || got.Company != "Acme" {
		t.Fatalf("header=%+v", got)
	}
	messages, _ := (*body)["messages"].([]any)
	first, _ := messages[0].(map[string]any)
	if system, _ := first["content"].(string); !strings.HasPrefix(system, llm.ResumeCoachSystemPrompt) {
		t.Fatalf("system prompt=%q", system)
	}
}

func TestPromptsNeedAConfiguredClient(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "")
	c := llm.NewClient()
	if _, err := AnswerScreeningQuestion(context.Background(), c, "Why us?", "Eng", "Acme", "", ""); err == nil {
		t.Fatal("expected an error from a client with no key")
	}
	if _, err := ClassifyInboundEmail(context.Background(), c, "s", "f", "b"); err == nil {
		t.Fatal("expected an error from a client with no key")
	}
}
