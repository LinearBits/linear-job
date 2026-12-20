package jobs

import (
	"strings"
	"testing"
)

func TestExtensionCompanySlugKeepsCompaniesApart(t *testing.T) {
	if got := extensionCompanySlug("Acme Robotics"); got != "ext-acme-robotics" {
		t.Fatalf("plain slug = %q, want the one existing rows use", got)
	}
	long := strings.Repeat("international ", 5)
	for _, pair := range [][2]string{
		{"株式会社日立", "株式会社東芝"},
		{"Zoë Labs", "Zoé Labs"},
		{long + "shipping", long + "banking"},
	} {
		a, b := extensionCompanySlug(pair[0]), extensionCompanySlug(pair[1])
		if a == b {
			t.Errorf("%q and %q share the slug %q", pair[0], pair[1], a)
		}
		if a != extensionCompanySlug(pair[0]) {
			t.Errorf("the slug of %q is not stable", pair[0])
		}
	}
}
