package careersite

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

func TestRetryAfterReadsSecondsAndDates(t *testing.T) {
	now := time.Date(2026, 12, 26, 10, 0, 0, 0, time.UTC)
	for value, want := range map[string]time.Duration{
		"90": 90 * time.Second,
		now.Add(5 * time.Minute).Format(http.TimeFormat): 5 * time.Minute,
		"": 0, "soon": 0,
	} {
		if got := retryAfter(value, now); got != want {
			t.Errorf("retryAfter(%q) = %v, want %v", value, got, want)
		}
	}
}

func TestReadKeepsTheOtherRolesWhenOneIsMalformed(t *testing.T) {
	r := readerFor(func(*http.Request) (int, string) {
		return http.StatusOK, `{"jobs":[
			{"id":"1","title":"Backend Engineer","jobUrl":"https://jobs.ashbyhq.com/acme/1"},
			{"id":"2","title":{"text":"odd"},"jobUrl":"https://jobs.ashbyhq.com/acme/2"},
			{"id":"3","title":"Data Engineer","jobUrl":"https://jobs.ashbyhq.com/acme/3"}]}`
	})
	got, err := r.Read(context.Background(), Company{Slug: "acme", Provider: "ashby", Token: "acme"})
	if err != nil {
		t.Fatal(err)
	}
	if got.Total != 2 || !got.Partial {
		t.Fatalf("openings = %+v", got)
	}
}

func TestReadRefusesABoardWithNoReadableRole(t *testing.T) {
	ashby := Company{Slug: "acme", Provider: "ashby", Token: "acme"}
	workday := Company{Slug: "acme", Provider: "workday", Token: "acme.wd1/Careers"}
	for name, tc := range map[string]struct {
		company Company
		answer  string
		refused bool
	}{
		"every type changed":    {ashby, `{"jobs":[{"title":{"text":"a"},"jobUrl":"https://jobs.ashbyhq.com/acme/1"},{"title":{"text":"b"},"jobUrl":"https://jobs.ashbyhq.com/acme/2"}]}`, true},
		"the title was renamed": {ashby, `{"jobs":[{"name":"Engineer","jobUrl":"https://jobs.ashbyhq.com/acme/1"}]}`, true},
		"the link was renamed":  {workday, `{"total":1,"jobPostings":[{"title":"Engineer","path":"/job/1"}]}`, true},
		"nothing is open":       {ashby, `{"jobs":[]}`, false},
		"nothing is listed":     {ashby, `{"jobs":[{"title":"Engineer","jobUrl":"https://jobs.ashbyhq.com/acme/1","isListed":false}]}`, false},
		"nothing is open there": {workday, `{"total":0,"jobPostings":[]}`, false},
	} {
		r := readerFor(func(*http.Request) (int, string) { return http.StatusOK, tc.answer })
		got, err := r.Read(context.Background(), tc.company)
		if (err != nil) != tc.refused || got.Partial || got.Total != 0 {
			t.Errorf("%s = %+v, %v", name, got, err)
		}
	}
}

func TestWorkdayReadCutShortIsPartial(t *testing.T) {
	postings := make([]string, workdayPageSize)
	for i := range postings {
		postings[i] = fmt.Sprintf(`{"title":"Engineer %d","externalPath":"/job/%d","postedOn":"Posted Today"}`, i, i)
	}
	calls := 0
	r := readerFor(func(*http.Request) (int, string) {
		if calls++; calls > 1 {
			return http.StatusBadGateway, ""
		}
		return http.StatusOK, `{"total":45,"jobPostings":[` + strings.Join(postings, ",") + `]}`
	})
	got, err := r.Read(context.Background(), Company{Slug: "acme", Provider: "workday", Token: "acme.wd1/Careers"})
	if err != nil || !got.Partial || len(got.Openings) != workdayPageSize {
		t.Fatalf("board = %d openings, partial %v, %v", len(got.Openings), got.Partial, err)
	}
}
