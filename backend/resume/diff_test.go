package resume

import (
	"encoding/json"
	"testing"
)

func TestDiffResumeMappings(t *testing.T) {
	orig := Mapping{
		Summary: "Software engineer who works on web apps.",
		Experience: []Experience{
			{
				Role:    "Engineer",
				Company: "Acme Corp",
				Bullets: []Bullet{
					{Text: "Helped build backend APIs."},
					{Text: "Worked on database queries."},
				},
			},
		},
		Skills: []Skill{
			{Name: "JavaScript"},
			{Name: "React"},
		},
	}
	upd := Mapping{
		Summary: "Results-driven Software Engineer architecting high-scale distributed systems.",
		Experience: []Experience{
			{
				Role:    "Engineer",
				Company: "Acme Corp",
				Bullets: []Bullet{
					{Text: "Engineered low-latency Go microservices, improving throughput by [improved metric by X%]."},
					{Text: "Worked on database queries."},
					{Text: "Optimized PostgreSQL connection pool."},
				},
			},
		},
		Skills: []Skill{
			{Name: "Go"},
			{Name: "PostgreSQL"},
			{Name: "React"},
		},
	}

	origRaw, _ := json.Marshal(orig)
	updRaw, _ := json.Marshal(upd)

	changes, hasPlaceholders, err := DiffResumeMappings(origRaw, updRaw)
	if err != nil {
		t.Fatalf("DiffResumeMappings failed: %v", err)
	}

	if !hasPlaceholders {
		t.Fatal("expected hasPlaceholders to be true")
	}

	if len(changes) != 4 {
		// 1 summary + 1 edited bullet + 1 added bullet + 1 skills
		t.Fatalf("expected 4 changes, got %d: %+v", len(changes), changes)
	}

	// Verify bullet 1 has placeholder flagged
	foundPlaceholderBullet := false
	for _, c := range changes {
		if c.Path == "experience[0].bullets[0]" && c.Placeholder {
			foundPlaceholderBullet = true
		}
	}
	if !foundPlaceholderBullet {
		t.Fatal("expected experience[0].bullets[0] to be marked as placeholder")
	}
}

func TestDiffResumeMappings_MarkdownLinksNotPlaceholders(t *testing.T) {
	orig := Mapping{Summary: "Old summary"}
	upd := Mapping{
		Summary: "Engineered [Acme Portal](https://acme.org) with [FastAPI](https://fastapi.tiangolo.com)",
	}
	origRaw, _ := json.Marshal(orig)
	updRaw, _ := json.Marshal(upd)

	changes, hasPlaceholders, err := DiffResumeMappings(origRaw, updRaw)
	if err != nil {
		t.Fatalf("DiffResumeMappings failed: %v", err)
	}
	if hasPlaceholders {
		t.Fatalf("expected hasPlaceholders to be false for markdown links, got true")
	}
	if len(changes) != 1 || changes[0].Placeholder {
		t.Fatalf("expected 1 non-placeholder change, got %+v", changes)
	}
}

func TestDiffResumeMappings_EducationAndCertificationsAndDeletions(t *testing.T) {
	orig := Mapping{
		Summary: "Summary",
		Experience: []Experience{
			{
				Role:    "Engineer",
				Company: "Acme",
				Bullets: []Bullet{
					{Text: "Bullet 1"},
					{Text: "Bullet 2 (redundant)"},
				},
			},
			{
				Role:    "Junior Dev",
				Company: "Old Corp",
				Bullets: []Bullet{
					{Text: "Old bullet"},
				},
			},
		},
		Education: []Education{
			{School: "State University", Degree: "B.S. CS", Details: "GPA 3.5"},
		},
		Certifications: []Certification{
			{Name: "AWS Solutions Architect", Issuer: "Amazon"},
		},
	}
	upd := Mapping{
		Summary: "Summary",
		Experience: []Experience{
			{
				Role:    "Engineer",
				Company: "Acme",
				Bullets: []Bullet{
					{Text: "Bullet 1"},
				},
			},
		},
		Education: []Education{
			{School: "State University", Degree: "M.S. CS", Details: "Specialized in Distributed Systems"},
		},
		Certifications: []Certification{
			{Name: "AWS Solutions Architect", Issuer: "Amazon"},
			{Name: "CKS Kubernetes Security Specialist", Issuer: "Linux Foundation"},
		},
	}

	origRaw, _ := json.Marshal(orig)
	updRaw, _ := json.Marshal(upd)

	changes, _, err := DiffResumeMappings(origRaw, updRaw)
	if err != nil {
		t.Fatalf("DiffResumeMappings failed: %v", err)
	}

	// Expecting:
	// 1. Removed bullet in Experience[0]
	// 2. Removed role Experience[1]
	// 3. Updated Education[0]
	// 4. Added Certification[1]
	foundRemovedBullet := false
	foundRemovedRole := false
	foundUpdatedEdu := false
	foundAddedCert := false

	for _, c := range changes {
		if c.Path == "experience[0].bullets[1]" && c.After == "" {
			foundRemovedBullet = true
		}
		if c.Path == "experience[1]" && c.After == "" {
			foundRemovedRole = true
		}
		if c.Section == "education" && c.Path == "education[0]" {
			foundUpdatedEdu = true
		}
		if c.Section == "certifications" && c.Path == "certifications[1]" {
			foundAddedCert = true
		}
	}

	if !foundRemovedBullet {
		t.Error("expected removed bullet in experience[0]")
	}
	if !foundRemovedRole {
		t.Error("expected removed role in experience[1]")
	}
	if !foundUpdatedEdu {
		t.Error("expected updated education[0]")
	}
	if !foundAddedCert {
		t.Error("expected added certification[1]")
	}
}

func TestSkillAndBullet_PlainStringUnmarshal(t *testing.T) {
	raw := []byte(`{
		"skills": ["Go", "Kubernetes", {"name": "PostgreSQL", "weight": 5}],
		"experience": [{
			"company": "LinearBits",
			"role": "Staff Engineer",
			"bullets": ["Architected distributed job pipeline", {"text": "Reduced p99 latency to 12ms"}]
		}]
	}`)

	var m Mapping
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatalf("failed to unmarshal mapping with string skills and bullets: %v", err)
	}

	if len(m.Skills) != 3 || m.Skills[0].Name != "Go" || m.Skills[2].Name != "PostgreSQL" {
		t.Fatalf("skills unmarshaled incorrectly: %+v", m.Skills)
	}
	if len(m.Experience[0].Bullets) != 2 || m.Experience[0].Bullets[0].Text != "Architected distributed job pipeline" {
		t.Fatalf("bullets unmarshaled incorrectly: %+v", m.Experience[0].Bullets)
	}
}

// "No changes" must reach the client as [] — a null list crashed the review dialog.
func TestDiffResumeMappingsWithNoChangesIsAnEmptyList(t *testing.T) {
	same, err := json.Marshal(Mapping{Summary: "Same text."})
	if err != nil {
		t.Fatal(err)
	}
	changes, _, err := DiffResumeMappings(same, same)
	if err != nil {
		t.Fatal(err)
	}
	encoded, err := json.Marshal(changes)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != "[]" {
		t.Fatalf("no-change diff encodes as %s, want []", encoded)
	}
}

func TestDiffResumeMappings_LeadingBulletInsertionDoesNotShiftAllBullets(t *testing.T) {
	orig := Mapping{
		Experience: []Experience{
			{
				Role:    "Staff Engineer",
				Company: "Acme",
				Bullets: []Bullet{
					{Text: "Scaled ingestion pipeline to 1M events/sec."},
					{Text: "Cut p99 API latency by 40%."},
				},
			},
		},
	}
	upd := Mapping{
		Experience: []Experience{
			{
				Role:    "Staff Engineer",
				Company: "Acme",
				Bullets: []Bullet{
					{Text: "Led platform reliability architecture."},
					{Text: "Scaled ingestion pipeline to 1M events/sec."},
					{Text: "Cut p99 API latency by 40%."},
				},
			},
		},
	}
	origRaw, _ := json.Marshal(orig)
	updRaw, _ := json.Marshal(upd)
	changes, _, err := DiffResumeMappings(origRaw, updRaw)
	if err != nil {
		t.Fatalf("DiffResumeMappings failed: %v", err)
	}
	if len(changes) != 1 {
		t.Fatalf("expected 1 added bullet without shifting later bullets, got %d: %+v", len(changes), changes)
	}
	if changes[0].Before != "" || changes[0].After != "Led platform reliability architecture." || changes[0].Path != "experience[0].bullets[0]" {
		t.Fatalf("unexpected change: %+v", changes[0])
	}
}
