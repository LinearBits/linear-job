package ingest

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestJazzHRMissingFeedFallbackAndTransportFailure(t *testing.T) {
	for _, status := range []int{0, 404, 410} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			requests := 0
			stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
				requests++
				switch req.URL.Path {
				case "/feeds/jobs":
					if status == 0 {
						return nil, errors.New("transport unavailable")
					}
					return makeResponse(status, nil, "missing"), nil
				case "/robots.txt":
					return makeResponse(404, nil, ""), nil
				default:
					return makeResponse(200, nil, jazzHRJobHTML), nil
				}
			})
			jobs, complete, err := FetchBoardListing(context.Background(), "jazzhr", "centurum")
			if status == 0 {
				if err == nil || complete || requests != 1 {
					t.Fatalf("transport failure triggered fallback: err=%v requests=%d", err, requests)
				}
			} else if err != nil || complete || len(jobs) != 1 {
				t.Fatalf("missing-feed fallback failed: err=%v complete=%v jobs=%d", err, complete, len(jobs))
			}
		})
	}
}

func TestJazzHRDoesNotFallbackAfterProviderRefusal(t *testing.T) {
	for _, status := range []int{401, 403, 429, 500, 503} {
		t.Run(fmt.Sprint(status), func(t *testing.T) {
			requests := 0
			stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
				requests++
				return makeResponse(status, nil, "unavailable"), nil
			})
			_, complete, err := FetchBoardListing(context.Background(), "jazzhr", "centurum")
			if err == nil || complete || requests != 1 {
				t.Fatalf("err=%v complete=%v requests=%d; must retain refusal without extra requests", err, complete, requests)
			}
		})
	}
}

const jazzHRJobHTML = `<li class="list-group-item"><h3 class="list-group-item-heading"><a href="/apply/uFVXenSZiN/Database-Developer">Database Developer (AWS)</a></h3><ul class="list-inline"><li><i class="fa fa-map-marker"></i>San Diego, CA</li><li><i class="fa fa-sitemap"></i>DEPOT</li></ul></li>`

func TestJazzHRFallsBackToPublicListingWithoutClosingMissingJobs(t *testing.T) {
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		switch req.URL.Path {
		case "/feeds/jobs":
			return makeResponse(200, nil, `<html><title>404 Page Not Found</title></html>`), nil
		case "/robots.txt":
			return makeResponse(200, nil, "User-agent: *\nAllow: /"), nil
		case "/":
			return makeResponse(200, nil, jazzHRJobHTML+jazzHRJobHTML+strings.ReplaceAll(jazzHRJobHTML, `/apply/`, `https://other.applytojob.com/apply/`)), nil
		default:
			t.Fatalf("unexpected request: %s", req.URL)
			return nil, nil
		}
	})
	jobs, complete, err := FetchBoardListing(context.Background(), "jazzhr", "centurum")
	if err != nil || complete || len(jobs) != 1 {
		t.Fatalf("jobs=%+v complete=%v err=%v", jobs, complete, err)
	}
	if jobs[0].ExternalID != "uFVXenSZiN" || jobs[0].Title != "Database Developer (AWS)" || jobs[0].Location != "San Diego, CA" || jobs[0].ApplyURL != "https://centurum.applytojob.com/apply/uFVXenSZiN/Database-Developer" {
		t.Fatalf("incorrect listing: %+v", jobs[0])
	}
}

func TestJazzHRFallbackRespectsRobotsAndRejectsEmptyHTML(t *testing.T) {
	for _, blocked := range []bool{true, false} {
		t.Run(map[bool]string{true: "robots", false: "empty"}[blocked], func(t *testing.T) {
			stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
				if req.URL.Path == "/robots.txt" {
					if blocked {
						return makeResponse(200, nil, "User-agent: *\nDisallow: /"), nil
					}
					return makeResponse(404, nil, ""), nil
				}
				if req.URL.Path == "/" && blocked {
					t.Fatal("fetched disallowed page")
				}
				return makeResponse(200, nil, "<html>Maintenance</html>"), nil
			})
			jobs, complete, err := FetchBoardListing(context.Background(), "jazzhr", "centurum")
			if err == nil || complete || len(jobs) != 0 {
				t.Fatalf("jobs=%+v complete=%v err=%v", jobs, complete, err)
			}
		})
	}
}
