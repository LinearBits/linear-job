package careersite

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"
)

var testNow = time.Date(2026, 12, 21, 12, 0, 0, 0, time.UTC)

type transport func(*http.Request) (int, string)

func (f transport) RoundTrip(req *http.Request) (*http.Response, error) {
	status, body := f(req)
	return &http.Response{
		StatusCode: status, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{"Location": {"https://evil.test/"}}, Request: req,
	}, nil
}

func readerFor(f transport) *Reader {
	r := NewReader(f)
	r.now = func() time.Time { return testNow }
	for _, l := range r.lanes {
		l.gap = 0
	}
	return r
}

func TestReadBoards(t *testing.T) {
	cases := []struct {
		provider, token, endpoint, answer string
		first                             Opening
		total, remote                     int
		fresh                             *int
		mix                               []Count
	}{
		{
			provider: "greenhouse", token: "acme", endpoint: "https://boards-api.greenhouse.io/v1/boards/acme/jobs",
			answer: `{"meta":{"total":2},"jobs":[
				{"title":"Account Executive","absolute_url":"http://acme.com/jobs?gh_jid=1","location":{"name":"Austin, TX"},"first_published":"2026-01-05T10:00:00-05:00"},
				{"title":"Senior Backend Engineer","absolute_url":"https://acme.com/jobs?gh_jid=2","location":{"name":"Remote - US"},"first_published":"2026-12-20T10:00:00-05:00"}]}`,
			first: Opening{Title: "Senior Backend Engineer", URL: "https://acme.com/jobs?gh_jid=2", Location: "Remote - US", Remote: true, PostedAt: time.Date(2026, 12, 20, 15, 0, 0, 0, time.UTC)},
			total: 2, remote: 1, fresh: new(1), mix: []Count{{"Backend", 1}},
		},
		{
			provider: "ashby", token: "acme", endpoint: "https://api.ashbyhq.com/posting-api/job-board/acme",
			answer: `{"jobs":[
				{"title":"Data Engineer","jobUrl":"https://jobs.ashbyhq.com/acme/1","location":"Berlin","department":"Data","publishedAt":"2026-12-01T00:00:00.000+00:00","isRemote":true,"workplaceType":"Hybrid","isListed":true,"descriptionHtml":"<p>long</p>"},
				{"title":"Unlisted","jobUrl":"https://jobs.ashbyhq.com/acme/2","publishedAt":"2026-12-20T00:00:00.000+00:00","isListed":false}],"apiVersion":"1"}`,
			first: Opening{Title: "Data Engineer", URL: "https://jobs.ashbyhq.com/acme/1", Location: "Berlin", PostedAt: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)},
			total: 1, remote: 0, fresh: new(0), mix: []Count{{"Data", 1}},
		},
		{
			provider: "lever", token: "acme", endpoint: "https://api.lever.co/v0/postings/acme?mode=json",
			answer: `[{"text":"DevOps Engineer","hostedUrl":"https://jobs.lever.co/acme/1","createdAt":1797760800000,"workplaceType":"remote","categories":{"location":"London","team":"Platform"},"descriptionPlain":"long"}]`,
			first:  Opening{Title: "DevOps Engineer", URL: "https://jobs.lever.co/acme/1", Location: "London", Remote: true, PostedAt: time.UnixMilli(1797760800000).UTC()},
			total:  1, remote: 1, fresh: new(1), mix: []Count{{"Cloud & DevOps", 1}},
		},
		{
			provider: "workable", token: "acme", endpoint: "https://apply.workable.com/api/v1/widget/accounts/acme",
			answer: `{"name":"Acme","description":null,"jobs":[{"title":"QA Engineer","url":"https://apply.workable.com/j/1","city":"Athens","country":"Greece","telecommuting":false,"published_on":"2026-12-19"}]}`,
			first:  Opening{Title: "QA Engineer", URL: "https://apply.workable.com/j/1", Location: "Athens, Greece", PostedAt: time.Date(2026, 12, 19, 0, 0, 0, 0, time.UTC)},
			total:  1, remote: 0, fresh: new(1), mix: []Count{{"QA & testing", 1}},
		},
		{
			provider: "rippling", token: "acme", endpoint: "https://api.rippling.com/platform/api/ats/v1/board/acme/jobs",
			answer: `[{"name":"Office Manager","url":"https://ats.rippling.com/acme/jobs/1","department":{"label":"Ops"},"workLocation":{"label":"Remote (US)"}}]`,
			first:  Opening{Title: "Office Manager", URL: "https://ats.rippling.com/acme/jobs/1", Location: "Remote (US)", Remote: true},
			total:  1, remote: 1, mix: []Count{},
		},
	}
	for _, tc := range cases {
		t.Run(tc.provider, func(t *testing.T) {
			r := readerFor(func(req *http.Request) (int, string) {
				if req.URL.String() != tc.endpoint {
					t.Errorf("read %s, want %s", req.URL, tc.endpoint)
				}
				return http.StatusOK, tc.answer
			})
			board, err := r.Read(context.Background(), Company{Slug: "acme", Provider: tc.provider, Token: tc.token})
			if err != nil {
				t.Fatal(err)
			}
			if board.Total != tc.total || *board.Remote != tc.remote || !reflect.DeepEqual(board.New, tc.fresh) {
				t.Errorf("counts = %d total, %v remote, %v new", board.Total, *board.Remote, board.New)
			}
			if board.Openings[0] != tc.first {
				t.Errorf("first = %+v, want %+v", board.Openings[0], tc.first)
			}
			if !reflect.DeepEqual(board.Mix, tc.mix) {
				t.Errorf("mix = %v, want %v", board.Mix, tc.mix)
			}
		})
	}
}

func TestReadFailsWhenTheBoardDoesNotAnswerWithJobs(t *testing.T) {
	acme := Company{Slug: "acme", Provider: "greenhouse", Token: "acme"}
	for name, answer := range map[string]transport{
		"missing board": func(*http.Request) (int, string) { return http.StatusNotFound, `{"status":404}` },
		"a redirect":    func(*http.Request) (int, string) { return http.StatusFound, "" },
		"not json":      func(*http.Request) (int, string) { return http.StatusOK, "<html>" },
		"no job list":   func(*http.Request) (int, string) { return http.StatusOK, `{"meta":{}}` },
		"cut short":     func(*http.Request) (int, string) { return http.StatusOK, `{"jobs":[{"title":"A"}` },
	} {
		if board, err := readerFor(answer).Read(context.Background(), acme); err == nil {
			t.Errorf("%s read as %+v", name, board)
		}
	}
	for _, c := range []Company{
		{Slug: "sr", Provider: "smartrecruiters", Token: "acme"},
		{Slug: "bad", Provider: "greenhouse", Token: "../x"},
	} {
		if c.Readable() {
			t.Errorf("%s counts as readable", c.Slug)
		}
		if _, err := NewReader(nil).Read(context.Background(), c); err == nil {
			t.Errorf("%s was read", c.Slug)
		}
	}
}

func TestReadPausesAPlatformThatSaysSlowDown(t *testing.T) {
	requests := 0
	r := readerFor(func(req *http.Request) (int, string) {
		requests++
		if req.URL.Host == "api.lever.co" {
			return http.StatusTooManyRequests, "slow down"
		}
		return http.StatusOK, `{"jobs":[]}`
	})
	ctx := context.Background()
	for range 3 {
		if _, err := r.Read(ctx, Company{Slug: "a", Provider: "lever", Token: "a"}); !errors.Is(err, ErrBusy) {
			t.Fatalf("read = %v", err)
		}
	}
	if requests != 1 {
		t.Fatalf("asked a busy platform %d times", requests)
	}
	if _, err := r.Read(ctx, Company{Slug: "b", Provider: "ashby", Token: "b"}); err != nil {
		t.Fatalf("another platform was paused too: %v", err)
	}
}

func TestLaneSpacesRequests(t *testing.T) {
	l := &lane{gap: 40 * time.Millisecond}
	start := time.Now()
	for range 3 {
		if err := l.wait(context.Background()); err != nil {
			t.Fatal(err)
		}
	}
	if took := time.Since(start); took < 80*time.Millisecond {
		t.Errorf("three requests in %v", took)
	}
	l.gap = time.Hour
	_ = l.wait(context.Background())
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if err := l.wait(ctx); !errors.Is(err, ErrBusy) || ctx.Err() != nil {
		t.Errorf("a turn an hour away = %v", err)
	}
}

func workdayAnswer(total, count, offset int, posted func(i int) string, facets string) string {
	postings := make([]map[string]string, count)
	for i := range postings {
		n := offset + i
		postings[i] = map[string]string{
			"title": fmt.Sprintf("Software Engineer %d", n), "externalPath": fmt.Sprintf("/job/x/%d", n),
			"locationsText": "Boston", "postedOn": posted(n),
		}
	}
	raw, _ := json.Marshal(postings)
	return fmt.Sprintf(`{"total":%d,"jobPostings":%s,"facets":%s}`, total, raw, facets)
}

func TestReadWorkdayStopsAfterAFewPages(t *testing.T) {
	facets := `[{"facetParameter":"jobFamilyGroup","values":[{"descriptor":"Consulting","count":400},{"descriptor":"Tax","count":500}]},
		{"facetParameter":"remoteType","values":[{"descriptor":"Fully Remote","count":30},{"descriptor":"Hybrid Remote","count":90},{"descriptor":"On-site","count":7}]},
		{"facetParameter":"locationMainGroup","values":[{"facetParameter":"locations","values":[]}]}]`
	read := func(total int, posted func(int) string) (Board, int) {
		requests := 0
		r := readerFor(func(req *http.Request) (int, string) {
			requests++
			if got := req.URL.String(); got != "https://acme.wd5.myworkdayjobs.com/wday/cxs/acme/Careers/jobs" {
				t.Errorf("read %s", got)
			}
			var query struct{ Offset, Limit int }
			if err := json.NewDecoder(req.Body).Decode(&query); err != nil {
				t.Error(err)
			}
			if query.Offset > 0 {
				facets, total = "[]", 0
			}
			return http.StatusOK, workdayAnswer(total, min(query.Limit, 200-query.Offset), query.Offset, posted, facets)
		})
		board, err := r.Read(context.Background(), Company{Slug: "acme", Provider: "workday", Token: "acme.wd5/Careers"})
		if err != nil {
			t.Fatal(err)
		}
		return board, requests
	}

	board, requests := read(900, func(i int) string {
		if i < 25 {
			return "Posted Today"
		}
		return "Posted 30+ Days Ago"
	})
	if requests != workdayPages || board.Total != 900 || len(board.Openings) != 60 {
		t.Errorf("%d requests, total %d, %d titles", requests, board.Total, len(board.Openings))
	}
	if board.New == nil || *board.New != 25 || board.Remote == nil || *board.Remote != 30 {
		t.Errorf("new = %v, remote = %v", board.New, board.Remote)
	}
	if want := []Count{{"Tax", 500}, {"Consulting", 400}}; !reflect.DeepEqual(board.Mix, want) {
		t.Errorf("mix = %v", board.Mix)
	}
	if got := board.Openings[0].URL; got != "https://acme.wd5.myworkdayjobs.com/Careers/job/x/0" {
		t.Errorf("first link = %s", got)
	}

	facets = "[]"
	board, _ = read(900, func(int) string { return "Posted Yesterday" })
	if board.New != nil || board.Remote != nil {
		t.Errorf("a partial read guessed new = %v, remote = %v", board.New, board.Remote)
	}
}

func TestSummarizeKeepsTheNewestTitlesOnce(t *testing.T) {
	var found []listing
	for i := range MaxOpenings + 50 {
		item := listing{Opening: Opening{
			Title: "Engineer", URL: fmt.Sprintf("https://acme.test/%d", i), PostedAt: testNow.Add(-time.Duration(i) * time.Hour),
		}}
		found = append(found, item, item)
	}
	board := summarize(found, testNow)
	if board.Total != MaxOpenings+50 || len(board.Openings) != MaxOpenings {
		t.Fatalf("total %d, kept %d", board.Total, len(board.Openings))
	}
	if board.Openings[0].URL != "https://acme.test/0" || *board.New != 7*24+1 {
		t.Fatalf("first %s, new %d", board.Openings[0].URL, *board.New)
	}
}
