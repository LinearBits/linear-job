package resume

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

func TestTranslateResumeSavesATranslatedVariant(t *testing.T) {
	// A reply shaped like the strict résumé schema the model is held to.
	content := `{"contact":{"name":"Jane Doe","email":"jane@example.com","phone":"","location":"","links":[]},` +
		`"summary":"Ingeniera de backend que crea servicios en Go.",` +
		`"skills":[{"name":"Go","category":"Lenguajes","tags":[],"weight":1}],` +
		`"experience":[{"company":"Acme","role":"Ingeniera","start":"2021","end":"Actual","bullets":[{"text":"Creó servicios de pago.","tags":[]}]}],` +
		`"projects":[],"education":[],"certifications":[],"awards":[],"publications":[],"languages":[]}`
	reply, _ := json.Marshal(map[string]any{"choices": []map[string]any{{"message": map[string]any{"content": content}}}})
	var prompt string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		if len(body.Messages) > 0 {
			prompt = body.Messages[len(body.Messages)-1].Content
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(reply)
	}))
	defer server.Close()
	t.Setenv("OPENAI_BASE_URL", server.URL)
	ai := resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o-mini")
	store := newCachingStore(ownedTailorResume(t))
	h := newTestHandler(store, &usageProfiles{}, fakeAuth{p: paidProfile(ownerID)}, ai)

	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/translate", strings.NewReader(`{"language":"es"}`)))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d (%s)", rec.Code, rec.Body)
	}
	var resp struct {
		Variant  ResumeVariant `json:"variant"`
		Language string        `json:"language"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil || resp.Language != "Spanish" || resp.Variant.Label != "Spanish translation" {
		t.Fatalf("response = %s", rec.Body)
	}
	if !strings.Contains(prompt, "Translate this resume into Spanish") || store.variantCalls != 1 ||
		!strings.Contains(string(store.variantMapping), "Ingeniera de backend") {
		t.Fatalf("prompt/variant = %q / %d", prompt[:min(len(prompt), 80)], store.variantCalls)
	}

	if rec = serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/translate", strings.NewReader(`{"language":"klingon"}`))); rec.Code != http.StatusBadRequest {
		t.Fatalf("unknown language = %d", rec.Code)
	}
	other := newTestHandler(store, &usageProfiles{}, fakeAuth{p: paidProfile("30000000-0000-4000-8000-000000000999")}, ai)
	if rec = serve(t, other, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/translate", strings.NewReader(`{"language":"es"}`))); rec.Code != http.StatusNotFound {
		t.Fatalf("other owner = %d", rec.Code)
	}
}
