package jobs

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"
)

func TestMCPDiscoveryToTrackerIntegration(t *testing.T) {
	f := newBoardFixture(t)
	h := &Handler{repo: f.repo}
	p := &jobcontract.Profile{ID: f.owner}
	server := mcp.Server{Scopes: []string{scopeRead, scopeWrite}, Tools: h.mcpTools(f.ctx, p)}
	call := func(name string, args map[string]any) map[string]any {
		t.Helper()
		body, err := json.Marshal(map[string]any{
			"jsonrpc": "2.0", "id": 1, "method": "tools/call",
			"params": map[string]any{"name": name, "arguments": args},
		})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/mcp", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		server.ServeHTTP(rec, req)
		var reply struct {
			Result struct {
				StructuredContent map[string]any
			}
		}
		if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &reply) != nil || reply.Result.StructuredContent == nil {
			t.Fatalf("%s failed: %d %s", name, rec.Code, rec.Body)
		}
		return reply.Result.StructuredContent
	}
	posted := f.insertJob(t, boardJob{
		title: "Backend Engineer", country: "Canada", canonical: true, description: "Own the Go platform.",
	})
	f.insertJob(t, boardJob{title: "Backend Engineer", country: "United States", canonical: true})
	f.insertJob(t, boardJob{title: "Backend Engineer", country: "Canada", canonical: true, seenDays: 35})
	other := f.insertJob(t, boardJob{title: "Technical Writer", country: "Canada", canonical: true})
	page := call("search_jobs", map[string]any{
		"company": f.company, "country": "CA", "query": "backend", "canApplyOnly": true,
	})
	jobs := page["jobs"].([]any)
	if page["total"] != 1.0 || len(jobs) != 1 || jobs[0].(map[string]any)["id"] != posted {
		t.Fatalf("unexpected catalog search: %+v", page)
	}
	job := map[string]any{"jobId": posted}
	if detail := call("get_job", job); detail["excerpt"] != "Own the Go platform." {
		t.Fatalf("unexpected posting: %+v", detail)
	}
	for _, repeat := range []bool{false, true} {
		if saved := call("save_job", job); saved["alreadyTracked"] != repeat {
			t.Fatalf("save with repeat=%t: %+v", repeat, saved)
		}
	}
	if _, _, err := f.repo.CreateApplication(f.ctx, f.owner, other, "saved", "Technical Writer", "Other"); err != nil {
		t.Fatal(err)
	}
	page = call("list_applications", map[string]any{"status": "saved", "query": "BACKEND"})
	apps := page["applications"].([]any)
	if page["total"] != 1.0 || len(apps) != 1 || apps[0].(map[string]any)["jobId"] != posted {
		t.Fatalf("unexpected tracker search: %+v", page)
	}
	id := apps[0].(map[string]any)["id"].(string)
	due := time.Now().Add(-time.Hour)
	if _, err := f.repo.UpdateApplication(f.ctx, id, f.owner, ApplicationUpdate{
		SetNextFollowUpAt: true, NextFollowUpAt: &due,
	}); err != nil {
		t.Fatal(err)
	}
	summary := call("get_pipeline_summary", map[string]any{})
	items := summary["followUps"].([]any)
	if summary["counts"].(map[string]any)["saved"] != 2.0 || len(items) != 1 ||
		items[0].(map[string]any)["applicationId"] != id || items[0].(map[string]any)["cadenceKind"] != "explicit_reminder" {
		t.Fatalf("unexpected pipeline summary: %+v", summary)
	}
}
