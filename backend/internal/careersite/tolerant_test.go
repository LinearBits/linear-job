package careersite

import (
	"context"
	"net/http"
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
	if got.Total != 2 {
		t.Fatalf("openings = %+v", got)
	}
}
