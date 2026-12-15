package resume

import (
	"encoding/json"
	"testing"
)

// A PDF import keeps the page's line wrapping, so each of these bullets
// arrives as two lines; the second line is a wrap, not a new bullet.
func TestBasicMappingJoinsWrappedBulletLines(t *testing.T) {
	raw := `Sam Rivera
sam@example.com

PROFESSIONAL EXPERIENCE
Senior Software Engineer (Freelance / Project-Based) | Linear Bits 2026-Present
• Build Linear Learn and Linear ERP from inception, implementing Go/PostgreSQL APIs, React/TypeScript clients, and
the data contracts that connect them.
• Develop tenant-aware ERP services for POS, inventory, and finance, plus guarded AI text/image APIs with per-tenant
budgets and rate limits.
• Build Python/FastAPI ML services for Learn and ERP with a shared model registry, MLflow/Prefect training workflows,
holdout evaluation, and readiness-gated inference.
`
	rawJSON, err := BasicMappingFromText(raw, "Sam_Rivera")
	if err != nil {
		t.Fatal(err)
	}
	var m Mapping
	if err := json.Unmarshal(rawJSON, &m); err != nil {
		t.Fatal(err)
	}
	if len(m.Experience) != 1 {
		t.Fatalf("experience entries = %d, want 1: %+v", len(m.Experience), m.Experience)
	}
	want := []string{
		"Build Linear Learn and Linear ERP from inception, implementing Go/PostgreSQL APIs, React/TypeScript clients, and the data contracts that connect them.",
		"Develop tenant-aware ERP services for POS, inventory, and finance, plus guarded AI text/image APIs with per-tenant budgets and rate limits.",
		"Build Python/FastAPI ML services for Learn and ERP with a shared model registry, MLflow/Prefect training workflows, holdout evaluation, and readiness-gated inference.",
	}
	got := m.Experience[0].Bullets
	if len(got) != len(want) {
		t.Fatalf("bullets = %d, want %d: %+v", len(got), len(want), got)
	}
	for i := range want {
		if got[i].Text != want[i] {
			t.Fatalf("bullet %d = %q, want %q", i, got[i].Text, want[i])
		}
	}
}

func TestAppendBulletLineKeepsSeparateUnmarkedBullets(t *testing.T) {
	var bullets []Bullet
	for _, line := range []string{"Led the Kubernetes migration", "Reduced cloud spend 30%", "and kept p99 under 80 ms"} {
		bullets = appendBulletLine(bullets, line, false)
	}
	if len(bullets) != 2 || bullets[1].Text != "Reduced cloud spend 30% and kept p99 under 80 ms" {
		t.Fatalf("unmarked bullets = %+v", bullets)
	}
	bullets = nil
	for _, line := range []string{"• Shipped the billing rewrite.", "Owned on-call for payments"} {
		bullets = appendBulletLine(bullets, line, true)
	}
	if len(bullets) != 2 {
		t.Fatalf("a finished sentence absorbed the next line: %+v", bullets)
	}
}
