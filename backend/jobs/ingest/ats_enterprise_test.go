package ingest

import (
	"context"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
)

func TestEnterpriseATSAdaptersNormalizePublicBoards(t *testing.T) {
	tests := []struct {
		name       string
		routes     map[string]string
		fetch      func(context.Context) ([]RawJob, bool, error)
		title      string
		location   string
		apply      string
		externalID string
		remote     bool
		complete   bool
	}{
		{
			name:   "eightfold pcsx",
			routes: map[string]string{"qualcomm.eightfold.ai/api/pcsx/search": `{"status":200,"data":{"count":1,"positions":[{"id":446715779579,"displayJobId":"3083151","name":" ASIC Development Engineer ","locations":["San Diego, California, United States of America"],"department":"ASICS Engineering","postedTs":1794355200,"workLocationOption":"onsite","positionUrl":"/careers/job/446715779579"}]}}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchEightfold(ctx, "qualcomm.eightfold.ai/qualcomm.com")
			},
			title: "ASIC Development Engineer", location: "San Diego, California, United States of America",
			apply: "https://qualcomm.eightfold.ai/careers/job/446715779579", complete: true,
		},
		{
			name:   "eightfold numeric display job id",
			routes: map[string]string{"infineon.eightfold.ai/api/pcsx/search": `{"data":{"count":1,"positions":[{"id":446715779580,"displayJobId":3083152,"name":"Product Engineer","locations":["Austin, Texas, United States"],"postedTs":1794355200,"positionUrl":"/careers/job/446715779580"}]}}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchEightfold(ctx, "infineon.eightfold.ai/infineon.com")
			},
			title: "Product Engineer", location: "Austin, Texas, United States",
			apply: "https://infineon.eightfold.ai/careers/job/446715779580", externalID: "3083152", complete: true,
		},
		{
			name:   "oracle hcm",
			routes: map[string]string{"jpmc.fa.oraclecloud.com/hcmRestApi/resources/latest/recruitingCEJobRequisitions": `{"items":[{"TotalJobsCount":1,"requisitionList":[{"Id":"210773687","Title":"Software Engineer III","PostedDate":"2026-11-11","PrimaryLocation":"Plano, TX, United States","JobFamily":"Software Engineering","WorkplaceType":"Remote","WorkplaceTypeCode":"ORA_REMOTE"}]}]}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchOracleHCM(ctx, "jpmc.fa/CX_1001")
			},
			title: "Software Engineer III", location: "Plano, TX, United States",
			apply: "https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210773687", remote: true, complete: true,
		},
		{
			name:   "amazon",
			routes: map[string]string{"www.amazon.jobs/en/search.json": `{"hits":1,"jobs":[{"id_icims":"10601956","title":"Software Development Engineer, AWS","job_path":"/en/jobs/10601956/software-development-engineer-aws","normalized_location":"Seattle, Washington, USA","job_category":"Software Development","posted_date":"November 10, 2026"}]}`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchAmazon(ctx, "amazon")
			},
			title: "Software Development Engineer, AWS", location: "Seattle, Washington, United States",
			apply: "https://www.amazon.jobs/en/jobs/10601956/software-development-engineer-aws", complete: true,
		},
		{
			name:   "atlassian",
			routes: map[string]string{"www.atlassian.com/endpoint/careers/listings": `[{"id":27339,"title":"Senior Backend Engineer","locations":["Remote - UK - Remote","London - United Kingdom -   London,  EC1V United Kingdom"],"category":"Engineering","overview":"<p>Build Jira.</p>","portalJobPost":{"updatedDate":"2026-11-09 12:21 PM"}},{"id":0,"title":"broken"}]`},
			fetch: func(ctx context.Context) ([]RawJob, bool, error) {
				return FetchAtlassian(ctx, "atlassian")
			},
			title: "Senior Backend Engineer", location: "Remote, United Kingdom",
			apply: "https://www.atlassian.com/company/careers/details/27339", remote: true, complete: true,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			useRoutedFixtures(t, test.routes)
			jobs, complete, err := test.fetch(context.Background())
			if err != nil {
				t.Fatalf("fetch: %v", err)
			}
			if len(jobs) != 1 {
				t.Fatalf("jobs = %d, want 1", len(jobs))
			}
			job := jobs[0]
			if job.Title != test.title || job.Location != test.location || job.Remote != test.remote || job.ApplyURL != test.apply {
				t.Fatalf("normalized job = %#v", job)
			}
			if complete != test.complete {
				t.Fatalf("complete = %v, want %v", complete, test.complete)
			}
			if job.ExternalID == "" || job.ContentHash == "" || job.PostedAt.IsZero() {
				t.Fatalf("missing canonical fields: %#v", job)
			}
			if test.externalID != "" && job.ExternalID != test.externalID {
				t.Fatalf("external id = %q, want %q", job.ExternalID, test.externalID)
			}
		})
	}
}

// Older Eightfold sites refuse the pcsx search; the fetcher falls back to v2.
func TestEightfoldFallsBackToV2(t *testing.T) {
	var paths []string
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		paths = append(paths, request.URL.Path)
		status, body := http.StatusForbidden, `{}`
		if strings.HasSuffix(request.URL.Path, "/api/apply/v2/jobs") {
			status = http.StatusOK
			body = `{"count":1,"positions":[{"id":790298014263,"name":"AI Engineer 6","location":"Los Gatos,California,United States of America","department":"Data & Insights","t_create":1721692800,"display_job_id":"AJRT30201","work_location_option":"remote","canonicalPositionUrl":"https://explore.jobs.netflix.net/careers/job/790298014263"}]}`
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
	jobs, complete, err := FetchEightfold(context.Background(), "explore.jobs.netflix.net/netflix.com")
	if err != nil || !complete || len(jobs) != 1 {
		t.Fatalf("jobs = %v, complete = %v, err = %v", jobs, complete, err)
	}
	if job := jobs[0]; job.ExternalID != "AJRT30201" || !job.Remote || job.ApplyURL != "https://explore.jobs.netflix.net/careers/job/790298014263" {
		t.Fatalf("v2 job = %#v", job)
	}
	if len(paths) != 2 || !strings.HasSuffix(paths[0], "/api/pcsx/search") {
		t.Fatalf("requests = %v, want pcsx then v2", paths)
	}
}

func TestEnterpriseCappedListingsArePartial(t *testing.T) {
	eightfoldPage := `{"data":{"count":5000,"positions":[` + strings.TrimSuffix(strings.Repeat(`{"id":1,"displayJobId":"X","name":"Software Engineer","locations":["Redmond, WA"],"postedTs":1794355200},`, 10), ",") + `]}}`
	useRoutedFixtures(t, map[string]string{"apply.careers.microsoft.com": eightfoldPage})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, complete, _ := FetchEightfold(ctx, "apply.careers.microsoft.com/microsoft.com"); complete {
		t.Fatal("a capped Eightfold listing must be partial")
	}
}

// A 429 after the first page keeps the roles already read as a partial listing.
func TestEightfoldThrottleKeepsPartialListing(t *testing.T) {
	previous, gap := httpClient, eightfoldPageGap
	eightfoldPageGap = 0
	calls := 0
	page := `{"data":{"count":50,"positions":[` + strings.TrimSuffix(strings.Repeat(`{"id":7,"displayJobId":"J%d","name":"Software Engineer","locations":["Redmond, WA"],"postedTs":1794355200},`, 10), ",") + `]}}`
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		calls++
		if calls > 1 {
			return &http.Response{StatusCode: http.StatusTooManyRequests, Body: io.NopCloser(strings.NewReader(`{}`)), Request: request}, nil
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(page)), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient, eightfoldPageGap = previous, gap })
	jobs, complete, err := FetchEightfold(context.Background(), "apply.careers.microsoft.com/microsoft.com")
	if err != nil || complete || len(jobs) == 0 {
		t.Fatalf("jobs = %d, complete = %v, err = %v; want a partial listing", len(jobs), complete, err)
	}
}

func TestEnterpriseBoardTokens(t *testing.T) {
	for provider, valid := range map[string][]string{
		"eightfold": {"qualcomm.eightfold.ai/qualcomm.com", "apply.careers.microsoft.com/microsoft.com", "explore.jobs.netflix.net/netflix.com"},
		"oraclehcm": {"jpmc.fa/CX_1001", "eeho.fa.us2/CX_45001", "edbz.fa.us2/CX", "eofe.fa.us2/BNY-Careers", "fa-espx-saasfaprod1.fa.ocs/CX_1"},
		"amazon":    {"amazon"},
		"atlassian": {"atlassian"},
	} {
		for _, token := range valid {
			if !ValidBoardToken(provider, token) {
				t.Errorf("valid %s token %q was rejected", provider, token)
			}
		}
	}
	for provider, invalid := range map[string][]string{
		// A token must never aim ingest at a host outside the provider.
		"eightfold": {"evil.example.com/microsoft.com", "a.b.eightfold.ai/x.com", "qualcomm.eightfold.ai", "qualcomm.eightfold.ai/", "eightfold.ai/x.com", "qualcomm.eightfold.ai/../x"},
		"oraclehcm": {"jpmc", "jpmc.fa", "jpmc.fa/", "jpmc.example/CX_1", "jpmc.fa.us2/CX_1/extra", "JPMC.fa/CX_1", "jpmc.fa/CX 1", "jpmc.fa/-CX"},
		"amazon":    {"", "aws", "amazon.jobs"},
		"atlassian": {"", "Atlassian", "atlassian.com"},
	} {
		for _, token := range invalid {
			if ValidBoardToken(provider, token) {
				t.Errorf("invalid %s token %q was accepted", provider, token)
			}
		}
	}
}

func TestParseOracleHCMBoardURL(t *testing.T) {
	for raw, want := range map[string]string{
		"https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210773687":         "jpmc.fa/CX_1001",
		"https://eeho.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_45001/requisitions":     "eeho.fa.us2/CX_45001",
		"https://EDBZ.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en-US/sites/CX/job/25001234?mode=x": "edbz.fa.us2/CX",
		"https://eofe.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/BNY-Careers/jobs":          "eofe.fa.us2/BNY-Careers",
	} {
		got, ok := ParseATSBoardURL(raw)
		if !ok || got.Provider != "oraclehcm" || got.Token != want {
			t.Errorf("ParseATSBoardURL(%q) = %+v, %v; want oraclehcm/%s", raw, got, ok, want)
		}
	}
	for _, raw := range []string{
		"https://jpmc.fa.oraclecloud.com/",
		"https://www.oracle.com/careers/",
		"https://oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/1",
	} {
		if got, ok := ParseATSBoardURL(raw); ok {
			t.Errorf("ParseATSBoardURL(%q) = %+v, want no board", raw, got)
		}
	}
}

func TestLiveEnterpriseATSAdapters(t *testing.T) {
	if os.Getenv("LIVE_JOB_SOURCE_TEST") != "1" {
		t.Skip("LIVE_JOB_SOURCE_TEST not enabled")
	}
	boards := []struct{ provider, token string }{
		{"eightfold", "qualcomm.eightfold.ai/qualcomm.com"},
		{"eightfold", "explore.jobs.netflix.net/netflix.com"},
		{"oraclehcm", "jpmc.fa/CX_1001"},
		{"amazon", "amazon"},
		{"atlassian", "atlassian"},
	}
	// LIVE_JOB_BOARDS="workday|allstate.wd5/allstate_careers,oraclehcm|edbz.fa.us2/CX"
	// checks seeded boards instead.
	if extra := strings.TrimSpace(os.Getenv("LIVE_JOB_BOARDS")); extra != "" {
		boards = boards[:0]
		for _, item := range strings.Split(extra, ",") {
			provider, token, ok := strings.Cut(item, "|")
			provider, token = strings.TrimSpace(provider), strings.TrimSpace(token)
			if !ok || provider == "" || token == "" {
				t.Fatal("LIVE_JOB_BOARDS entries must have the form provider|board")
			}
			boards = append(boards, struct{ provider, token string }{provider, token})
		}
	}
	for _, test := range boards {
		t.Run(test.provider+"/"+test.token, func(t *testing.T) {
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			jobs, _, err := FetchBoardListing(ctx, test.provider, test.token)
			if err != nil {
				t.Fatalf("live fetch: %v", err)
			}
			if len(jobs) == 0 || jobs[0].Title == "" || jobs[0].ExternalID == "" || jobs[0].ApplyURL == "" {
				t.Fatalf("live fetch returned no usable jobs: %d", len(jobs))
			}
		})
	}
}
