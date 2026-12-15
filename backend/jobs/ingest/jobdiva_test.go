package ingest

import (
	"context"
	"net/http"
	"net/url"
	"testing"
)

func TestJobDivaPortalResolvesPublicRSS(t *testing.T) {
	ref, ok := ParseATSBoardURL("https://www1.jobdiva.com/portal/?a=publictenant123&compid=0#/")
	if !ok || ref.Provider != "career_jsonld" {
		t.Fatalf("JobDiva not recognized: %+v", ref)
	}
	u, _ := url.Parse(ref.Token)
	for _, key := range []string{"a", "noofjobs", "postype", "states", "zip", "miles", "country", "divisions", "SearchString"} {
		if !u.Query().Has(key) {
			t.Fatalf("missing required RSS parameter %q", key)
		}
	}
	if u.Query().Get("country") != "" || u.Query().Get("a") != "publictenant123" {
		t.Fatal("tenant or global geography changed")
	}
	for _, bad := range []string{"https://www1.jobdiva.com.evil.test/portal/?a=publictenant123", "https://user@www1.jobdiva.com/portal/?a=publictenant123", "https://www1.jobdiva.com/portal/?a=", "https://www1.jobdiva.com/private/?a=publictenant123"} {
		if _, ok := ParseATSBoardURL(bad); ok {
			t.Fatalf("invalid public portal accepted: %s", bad)
		}
	}
}

func TestCompanyHomepageDiscoversJobDivaFeed(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Host + req.URL.Path {
		case "agency.example/":
			return makeResponse(200, nil, `<title>Agency</title><a href="https://www1.jobdiva.com/portal/?a=publictenant123&amp;compid=0#/">Our jobs</a>`), nil
		case "agency.example/robots.txt", "www1.jobdiva.com/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		case "www1.jobdiva.com/candidates/myjobs/getjobsrssfeed.jsp":
			return makeResponse(200, nil, `<rss version="2.0"><channel><title>Agency Jobs</title><item><guid>123</guid><title>Java Developer</title><link>https://www1.jobdiva.com/candidates/myjobs/openjob_outside.jsp?id=123</link><description>Contract Java engineering</description></item></channel></rss>`), nil
		default:
			return makeResponse(404, nil, ""), nil
		}
	})
	result, err := DiscoverCompanyCareerSource(context.Background(), "https://agency.example/")
	if err != nil || result.Provider != "career_jsonld" || result.LiveJobCount != 1 || result.CompanyName != "Agency" {
		t.Fatalf("JobDiva source discovery failed: %+v %v", result, err)
	}
}
