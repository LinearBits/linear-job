package ingest

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"testing"
)

const bullhornFixturePortal = "https://agency.example/wp-content/plugins/bullhorn-oscp/"

func TestBullhornPublicPaginationAndStableIdentity(t *testing.T) {
	pages := 0
	failSecond := false
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/robots.txt" {
			return makeResponse(404, nil, ""), nil
		}
		if req.URL.Host == "agency.example" {
			return makeResponse(200, nil, `{"service":{"corpToken":"publictenant","swimlane":"9"},"additionalJobCriteria":{"field":"[ FILTER FIELD HERE ]"}}`), nil
		}
		if req.URL.Host != "public-rest9.bullhornstaffing.com" {
			t.Fatalf("unexpected host %s", req.URL.Host)
		}
		pages++
		start, _ := strconv.Atoi(req.URL.Query().Get("start"))
		if start > 0 && failSecond {
			return makeResponse(503, nil, ""), nil
		}
		count := 100
		if start > 0 {
			count = 1
		}
		var rows []map[string]any
		for i := 0; i < count; i++ {
			rows = append(rows, map[string]any{"id": start + i + 1, "title": "Java Engineer", "isOpen": true, "isPublic": 1, "isDeleted": false, "employmentType": "Contract", "dateLastPublished": 1794579576430, "publicDescription": "<p>Java services</p>", "address": map[string]string{"city": "Austin", "state": "TX", "countryName": "United States"}})
		}
		b, _ := json.Marshal(map[string]any{"data": rows, "count": count, "start": start, "total": 101})
		return makeResponse(200, nil, string(b)), nil
	})
	jobs, complete, err := FetchBullhorn(context.Background(), bullhornFixturePortal)
	if err != nil || !complete || len(jobs) != 101 || pages != 2 {
		t.Fatalf("pagination incomplete: jobs=%d complete=%v pages=%d err=%v", len(jobs), complete, pages, err)
	}
	if jobs[0].ExternalID != "1" || jobs[0].ApplyURL != bullhornFixturePortal+"#/jobs/1" || jobs[0].Description != "Java services" || jobs[0].PostedAt.IsZero() {
		t.Fatalf("lost source identity or fields: %+v", jobs[0])
	}
	failSecond = true
	jobs, complete, err = FetchBullhorn(context.Background(), bullhornFixturePortal)
	if err == nil || complete || len(jobs) != 100 {
		t.Fatalf("failed page reported complete: jobs=%d complete=%v err=%v", len(jobs), complete, err)
	}
}

func TestBullhornRejectsUnscopedPortalCriteria(t *testing.T) {
	apiCalls := 0
	stubPublicDNSAndHTTP(t, func(req *http.Request) (*http.Response, error) {
		if req.URL.Path == "/robots.txt" {
			return makeResponse(404, nil, ""), nil
		}
		if req.URL.Host != "agency.example" {
			apiCalls++
		}
		return makeResponse(200, nil, `{"service":{"corpToken":"tenant","swimlane":"9"},"additionalJobCriteria":{"field":"customText1","values":["Division A"]}}`), nil
	})
	_, complete, err := FetchBullhorn(context.Background(), bullhornFixturePortal)
	if err == nil || complete || apiCalls != 0 {
		t.Fatalf("custom scope ignored: %v %v %d", err, complete, apiCalls)
	}
}

func TestBullhornDiscoveryAndURLValidation(t *testing.T) {
	ref, ok := ParseATSBoardURL(bullhornFixturePortal)
	if !ok || ref.Provider != "bullhorn" || ref.Token != bullhornFixturePortal {
		t.Fatalf("portal not detected: %+v %v", ref, ok)
	}
	for _, raw := range []string{strings.Replace(bullhornFixturePortal, "https:", "http:", 1), "https://user@agency.example/wp-content/plugins/bullhorn-oscp/", bullhornFixturePortal + "?endpoint=http://localhost", "https://agency.example/wp-content/plugins/bullhorn-oscp-evil/"} {
		if ValidBoardToken("bullhorn", raw) {
			t.Fatalf("invalid public portal accepted: %s", raw)
		}
	}
}

func TestBullhornRelativeIframeDiscovery(t *testing.T) {
	base, _ := url.Parse("https://agency.example/careers/")
	refs := extractEmbeddedATSRefs([]byte(`<iframe src="/wp-content/plugins/bullhorn-oscp/"></iframe>`), base)
	if len(refs) != 1 || refs[0].Provider != "bullhorn" || refs[0].Token != bullhornFixturePortal {
		t.Fatalf("relative portal iframe not discovered: %+v", refs)
	}
}
