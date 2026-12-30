package resume

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	resumeopenai "github.com/LinearBits/linear-bits/shared/llm"

	"github.com/LinearBits/linear-job/access/accesstest"
)

type denyAllEngine struct {
	*accesstest.MemoryEngine
}

func (denyAllEngine) Require(context.Context, jobcontract.ResolveOptions, string) (int, string) {
	return http.StatusForbidden, "plan does not include resumes"
}

func TestF057VectorSyncEnforcesAccessEntitlementUsageAndRateLimit(t *testing.T) {
	const ownerID = "10000000-0000-4000-8000-000000000057"
	var embedCalls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/embeddings") {
			embedCalls.Add(1)
			var req struct {
				Input []string `json:"input"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			data := make([]map[string]any, len(req.Input))
			for i := range req.Input {
				data[i] = map[string]any{"index": i, "embedding": []float64{0.5, 0.5, 0.5}}
			}
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"data": data})
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()
	t.Setenv("OPENAI_BASE_URL", srv.URL)
	platformAI := resumeopenai.NewServerClientWithModel("platform-key", "gpt-4o-mini")

	// 1. User lacking FlagResumes is rejected with 403.
	store := &fakeStore{resume: &Resume{ID: "r1", OwnerProfileID: ownerID, Mapping: fullMapping(t)}}
	usage := &usageProfiles{}
	freeMember := &jobcontract.Profile{ID: ownerID, Email: "free@example.com", PlanID: "free"}
	hNoResumes := newTestHandler(store, usage, fakeAuth{p: freeMember}, platformAI)
	hNoResumes.SetEntitlementEngine(denyAllEngine{accesstest.Engine()})
	if rec := serve(t, hNoResumes, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/vector-sync", nil)); rec.Code != http.StatusForbidden {
		t.Fatalf("without FlagResumes: code = %d, want 403 (%s)", rec.Code, rec.Body.String())
	}
	if embedCalls.Load() != 0 {
		t.Fatalf("denied user reached embeddings API (%d calls)", embedCalls.Load())
	}

	// 2. User with FlagResumes (free plan) but WITHOUT FlagAIResume succeeds locally without spending platform AI key.
	hNoAI := newTestHandler(store, usage, fakeAuth{p: freeMember}, platformAI)
	hNoAI.SetEntitlementEngine(accesstest.Engine())
	if rec := serve(t, hNoAI, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/vector-sync", nil)); rec.Code != http.StatusOK {
		t.Fatalf("with FlagResumes only: code = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	if embedCalls.Load() != 0 || usage.count() != 0 {
		t.Fatalf("unentitled user spent platform embeddings: embedCalls=%d usage=%d", embedCalls.Load(), usage.count())
	}

	// 3. User with FlagResumes + FlagAIResume (pro plan) invokes provider embeddings and records AI usage.
	proMember := &jobcontract.Profile{ID: ownerID, Email: "pro@example.com", PlanID: "pro", SubscriptionStatus: "active"}
	hEntitled := newTestHandler(store, usage, fakeAuth{p: proMember}, platformAI)
	hEntitled.SetEntitlementEngine(accesstest.Engine())
	if rec := serve(t, hEntitled, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/vector-sync", nil)); rec.Code != http.StatusOK {
		t.Fatalf("entitled sync: code = %d, want 200 (%s)", rec.Code, rec.Body.String())
	}
	if embedCalls.Load() != 1 || usage.count() != 1 {
		t.Fatalf("expected 1 embed call & 1 usage event, got embedCalls=%d usage=%d", embedCalls.Load(), usage.count())
	}

	// 4. Rate limit caps repeated syncs at vectorSyncRateLimit.
	for i := 1; i < vectorSyncRateLimit; i++ {
		if rec := serve(t, hEntitled, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/vector-sync", nil)); rec.Code != http.StatusOK {
			t.Fatalf("sync %d = %d, want 200", i, rec.Code)
		}
	}
	if rec := serve(t, hEntitled, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/vector-sync", nil)); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("over-limit sync = %d, want 429", rec.Code)
	}
}

func TestF058ResumeShareEnforcesAuthAndResumesEntitlement(t *testing.T) {
	const resumeID = "20000000-0000-4000-8000-000000000058"
	store := &shareOnlyStore{}

	anon := &jobcontract.Profile{ID: "anon-1", IsAnonymous: true}
	hAnon := newTestHandler(store, nil, fakeAuth{p: anon}, nil)

	getReq := httptest.NewRequest(http.MethodGet, "/api/resumes/"+resumeID+"/share", nil)
	getReq.SetPathValue("id", resumeID)
	getRec := httptest.NewRecorder()
	hAnon.handleGetResumeShare(getRec, getReq)
	if getRec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous GET share = %d, want 401", getRec.Code)
	}

	putAnonReq := httptest.NewRequest(http.MethodPut, "/api/resumes/"+resumeID+"/share", strings.NewReader(`{"enabled":true}`))
	putAnonReq.SetPathValue("id", resumeID)
	putAnonRec := httptest.NewRecorder()
	hAnon.handlePutResumeShare(putAnonRec, putAnonReq)
	if putAnonRec.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous PUT share = %d, want 401", putAnonRec.Code)
	}

	// Signed-in member without FlagResumes gets 403 on PUT share.
	member := &jobcontract.Profile{ID: "30000000-0000-4000-8000-000000000058", Email: "m@example.com"}
	hDenied := newTestHandler(store, nil, fakeAuth{p: member}, nil)
	hDenied.SetEntitlementEngine(denyAllEngine{accesstest.Engine()})
	putDeniedReq := httptest.NewRequest(http.MethodPut, "/api/resumes/"+resumeID+"/share", strings.NewReader(`{"enabled":true}`))
	putDeniedReq.SetPathValue("id", resumeID)
	putDeniedRec := httptest.NewRecorder()
	hDenied.handlePutResumeShare(putDeniedRec, putDeniedReq)
	if putDeniedRec.Code != http.StatusForbidden {
		t.Fatalf("unentitled PUT share = %d, want 403", putDeniedRec.Code)
	}
	if store.sets != 0 {
		t.Fatalf("unentitled PUT share mutated store (%d sets)", store.sets)
	}

	// Signed-in member still allowed to GET share state.
	getMemberReq := httptest.NewRequest(http.MethodGet, "/api/resumes/"+resumeID+"/share", nil)
	getMemberReq.SetPathValue("id", resumeID)
	getMemberRec := httptest.NewRecorder()
	hDenied.handleGetResumeShare(getMemberRec, getMemberReq)
	if getMemberRec.Code != http.StatusOK {
		t.Fatalf("signed-in GET share = %d, want 200", getMemberRec.Code)
	}
	_ = context.Background()
}
