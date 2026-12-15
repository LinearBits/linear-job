package resume

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	techskills "github.com/LinearBits/linear-bits/shared/jobcontract"
)

func TestResumeSkillPrep_OwnerAndAuthGating(t *testing.T) {
	store := &fakeStore{
		resume: &Resume{
			ID:             "r1",
			OwnerProfileID: ownerID,
			Mapping: json.RawMessage(`{
				"contact":{"name":"Alex Rivera"},
				"summary":"Staff engineer building distributed systems.",
				"skills":[
					{"name":"Go","category":"Languages"},
					{"name":"Kubernetes","category":"Infrastructure"}
				],
				"experience":[
					{
						"company":"Datacore",
						"role":"Staff Engineer",
						"bullets":[{"text":"Built gRPC microservices in Go on Kubernetes."}]
					}
				],
				"projects":[],
				"education":[]
			}`),
		},
	}

	// 1. Anonymous caller -> 401
	hAnon := newTestHandler(store, fakeProfiles{}, fakeAuth{p: anonProfile("anon")}, nil)
	recAnon := serve(t, hAnon, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/skill-prep", strings.NewReader(`{}`)))
	if recAnon.Code != http.StatusUnauthorized {
		t.Fatalf("anon status=%d, want 401", recAnon.Code)
	}

	// 2. Non-owner on private resume -> 404
	hOther := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)
	recOther := serve(t, hOther, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/skill-prep", strings.NewReader(`{}`)))
	if recOther.Code != http.StatusNotFound {
		t.Fatalf("non-owner status=%d, want 404", recOther.Code)
	}

	// 3. Owner gets matched Encyclopedia skills + 4-angle questions
	hOwner := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(ownerID)}, nil)
	req := httptest.NewRequest(http.MethodPost, "/api/resumes/r1/skill-prep", strings.NewReader(`{"targetRole":"Principal Engineer","targetCompany":"Linear"}`))
	rec := serve(t, hOwner, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("owner status=%d body=%s", rec.Code, rec.Body.String())
	}

	var plan techskills.SkillPrepPlan
	if err := json.NewDecoder(rec.Body).Decode(&plan); err != nil {
		t.Fatalf("decode plan: %v", err)
	}
	if plan.TargetRole != "Principal Engineer" || plan.TargetCompany != "Linear" {
		t.Errorf("unexpected target role/company: %+v", plan)
	}
	if plan.MatchedCount < 2 {
		t.Fatalf("expected at least 2 matched skills (Go, Kubernetes), got %d", plan.MatchedCount)
	}
	foundGo := false
	for _, it := range plan.Items {
		if it.Skill.ID == "go" {
			foundGo = true
			if len(it.Questions) < 4 {
				t.Errorf("expected 4 question kinds for go, got %d", len(it.Questions))
			}
		}
	}
	if !foundGo {
		t.Errorf("expected 'go' in skill prep items: %+v", plan.Items)
	}
}

func TestResumeSkillPrep_VisitorNeverQuotesHiddenSections(t *testing.T) {
	store := &fakeStore{
		resume: &Resume{
			ID:             "r1",
			OwnerProfileID: ownerID,
			IsPublic:       true,
			Mapping: json.RawMessage(`{
				"contact":{"name":"Alex Rivera","email":"alex@example.test"},
				"skills":[{"name":"Go","category":"Languages"}],
				"experience":[
					{
						"company":"Secret Employer",
						"role":"Staff Engineer",
						"bullets":[{"text":"Built confidential Go services at Secret Employer."}]
					}
				],
				"projects":[],
				"education":[],
				"presentation":{"hiddenSections":["experience"]}
			}`),
		},
	}
	h := newTestHandler(store, fakeProfiles{}, fakeAuth{p: paidProfile(otherID)}, nil)
	rec := serve(t, h, httptest.NewRequest(http.MethodPost, "/api/resumes/r1/skill-prep", strings.NewReader(`{}`)))
	if rec.Code != http.StatusOK {
		t.Fatalf("visitor status=%d body=%s", rec.Code, rec.Body.String())
	}
	if body := rec.Body.String(); strings.Contains(body, "Secret Employer") || strings.Contains(body, "confidential") {
		t.Fatalf("visitor plan quotes a hidden section: %s", body)
	}
}
