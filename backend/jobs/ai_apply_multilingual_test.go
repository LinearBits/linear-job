package jobs

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

func TestMultilingualSensitiveQuestionGuard(t *testing.T) {
	t.Parallel()
	blocked := []struct {
		name  string
		label string
	}{
		{"spanish criminal", "¿Tienes antecedentes penales?"},
		{"spanish pregnancy adjective", "¿Está embarazada actualmente?"},
		{"spanish pregnancy noun", "¿Embarazo?"},
		{"spanish medical", "¿Toma medicamentos recetados?"},
		{"spanish union", "¿Pertenece a algún sindicato?"},
		{"french disability", "Avez-vous une situation de handicap ?"},
		{"french pregnancy", "Êtes-vous enceinte ou en congé ?"},
		{"german privacy/birth", "Bitte geben Sie Ihr Geburtsdatum an"},
		{"german union", "Sind Sie Mitglied einer Gewerkschaft?"},
		{"portuguese pregnancy", "Você está grávida ou em licença?"},
		{"italian citizenship", "Hai la cittadinanza italiana?"},
		{"dutch criminal", "Kun je een VOG of verklaring omtrent strafblad overleggen?"},
		{"uncovered japanese", "犯罪歴はありますか？"},
		{"uncovered arabic", "هل لديك إعاقة؟"},
		{"uncovered cyrillic", "Есть ли у вас судимость?"},
	}
	for _, tc := range blocked {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if !neverDraft(tc.label) {
				t.Fatalf("expected neverDraft(%q) = true", tc.label)
			}
		})
	}
	if neverDraft("Why are you interested in building distributed systems at Acme?") {
		t.Fatal("ordinary English open-ended question should remain draftable")
	}
}

func TestMultilingualFilterExcludesSpanishPregnancyFromAIDrafter(t *testing.T) {
	var payloads []string
	llmSrv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		payloads = append(payloads, string(raw))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"I enjoy building resilient distributed systems in Go."}}]}`))
	}))
	defer llmSrv.Close()
	t.Setenv("OPENAI_BASE_URL", llmSrv.URL)

	store := waitingRun("fill")
	store.run.Status = aiRunRunning
	staff := &jobcontract.Profile{ID: testProfileID, Email: "staff@example.com", AdminRole: jobcontract.RoleAdmin}
	aiClient := resumeopenai.NewServerClientWithModel("test-key", "gpt-4o-mini")
	h := newTestHandler(store, fakeAuth{p: staff}, &aiApplyResumes{}, aiApplyProfiles{p: staff}, aiClient, nil)
	mux := http.NewServeMux()
	h.Register(mux)

	reqBody, _ := json.Marshal(map[string]any{
		"runnerId": "runner-1",
		"questions": []aiQuestion{
			{Key: "q_preg_adj", Label: "¿Está embarazada actualmente?", Type: "text"},
			{Key: "q_preg_noun", Label: "¿Embarazo?", Type: "textarea"},
			{Key: "q_exp", Label: "Tell us about your distributed systems experience.", Type: "textarea"},
		},
	})
	req := httptest.NewRequest(http.MethodPost, "/api/extension/v1/ai-apply/runs/"+store.run.ID+"/answers", strings.NewReader(string(reqBody)))
	req.Header.Set("Authorization", "Bearer ljx_run_answer")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("answers status = %d body=%s", rec.Code, rec.Body.String())
	}
	var out struct {
		Answers []aiAnswer `json:"answers"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode answers: %v", err)
	}
	if len(out.Answers) != 3 {
		t.Fatalf("got %d answers, want 3", len(out.Answers))
	}
	if out.Answers[0].Source != "none" || out.Answers[1].Source != "none" {
		t.Fatalf("sensitive Spanish pregnancy questions were unexpectedly answered: %+v", out.Answers[:2])
	}
	if out.Answers[2].Source != "ai" || !strings.Contains(out.Answers[2].Answer, "distributed systems") {
		t.Fatalf("expected AI draft for ordinary prompt, got %+v", out.Answers[2])
	}
	joined := strings.Join(payloads, "\n")
	if strings.Contains(joined, "embarazada") || strings.Contains(joined, "Embarazo") {
		t.Fatalf("sensitive Spanish pregnancy wording leaked to AI drafter payload: %s", joined)
	}
	if !strings.Contains(joined, "distributed systems") {
		t.Fatalf("ordinary prompt did not reach AI drafter payload: %s", joined)
	}
}
