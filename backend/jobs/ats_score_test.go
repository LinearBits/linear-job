package jobs

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// serveATSScore drives the paste-JD résumé scorer with the given raw request
// body. The endpoint is pure (no store/AI), so a fakeAuth-only handler is enough.
func serveATSScore(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	h := newTestHandler(nil, fakeAuth{p: proProfile()}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ats-score", bytes.NewBufferString(body))
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	return res
}

func atsHasSkill(list []string, want string) bool {
	for _, s := range list {
		if s == want {
			return true
		}
	}
	return false
}

func TestATSScoreMatchesAndSurfacesGaps(t *testing.T) {
	mapping := `{"summary":"Backend engineer","skills":[{"name":"Go","category":"","tags":["go"],"weight":1},{"name":"PostgreSQL","category":"","tags":["postgresql"],"weight":1}],"experience":[{"company":"Acme","role":"Engineer","start":"2020","end":"2024","bullets":[{"text":"Built services in Go backed by Postgres","tags":[]}]}],"projects":[],"education":[],"certifications":[]}`
	body := `{"mapping":` + mapping + `,"jobTitle":"Backend Engineer","jobDescription":"We need strong Go, PostgreSQL and Kubernetes experience for our platform team."}`

	res := serveATSScore(t, body)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", res.Code, res.Body.String())
	}
	var got MatchResult
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got.Score <= 0 || got.Score > 100 {
		t.Fatalf("score = %d, want 1..100", got.Score)
	}
	if !atsHasSkill(got.MatchedSkills, "go") || !atsHasSkill(got.MatchedSkills, "postgresql") {
		t.Fatalf("matchedSkills = %v, want go + postgresql", got.MatchedSkills)
	}
	if !atsHasSkill(got.MissingSkills, "kubernetes") {
		t.Fatalf("missingSkills = %v, want kubernetes", got.MissingSkills)
	}
	if len(got.Recommendations) == 0 {
		t.Fatal("expected at least one recommendation")
	}
}

func TestATSScoreSemanticSkippedForGuest(t *testing.T) {
	guest := proProfile()
	guest.IsAnonymous = true
	h := newTestHandler(nil, fakeAuth{p: guest}, nil, nil, nil, nil)
	mux := http.NewServeMux()
	h.Register(mux)
	body := `{"semantic":true,"mapping":{"skills":[{"name":"Go","tags":["go"]}]},"jobDescription":"Need Go and Kubernetes"}`
	req := httptest.NewRequest(http.MethodPost, "/api/jobs/ats-score", bytes.NewBufferString(body))
	res := httptest.NewRecorder()
	mux.ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", res.Code, res.Body.String())
	}
	var got MatchResult
	if err := json.Unmarshal(res.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if got.SemanticSkipped != "client_side_only" {
		t.Fatalf("semanticSkipped = %q, want client_side_only", got.SemanticSkipped)
	}
}

func TestATSScoreValidation(t *testing.T) {
	cases := []struct {
		name string
		body string
		want int
	}{
		{"missing mapping", `{"jobDescription":"Go"}`, http.StatusBadRequest},
		{"missing jd", `{"mapping":{"skills":[]}}`, http.StatusBadRequest},
		{"blank jd", `{"mapping":{"skills":[]},"jobDescription":"   "}`, http.StatusBadRequest},
		{"non-object mapping", `{"mapping":[1,2,3],"jobDescription":"Go"}`, http.StatusBadRequest},
		{"malformed json", `{`, http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			res := serveATSScore(t, tc.body)
			if res.Code != tc.want {
				t.Fatalf("status = %d, want %d (body %s)", res.Code, tc.want, res.Body.String())
			}
		})
	}
}

func TestClampChars(t *testing.T) {
	if got := clampChars("hello", 10); got != "hello" {
		t.Fatalf("clampChars under limit = %q, want hello", got)
	}
	if got := clampChars("hello", 3); got != "hel" {
		t.Fatalf("clampChars = %q, want hel", got)
	}
	// A multibyte rune must never be sliced into invalid UTF-8.
	if got := clampChars("héllo", 2); got != "hé" {
		t.Fatalf("clampChars multibyte = %q, want hé", got)
	}
	if got := clampChars("x", 0); got != "" {
		t.Fatalf("clampChars zero = %q, want empty", got)
	}
}

func TestATSScoreSaysWhenTheBodyIsTooLarge(t *testing.T) {
	rec := serveATSScore(t, `{"mapping":{},"jobDescription":"`+strings.Repeat("x", maxATSScoreBody)+`"}`)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
}
