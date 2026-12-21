package resume

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"
)

const readingSource = "Jane Doe\nNurse\nEXPERIENCE\nNurse, Oresund Hospital\n• Runs ECMO circuits on nights and\ntrains colleagues.\nPALS, 2024\nVOLUNTEERING\nDrives the mobile library every second Saturday morning."

const readingReply = `{"contact":{"name":"Jane Doe","headline":"Nurse"},"summary":"","skills":[{"category":"","names":["ECMO"]}],
"experience":[{"company":"Oresund Hospital","role":"Nurse","start":"2020","end":"Present","bullets":["@5-6"]}],
"certifications":[{"name":"PALS"}],"sections":[{"id":"experience","line":3}],"templateId":"classic",
"glossary":[{"term":"ECMO","what":"A machine that oxygenates blood outside the body.","ask":["When do you wean?"]},
{"term":"PALS","what":"Pediatric advanced life support.","ask":[]}]}`

func readingHandler(t *testing.T) (*Handler, *ingestionFakeStore, *atomic.Int32) {
	t.Helper()
	calls := &atomic.Int32{}
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		_ = json.NewEncoder(w).Encode(map[string]any{
			"choices": []map[string]any{{"message": map[string]string{"content": readingReply}}},
		})
	}))
	t.Cleanup(provider.Close)
	t.Setenv("OPENAI_BASE_URL", provider.URL)
	store := newIngestionFakeStore(&fakeStore{})
	return newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o")), store, calls
}

func TestPreviewThenUploadPaysForOneReading(t *testing.T) {
	h, store, calls := readingHandler(t)
	preview := multipartResumeRequest(t, "resume.txt", "text/plain", []byte(readingSource))
	preview.URL.Path = "/api/resumes/preview"
	rec := serve(t, h, preview)
	if rec.Code != http.StatusOK {
		t.Fatalf("preview: %d %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Mapping  Mapping
		Unplaced []string
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if len(body.Mapping.Glossary) != 2 || len(body.Unplaced) != 1 || !strings.HasPrefix(body.Unplaced[0], "Drives the mobile library") {
		t.Fatalf("preview body: %s", rec.Body.String())
	}

	if rec := serve(t, h, multipartResumeRequest(t, "resume.txt", "text/plain", []byte(readingSource))); rec.Code != http.StatusCreated {
		t.Fatalf("upload: %d %s", rec.Code, rec.Body.String())
	}
	if calls.Load() != 1 {
		t.Fatalf("the provider was paid for %d readings", calls.Load())
	}
	var stored Mapping
	if err := json.Unmarshal(store.snapshot().current.Mapping, &stored); err != nil {
		t.Fatal(err)
	}
	if got := stored.Experience[0].Bullets[0].Text; got != "Runs ECMO circuits on nights and trains colleagues." {
		t.Fatalf("bullet=%q", got)
	}
	if diagnostics := store.snapshot().current.ParseDiagnostics; diagnostics == nil || len(diagnostics.Diagnostics.Unplaced) != 1 {
		t.Fatalf("diagnostics=%+v", diagnostics)
	}
}

func TestShareLinkExplainsOnlyWhatItShows(t *testing.T) {
	raw := []byte(`{"contact":{"name":"Jane"},"skills":[{"name":"ECMO"}],"certifications":[{"name":"PALS"}],
		"presentation":{"hiddenSections":["certifications"]},
		"glossary":[{"term":"ECMO","what":"Oxygenates blood."},{"term":"PALS","what":"Life support."}]}`)
	var shared Mapping
	if err := json.Unmarshal(publicShareMapping(raw), &shared); err != nil {
		t.Fatal(err)
	}
	if len(shared.Glossary) != 1 || shared.Glossary[0].Term != "ECMO" || len(shared.Certifications) != 0 {
		t.Fatalf("shared=%+v", shared)
	}
}
