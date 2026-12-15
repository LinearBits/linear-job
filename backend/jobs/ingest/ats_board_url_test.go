package ingest

import "testing"

func TestParseATSBoardURL(t *testing.T) {
	cases := []struct {
		raw      string
		provider string
		token    string
		ok       bool
	}{
		{"https://boards.greenhouse.io/stripe/jobs/123", "greenhouse", "stripe", true},
		{"https://boards-api.greenhouse.io/v1/boards/stripe/jobs?content=true", "greenhouse", "stripe", true},
		{"https://jobs.lever.co/palantir/abc", "lever", "palantir", true},
		{"https://jobs.ashbyhq.com/notion", "ashby", "notion", true},
		{"https://apply.workable.com/acme/j/ABC", "workable", "acme", true},
		{"https://acme.recruitee.com/o/eng", "recruitee", "acme", true},
		{"https://www.linkedin.com/jobs/view/123", "", "", false},
		{"https://www.indeed.com/viewjob?jk=1", "", "", false},
		{"https://example.com/careers", "", "", false},
		{"https://boards.greenhouse.io/embed/job_app?for=stripe&token=123", "greenhouse", "stripe", true},
		{"https://job-boards.greenhouse.io/embed/job_board?for=acme", "greenhouse", "acme", true},
		{"https://boards.greenhouse.io/embed/job_app?token=123", "", "", false},
		{"https://jobs.workable.com/view/abc123/engineer", "", "", false},
		{"https://apply.workable.com/j/ABC123", "", "", false},
	}
	for _, tc := range cases {
		got, ok := ParseATSBoardURL(tc.raw)
		if ok != tc.ok {
			t.Fatalf("%q ok=%v want %v", tc.raw, ok, tc.ok)
		}
		if !ok {
			continue
		}
		if got.Provider != tc.provider || got.Token != tc.token {
			t.Fatalf("%q → %+v, want %s/%s", tc.raw, got, tc.provider, tc.token)
		}
	}
}
