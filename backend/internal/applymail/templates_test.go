package applymail

import (
	"strings"
	"testing"
)

func TestHasUnresolvedTemplateFields(t *testing.T) {
	cases := []struct {
		name string
		in   string
		want bool
	}{
		{"plain text", "Thanks for speaking with me today.", false},
		{"editorial sic", "The memo said \"recieve\" [sic] twice.", false},
		{"markdown link", "See my [portfolio](https://example.com) for work.", false},
		{"numeric citation", "Results matched prior work [1] and [2-3].", false},
		{"index expression", "Fixed items[i] lookup.", false},
		{"double bracket", "Hi [[Hiring Manager]], excited to apply.", true},
		{"double brace", "Hi {{first_name}}, following up.", true},
		{"single bracket slot", "I would love to join [Company Name].", true},
		{"closing stray bracket", "Hello world]]", true},
		{"closing stray brace", "Hello world}}", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := HasUnresolvedTemplateFields(tc.in); got != tc.want {
				t.Fatalf("HasUnresolvedTemplateFields(%q) = %v, want %v", tc.in, got, tc.want)
			}
		})
	}
}

func TestUnfinishedTemplateMessage(t *testing.T) {
	if got := UnfinishedTemplateMessage("Excited to join [Company Name]."); !strings.Contains(got, "[Company Name]") || !strings.Contains(got, "before sending.") {
		t.Fatalf("unexpected slot message: %q", got)
	}
	if got := UnfinishedTemplateMessage("Hi [[name]]."); !strings.Contains(got, "[[detail]]") || !strings.Contains(got, "before sending.") {
		t.Fatalf("unexpected detail message: %q", got)
	}
}
