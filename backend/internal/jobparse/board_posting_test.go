package jobparse

import "testing"

func TestBoardPostingID(t *testing.T) {
	for link, want := range map[string]string{
		"https://linkedin.com/jobs/view/4012345678":                                "4012345678",
		"https://linkedin.com/jobs/view/senior-engineer-at-acme-4012345678/?x=1":   "4012345678",
		"https://www.linkedin.com/jobs/search?currentJobId=4012345678&keywords=go": "4012345678",
		"https://linkedin.com/jobs/collections/recommended?currentJobId=77":        "77",
		"https://linkedin.com/feed?currentJobId=77":                                "",
		"https://indeed.com/viewjob?jk=abc123":                                     "abc123",
		"https://de.indeed.com/jobs?q=go&vjk=abc123":                               "abc123",
		"https://glassdoor.com/job-listing/engineer.htm?jl=100":                    "100",
		"https://careers.acme.com/jobs/view/12?currentJobId=9":                     "",
		"https://notlinkedin.com/jobs/view/12":                                     "",
		"":                                                                         "",
	} {
		if got := BoardPostingID(link); got != want {
			t.Errorf("BoardPostingID(%q) = %q, want %q", link, got, want)
		}
	}
}

func TestBoardAdURL(t *testing.T) {
	for link, want := range map[string]string{
		"https://linkedin.com/jobs/search?currentJobId=77&keywords=go": "https://linkedin.com/jobs/view/77",
		"https://uk.linkedin.com/jobs/collections/top?currentJobId=77": "https://uk.linkedin.com/jobs/view/77",
		"https://linkedin.com/jobs/view/77":                            "https://linkedin.com/jobs/view/77",
		"https://linkedin.com/jobs/search?keywords=go":                 "https://linkedin.com/jobs/search?keywords=go",
		"https://linkedin.com/jobs/search?currentJobId=7%2F..%2Fx":     "https://linkedin.com/jobs/search?currentJobId=7%2F..%2Fx",
		"https://de.indeed.com/jobs?q=go&vjk=abc123":                   "https://de.indeed.com/viewjob?jk=abc123",
		"https://indeed.com/viewjob?jk=abc123":                         "https://indeed.com/viewjob?jk=abc123",
		"https://careers.acme.com/jobs?vjk=1":                          "https://careers.acme.com/jobs?vjk=1",
	} {
		if got := BoardAdURL(link); got != want {
			t.Errorf("BoardAdURL(%q) = %q, want %q", link, got, want)
		}
	}
}

func TestSameJobSite(t *testing.T) {
	for _, pair := range [][2]string{
		{"https://www.acme.com/a", "https://acme.com/b"},
		{"https://uk.linkedin.com/jobs/view/1", "https://linkedin.com/jobs/view/2"},
		{"https://uk.indeed.com/viewjob?jk=1", "https://indeed.com/viewjob?jk=2"},
		{"https://job-boards.greenhouse.io/acme/jobs/1", "https://boards.greenhouse.io/Acme/jobs/2"},
	} {
		if !SameJobSite(pair[0], pair[1]) {
			t.Errorf("%q and %q are one site", pair[0], pair[1])
		}
	}
	for _, pair := range [][2]string{
		{"https://linkedin.com/jobs/view/1", "https://indeed.com/viewjob?jk=1"},
		{"https://boards.greenhouse.io/acme/jobs/1", "https://job-boards.greenhouse.io/globex/jobs/1"},
		{"https://careers.acme.com/1", "https://jobs.acme.com/1"},
		{"", ""},
	} {
		if SameJobSite(pair[0], pair[1]) {
			t.Errorf("%q and %q are two sites", pair[0], pair[1])
		}
	}
}
