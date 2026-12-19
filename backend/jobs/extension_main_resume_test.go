package jobs

import (
	"encoding/json"
	"slices"
	"testing"
	"time"
)

func TestBuildMainResumeSnapshotFromMapping(t *testing.T) {
	mapping := json.RawMessage(`{
		"contact": {"name": "Sam Rivera", "headline": "Senior Backend Engineer"},
		"skills": [
			{"name": "Golang", "category": "Languages"},
			{"name": "PostgreSQL", "category": "Databases"},
			{"name": "Kubernetes", "category": "Infrastructure"}
		],
		"experience": [
			{
				"company": "Acme Corp",
				"role": "Senior Software Engineer",
				"start": "2021-01",
				"end": "Present",
				"bullets": [{"text": "Built distributed microservices in Go with Postgres and AWS EKS."}]
			}
		]
	}`)
	now := time.Date(2026, 12, 19, 12, 0, 0, 0, time.UTC)
	snap := buildMainResumeSnapshotFromMapping("res-1", "var-1", "Main SWE", mapping, now)
	if snap == nil {
		t.Fatal("expected snapshot")
	}
	if snap.ID != "res-1" || snap.VariantID != "var-1" || snap.Title != "Main SWE" {
		t.Fatalf("unexpected identity: %+v", snap)
	}
	if snap.VersionHash == "" {
		t.Fatal("expected versionHash")
	}
	for _, want := range []string{"go", "postgresql", "kubernetes"} {
		if !slices.Contains(snap.Skills, want) {
			t.Fatalf("expected skill %q in %v", want, snap.Skills)
		}
	}
	if len(snap.TargetRoles) == 0 {
		t.Fatalf("expected targetRoles, got empty")
	}
	if snap.Seniority == "" {
		t.Fatalf("expected seniority inferred")
	}
}
