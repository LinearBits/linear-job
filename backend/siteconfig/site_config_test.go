package siteconfig

import (
	"reflect"
	"strings"
	"testing"
)

const testChromeListing = "https://chromewebstore.google.com/detail/linear-job-companion/lcjpmhejmdalhfmnomhkiaknlhdahfig"

func publicSiteConfig(raw map[string]any) map[string]any {
	jobs, ok := raw["jobs"].(map[string]any)
	if !ok {
		return nil
	}
	return map[string]any{"jobs": Public(jobs)}
}

func TestSanitizePublicSiteConfigJobs(t *testing.T) {
	public := publicSiteConfig(map[string]any{
		"jobs": map[string]any{
			"extensionStores": map[string]any{
				"chrome":  " " + testChromeListing + " ",
				"edge":    testChromeListing, // the wrong store's host
				"firefox": "http://addons.mozilla.org/firefox/addon/x/",
				"safari":  "https://user:pw@apps.apple.com/app/x",
				"opera":   "https://addons.opera.com/x",
			},
			"defaultView":   "grid",
			"defaultSort":   "salary",
			"featuredRoles": []any{"ai", "backend"}, // retired key is dropped
			"operatorNote":  "must-not-leak",
		},
	})
	jobs, ok := public["jobs"].(map[string]any)
	if !ok {
		t.Fatalf("jobs block not published: %#v", public)
	}
	want := map[string]any{
		"extensionStores": map[string]any{"chrome": testChromeListing},
		"defaultView":     "grid",
		"defaultSort":     "salary",
	}
	if !reflect.DeepEqual(jobs, want) {
		t.Fatalf("jobs = %#v, want %#v", jobs, want)
	}
}

func TestSanitizePublicSiteConfigJobsDropsUnusableFields(t *testing.T) {
	// Absent stays absent so the learner app keeps its defaults.
	if _, present := publicSiteConfig(map[string]any{})["jobs"]; present {
		t.Fatal("jobs published without a stored block")
	}
	if _, present := publicSiteConfig(map[string]any{"jobs": "on"})["jobs"]; present {
		t.Fatal("a non-object jobs value was published")
	}
	jobs, _ := publicSiteConfig(map[string]any{
		"jobs": map[string]any{
			"extensionStores": "chrome",
			"defaultView":     "table",
			"defaultSort":     "distance",
		},
	})["jobs"].(map[string]any)
	if len(jobs) != 0 {
		t.Fatalf("unusable fields published: %#v", jobs)
	}
}

func TestSanitizePublicSiteConfigJobsKeepsExplicitlyDisabledStores(t *testing.T) {
	public := publicSiteConfig(map[string]any{
		"jobs": map[string]any{
			"extensionStores": map[string]any{
				"chrome": " ",
				"edge":   "https://invalid.example/addons/detail",
			},
		},
	})
	jobs := public["jobs"].(map[string]any)
	if want := map[string]any{"chrome": ""}; !reflect.DeepEqual(jobs["extensionStores"], want) {
		t.Fatalf("extensionStores = %#v, want %#v", jobs["extensionStores"], want)
	}
}

func TestValidateJobsSiteConfigPatch(t *testing.T) {
	for _, good := range []map[string]any{
		{},
		{
			"extensionStores": map[string]any{
				"chrome":  testChromeListing,
				"edge":    "https://microsoftedge.microsoft.com/addons/detail/linear-job/abc",
				"firefox": "",
				"safari":  "https://apps.apple.com/app/linear-job/id1",
			},
			"defaultView": "list",
			"defaultSort": "ghost",
		},
	} {
		if err := ValidatePatch(good); err != nil {
			t.Fatalf("rejected %#v: %v", good, err)
		}
	}

	for _, tc := range []struct {
		jobs any
		want string
	}{
		{"on", "jobs must be an object"},
		{map[string]any{"theme": "dark"}, `unknown jobs field "theme"`},
		{map[string]any{"featuredRoles": []any{"backend"}}, `unknown jobs field "featuredRoles"`},
		{map[string]any{"extensionStores": []any{}}, "jobs.extensionStores must be an object"},
		{map[string]any{"extensionStores": map[string]any{"opera": ""}}, `unknown jobs.extensionStores field "opera"`},
		{map[string]any{"extensionStores": map[string]any{"edge": testChromeListing}}, "jobs.extensionStores.edge must be empty or an https link on microsoftedge.microsoft.com"},
		{map[string]any{"extensionStores": map[string]any{"chrome": "http://chromewebstore.google.com/detail/x"}}, "jobs.extensionStores.chrome"},
		{map[string]any{"extensionStores": map[string]any{"chrome": "javascript:alert(1)"}}, "jobs.extensionStores.chrome"},
		{map[string]any{"extensionStores": map[string]any{"chrome": "https://chromewebstore.google.com:8443/x"}}, "jobs.extensionStores.chrome"},
		{map[string]any{"extensionStores": map[string]any{"chrome": "https://chromewebstore.google.com/" + strings.Repeat("x", maxJobsStoreURL)}}, "jobs.extensionStores.chrome"},
		{map[string]any{"extensionStores": map[string]any{"firefox": 3}}, "jobs.extensionStores.firefox"},
		{map[string]any{"defaultView": "table"}, "jobs.defaultView must be list or grid"},
		{map[string]any{"defaultSort": "distance"}, "jobs.defaultSort must be one of fresh, relevance, posted, salary, ghost, company"},
		{map[string]any{"defaultSort": 1}, "jobs.defaultSort"},
	} {
		err := ValidatePatch(tc.jobs)
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("jobs %#v: err=%v, want it to mention %q", tc.jobs, err, tc.want)
		}
	}
}
