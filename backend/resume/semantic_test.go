package resume

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBuildResumeChunksUsesCanonicalSectionsAndExcludesContactPII(t *testing.T) {
	mapping, err := json.Marshal(Mapping{
		Contact:    Contact{Email: "private@example.com", Phone: "+1 555 555 1212"},
		Summary:    "Platform engineer",
		Skills:     []Skill{{Name: "Go", Tags: []string{"go", "postgres"}}},
		Experience: []Experience{{Company: "Acme", Role: "Engineer", Bullets: []Bullet{{Text: "Built reliable APIs"}}}},
	})
	if err != nil {
		t.Fatal(err)
	}

	chunks := BuildResumeChunks(mapping, "ignored fallback")
	if len(chunks) != 3 {
		t.Fatalf("chunk count = %d, want 3", len(chunks))
	}
	joined := ""
	for i, chunk := range chunks {
		if chunk.Ordinal != i || chunk.ContentHash == "" || chunk.TokenCount == 0 {
			t.Fatalf("invalid chunk metadata: %+v", chunk)
		}
		joined += chunk.Content
	}
	if strings.Contains(joined, "private@example.com") || strings.Contains(joined, "555 1212") {
		t.Fatalf("contact PII leaked into chunks: %q", joined)
	}
}

func TestBuildResumeChunksFallsBackToRedactedSectionTextAndBoundsChunkSize(t *testing.T) {
	raw := "Jane Doe\nprivate@example.com\n+1 555 555 1212\nAustin, TX\nSUMMARY\n" +
		strings.Repeat("achievement ", 500) +
		"\nReferences: private@example.com | +1 555 555 1212 | linkedin.com/in/jane"
	mapping, err := json.Marshal(Mapping{Contact: Contact{
		Name: "Jane Doe", Email: "private@example.com", Phone: "+1 555 555 1212",
		Location: "Austin, TX", Links: []string{"linkedin.com/in/jane"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	chunks := BuildResumeChunks(mapping, raw)
	if len(chunks) < 2 {
		t.Fatalf("chunk count = %d, want multiple bounded chunks", len(chunks))
	}
	joined := ""
	for _, chunk := range chunks {
		if got := len([]rune(chunk.Content)); got > maxResumeChunkRunes {
			t.Fatalf("chunk length = %d, max %d", got, maxResumeChunkRunes)
		}
		joined += chunk.Content
	}
	for _, private := range []string{"Jane Doe", "private@example.com", "555 1212", "Austin, TX", "linkedin.com/in/jane"} {
		if strings.Contains(joined, private) {
			t.Fatalf("raw fallback leaked %q: %q", private, joined)
		}
	}
}

func TestBuildResumeChunksOmitsUnstructuredRawFallback(t *testing.T) {
	chunks := BuildResumeChunks(json.RawMessage(`{}`), "Jane Doe\nprivate@example.com\nAustin, TX")
	if len(chunks) != 0 {
		t.Fatalf("unstructured contact block produced chunks: %+v", chunks)
	}
}
