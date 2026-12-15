package resume

import (
	"strings"
	"testing"
	"time"
)

func TestPDFSanitizeTurnsStoredLineBreaksIntoSpaces(t *testing.T) {
	in := "Built an\nOpenRTB v2 broker on Kubernetes, and\r\nPostgreSQL with Python ML\rinfrastructure."
	want := "Built an OpenRTB v2 broker on Kubernetes, and PostgreSQL with Python ML infrastructure."
	if got := strings.Join(strings.Fields(pdfSanitize(in)), " "); got != want {
		t.Fatalf("pdfSanitize = %q, want %q", got, want)
	}
}

// The summary of a PDF import keeps the source's line breaks; every PDF
// template must render them as word boundaries, never glue the words.
func TestPDFExportKeepsWordsApartAcrossStoredLineBreaks(t *testing.T) {
	summary := "Built an\nOpenRTB v2 broker serving 40k QPS on Kubernetes, and\nPostgreSQL-backed reporting for the Python ML\ninfrastructure."
	for _, templateID := range []string{"", classicSerifTemplateID, originalTemplateID} {
		t.Run("template="+templateID, func(t *testing.T) {
			pdf := buildPDFString(t, Mapping{
				TemplateID: templateID,
				Contact:    Contact{Name: "Sam Rivera"},
				Summary:    summary,
			})
			for _, glued := range []string{"anOpenRTB", "andPostgreSQL", "MLinfrastructure"} {
				if strings.Contains(pdf, glued) {
					t.Fatalf("PDF glued words across a line break: found %q", glued)
				}
			}
			if !strings.Contains(pdf, "OpenRTB") || !strings.Contains(pdf, "infrastructure.") {
				t.Fatal("summary text missing from the PDF")
			}
		})
	}
}

// A word wider than the measure is broken by character; the break must stay
// linear so one long token cannot pin a core for the whole export.
func TestPDFExportBreaksVeryLongWordQuickly(t *testing.T) {
	word := strings.Repeat("x", 20000)
	done := make(chan string, 1)
	go func() {
		done <- buildPDFString(t, Mapping{TemplateID: originalTemplateID, Contact: Contact{Name: "Sam Rivera"}, Summary: word})
	}()
	select {
	case pdf := <-done:
		if got := strings.Count(pdf, "x"); got < len(word) {
			t.Fatalf("long word lost characters: %d of %d", got, len(word))
		}
	case <-time.After(10 * time.Second):
		t.Fatal("breaking a 20k-character word took over 10s")
	}
}
