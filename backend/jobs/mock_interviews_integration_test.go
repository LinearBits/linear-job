package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	profile "github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestMockInterviewLifecycle(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	profileID, otherID := uuid.NewString(), uuid.NewString()
	for _, id := range []string{profileID, otherID} {
		if _, err := pool.Exec(ctx, `insert into identity.users (id) values ($1::uuid)`, id); err != nil {
			t.Fatal(err)
		}
	}
	defer func() {
		for _, id := range []string{profileID, otherID} {
			_ = jobdb.CleanProfileJobsData(context.Background(), pool, id)
			_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1::uuid`, id)
		}
	}()
	repo := NewRepository(db)
	handler := NewHandler(repo, fakeAuth{p: &profile.Profile{ID: profileID}}, nil, nil, nil, nil)
	other := NewHandler(repo, fakeAuth{p: &profile.Profile{ID: otherID}}, nil, nil, nil, nil)

	call := func(h *Handler, method, path string, body any, pattern string, fn func(*Handler) http.HandlerFunc) (int, map[string]any) {
		t.Helper()
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		mux := http.NewServeMux()
		mux.HandleFunc(pattern, fn(h))
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, httptest.NewRequest(method, path, &buf))
		out := map[string]any{}
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	create := func(h *Handler) http.HandlerFunc { return h.handleCreateMockInterview }
	get := func(h *Handler) http.HandlerFunc { return h.handleGetMockInterview }
	answer := func(h *Handler) http.HandlerFunc { return h.handleAnswerMockInterview }
	list := func(h *Handler) http.HandlerFunc { return h.handleListMockInterviews }
	del := func(h *Handler) http.HandlerFunc { return h.handleDeleteMockInterview }

	if code, _ := call(handler, "POST", "/api/jobs/mock-interviews", map[string]any{}, "POST /api/jobs/mock-interviews", create); code != http.StatusBadRequest {
		t.Fatalf("create without a role returned %d", code)
	}
	code, out := call(handler, "POST", "/api/jobs/mock-interviews", map[string]any{
		"title": "Backend Engineer", "company": "Acme", "jobDescription": "Go, Kafka, PostgreSQL.",
	}, "POST /api/jobs/mock-interviews", create)
	if code != http.StatusCreated {
		t.Fatalf("create returned %d: %v", code, out)
	}
	interview := out["interview"].(map[string]any)
	id := interview["id"].(string)
	turns := interview["turns"].([]any)
	if interview["source"] != "template" || interview["status"] != "active" || len(turns) == 0 || len(turns) > maxMockQuestions {
		t.Fatalf("created interview = %v", interview)
	}

	// Another candidate cannot read it.
	if code, _ := call(other, "GET", "/api/jobs/mock-interviews/"+id, nil, "GET /api/jobs/mock-interviews/{id}", get); code != http.StatusNotFound {
		t.Fatalf("foreign read returned %d", code)
	}
	if code, _ := call(handler, "POST", "/api/jobs/mock-interviews/"+id+"/turns/1/answer", map[string]any{"answer": "  "},
		"POST /api/jobs/mock-interviews/{id}/turns/{position}/answer", answer); code != http.StatusBadRequest {
		t.Fatalf("blank answer returned %d", code)
	}
	if code, _ := call(handler, "POST", "/api/jobs/mock-interviews/"+id+"/turns/99/answer", map[string]any{"answer": "x"},
		"POST /api/jobs/mock-interviews/{id}/turns/{position}/answer", answer); code != http.StatusBadRequest {
		t.Fatalf("out-of-range question returned %d", code)
	}

	var last map[string]any
	for i := range turns {
		code, out := call(handler, "POST", "/api/jobs/mock-interviews/"+id+"/turns/"+strconv.Itoa(i+1)+"/answer",
			map[string]any{"answer": "At Acme our checkout was slow under load, so I profiled it, added a bounded worker pool, and cut p99 latency by 40%."},
			"POST /api/jobs/mock-interviews/{id}/turns/{position}/answer", answer)
		if code != http.StatusOK {
			t.Fatalf("answer %d returned %d: %v", i+1, code, out)
		}
		last = out["interview"].(map[string]any)
		if i < len(turns)-1 && last["status"] != "active" {
			t.Fatalf("session completed early after answer %d", i+1)
		}
	}
	if last["status"] != "completed" || last["score"] == nil || int(last["answered"].(float64)) != len(turns) {
		t.Fatalf("finished interview = %v", last)
	}
	first := last["turns"].([]any)[0].(map[string]any)
	if first["feedback"] == nil || first["answer"] == "" {
		t.Fatalf("turn feedback missing: %v", first)
	}

	code, out = call(handler, "GET", "/api/jobs/mock-interviews", nil, "GET /api/jobs/mock-interviews", list)
	items := out["interviews"].([]any)
	if code != http.StatusOK || len(items) != 1 || items[0].(map[string]any)["turns"] != nil {
		t.Fatalf("list returned %d: %v", code, out)
	}

	if code, _ := call(other, "DELETE", "/api/jobs/mock-interviews/"+id, nil, "DELETE /api/jobs/mock-interviews/{id}", del); code != http.StatusNotFound {
		t.Fatalf("foreign delete returned %d", code)
	}
	if code, _ := call(handler, "DELETE", "/api/jobs/mock-interviews/"+id, nil, "DELETE /api/jobs/mock-interviews/{id}", del); code != http.StatusNoContent {
		t.Fatalf("delete returned %d", code)
	}
	var turnsLeft int
	if err := pool.QueryRow(ctx, `select count(*) from jobs.jobtrace_mock_interview_turns where interview_id = $1::uuid`, id).Scan(&turnsLeft); err != nil || turnsLeft != 0 {
		t.Fatalf("turns left after delete = %d, err = %v", turnsLeft, err)
	}

	// The daily limit counts the usage ledger, so deleting interviews does not
	// hand the quota back.
	if _, err := pool.Exec(ctx, `
insert into jobs.jobtrace_usage_events (profile_id, kind)
select $1::uuid, 'mock_interview' from generate_series(1, $2::int)`, profileID, maxMockInterviewsPerDay); err != nil {
		t.Fatal(err)
	}
	if code, _ := call(handler, "POST", "/api/jobs/mock-interviews", map[string]any{"title": "Another"}, "POST /api/jobs/mock-interviews", create); code != http.StatusTooManyRequests {
		t.Fatalf("over the daily limit returned %d", code)
	}
}
