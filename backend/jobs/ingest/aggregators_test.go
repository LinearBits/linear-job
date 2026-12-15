package ingest

import "testing"

func TestNormalizeCompanyName(t *testing.T) {
	tests := []struct {
		name string
		in   string
		want string
	}{
		{name: "leading and trailing spaces", in: "  Acme Corp  ", want: "Acme Corp"},
		{name: "collapses internal runs", in: "Acme   Corp", want: "Acme Corp"},
		{name: "tabs and newlines become single space", in: "Acme\t\nCorp", want: "Acme Corp"},
		{name: "already clean is untouched", in: "Acme Corp", want: "Acme Corp"},
		{name: "empty stays empty", in: "", want: ""},
		{name: "whitespace only collapses to empty", in: "   \t ", want: ""},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := normalizeCompanyName(tc.in); got != tc.want {
				t.Errorf("normalizeCompanyName(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}
}

// slug composes normalizeCompanyName + companySlug exactly as the poll loop
// does, so the assertions reflect the real end-to-end mapping.
func slug(source, name string) string {
	return companySlug(source, normalizeCompanyName(name))
}

func TestCompanySlug(t *testing.T) {
	// Collision: every spelling below must map to the same source-scoped slug.
	// Legal suffixes (Inc/LLC/Corp/...) are stripped, casing is folded, and
	// runs of punctuation/whitespace collapse to a single hyphen.
	collisions := []struct {
		group string
		names []string
		want  string
	}{
		{
			group: "acme with assorted legal suffixes",
			names: []string{
				"Acme",
				"acme",
				"  ACME  ",
				"Acme Inc",
				"Acme, Inc.",
				"ACME LLC",
				"Acme Corporation",
			},
			want: "arbeitnow-acme",
		},
		{
			group: "punctuation and whitespace variants",
			names: []string{
				"Acme Soft",
				"Acme-Soft",
				"Acme.Soft",
				"Acme   Soft",
				"acme soft",
			},
			want: "arbeitnow-acme-soft",
		},
	}
	for _, c := range collisions {
		t.Run(c.group, func(t *testing.T) {
			for _, n := range c.names {
				if got := slug("arbeitnow", n); got != c.want {
					t.Errorf("slug(arbeitnow, %q) = %q, want %q", n, got, c.want)
				}
			}
		})
	}

	// Source scoping: the same employer name on two sources stays two rows.
	t.Run("source scoped", func(t *testing.T) {
		a := slug("arbeitnow", "Acme")
		b := slug("jobicy", "Acme")
		if a == b {
			t.Errorf("expected different slugs across sources, both = %q", a)
		}
		if a != "arbeitnow-acme" || b != "jobicy-acme" {
			t.Errorf("got %q and %q, want arbeitnow-acme and jobicy-acme", a, b)
		}
	})

	// Empty / unsluggable names fall back to "<source>-unknown".
	t.Run("unknown fallback", func(t *testing.T) {
		for _, n := range []string{"", "   ", "!!!", "Inc"} {
			if got := slug("remoteok", n); got != "remoteok-unknown" {
				t.Errorf("slug(remoteok, %q) = %q, want remoteok-unknown", n, got)
			}
		}
	})
}
