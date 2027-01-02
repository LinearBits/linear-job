package resume

import (
	"encoding/json"
	"testing"
)

func TestResumeImpactAuditScoring(t *testing.T) {
	t.Parallel()
	strong := json.RawMessage(`{
		"summary":"Staff backend engineer specializing in Go and PostgreSQL.",
		"contact":{"name":"Ada Lovelace","email":"ada@example.com"},
		"skills":[{"name":"Go"},{"name":"PostgreSQL"},{"name":"Kubernetes"}],
		"experience":[{
			"company":"Acme",
			"role":"Staff Engineer",
			"bullets":[
				{"text":"Architected multi-region payment ledger handling 45,000 requests/sec and cutting p99 latency by 62%."},
				{"text":"Reduced cloud compute spend by $420,000 annually by migrating 14 services to Go."},
				{"text":"Responsible for helping team with miscellaneous bugs."}
			]
		}]
	}`)

	audit := AuditResumeMapping("res-1", "Staff Go", strong, "")
	if audit.TotalBullets != 3 || audit.QuantifiedBullets != 2 || audit.StrongVerbPct != 66 {
		t.Fatalf("unexpected counts: %+v", audit)
	}
	if audit.OverallScore < 65 || len(audit.BulletFindings) != 1 {
		t.Fatalf("expected 1 weak bullet finding and strong overall score, got %+v", audit)
	}
	if audit.BulletFindings[0].HasMetric || audit.BulletFindings[0].StrongVerb {
		t.Fatalf("expected third bullet flagged for missing metric and passive start: %+v", audit.BulletFindings[0])
	}
}
