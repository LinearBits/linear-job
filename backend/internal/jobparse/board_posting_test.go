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
