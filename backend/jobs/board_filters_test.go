package jobs

import (
	"slices"
	"testing"
)

func TestQSkillParamOnlyNamesKnownSkills(t *testing.T) {
	for in, want := range map[string]string{
		"golang": "go", "C#": "c#", "c++": "c++", "k8s": "kubernetes", "Rust": "rust",
		"software engineer": "", "engineer -senior": "", "": "  ",
	} {
		if in == "" {
			want = ""
		}
		if got := qSkillParam(in); got != want {
			t.Errorf("qSkillParam(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestNormalizeGlobalCountryResolvesCodesAndAliases(t *testing.T) {
	for in, want := range map[string]string{
		"": "", "all": "", "Worldwide": "", "US": "United States", "us": "United States",
		"united states": "United States", "UK": "United Kingdom", "GB": "United Kingdom",
		"DE": "Germany", "ca": "Canada", "IN": "India", "Germany": "Germany",
	} {
		if got := normalizeGlobalCountry(in); got != want {
			t.Errorf("normalizeGlobalCountry(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestAppendNormalizedValuesKeepsCommaNames(t *testing.T) {
	got := appendNormalizedValues(splitNormalizedList("acme,Stripe", false), []string{"Toast, Inc.", "stripe", " "})
	if !slices.Equal(got, []string{"acme", "stripe", "toast, inc."}) {
		t.Fatalf("appendNormalizedValues = %v", got)
	}
}
