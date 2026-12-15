package ingest

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"
)

func withPublicLookup(t *testing.T, ip string) {
	t.Helper()
	previous, gap := lookupHostIPs, successFactorsPageGap
	lookupHostIPs = func(context.Context, string) ([]net.IPAddr, error) {
		return []net.IPAddr{{IP: net.ParseIP(ip)}}, nil
	}
	successFactorsPageGap = 0
	t.Cleanup(func() { lookupHostIPs, successFactorsPageGap = previous, gap })
}

const sfTablePage = `<span class="paginationLabel" aria-label="Results 1 – 2">Results <b>1 – 2</b> of <b>2</b></span>
<table><tbody>
<tr class="data-row">
  <td class="colTitle"><span class="jobTitle hidden-phone">
    <a href="/job/Burbank-Senior-Software-Engineer-CA-91505/1448951100/" class="jobTitle-link">Senior Software Engineer &amp; Lead</a></span>
    <div class="jobdetail-phone visible-phone"><span class="jobTitle visible-phone">
      <a class="jobTitle-link" href="/job/Burbank-Senior-Software-Engineer-CA-91505/1448951100/">Senior Software Engineer &amp; Lead</a></span>
      <span class="jobLocation visible-phone"><span class="jobLocation">
        Burbank, CA, US, 91505
      </span></span></div></td>
  <td class="colLocation hidden-phone"><span class="jobLocation">Burbank, CA, US, 91505</span></td>
  <td class="colFacility hidden-phone"><span class="jobFacility">Technology</span></td>
  <td class="colDate hidden-phone"><span class="jobDate">Nov 9, 2026
  </span></td>
</tr>
<tr class="data-row">
  <td class="colTitle"><span class="jobTitle hidden-phone">
    <a href="/Acme/job/Columbus-Data-Engineer-GA/1448965200/" class="jobTitle-link">Data Engineer</a></span></td>
  <td class="colLocation hidden-phone"><span class="jobLocation">GA, US</span></td>
  <td class="colDate hidden-phone"><span class="jobDate">Nov 10, 2026</span></td>
</tr>
</tbody></table>`

func sfTile(id, title, location, date string) string {
	return `<li class="job-tile job-id-` + id + ` job-row-index-1" data-url="/job/x/` + id + `/">
  <div class="tiletitle"><span class="section-title title">
    <a class="jobTitle-link fontcolor72228158" data-focus-tile=".job-id-` + id + `" href="/job/Burbank-x/` + id + `/">
      ` + title + `
    </a></span></div>
  <div id="job-` + id + `-desktop-section-location-value">` + location + `
  </div>
  <div id="job-` + id + `-desktop-section-date-value">` + date + `
  </div>
  <a class="jobTitle-link" href="/job/Burbank-x/` + id + `/">` + title + `</a>
</li>`
}

func TestSuccessFactorsReadsTableLayout(t *testing.T) {
	withPublicLookup(t, "203.0.113.10")
	useRoutedFixtures(t, map[string]string{
		"careers.acme.com/robots.txt": "User-agent: *\nDisallow: /services/\nDisallow: /*?q=\n",
		"careers.acme.com/search/":    sfTablePage,
	})
	jobs, complete, err := FetchSuccessFactors(context.Background(), "careers.acme.com")
	if err != nil || !complete || len(jobs) != 2 {
		t.Fatalf("jobs = %d, complete = %v, err = %v", len(jobs), complete, err)
	}
	job := jobs[0]
	if job.ExternalID != "1448951100" || job.Title != "Senior Software Engineer & Lead" ||
		job.ApplyURL != "https://careers.acme.com/job/Burbank-Senior-Software-Engineer-CA-91505/1448951100/" ||
		job.Department != "Technology" || !strings.HasPrefix(job.Location, "Burbank, CA") ||
		!job.PostedAt.Equal(time.Date(2026, 11, 9, 0, 0, 0, 0, time.UTC)) || job.ContentHash == "" {
		t.Fatalf("table job = %#v", job)
	}
	if strings.Contains(job.Location, "91505") {
		t.Fatalf("postal code kept in location %q", job.Location)
	}
	// Some sites prefix job paths with a brand segment ("/Teradyne/job/...").
	if jobs[1].ApplyURL != "https://careers.acme.com/Acme/job/Columbus-Data-Engineer-GA/1448965200/" {
		t.Fatalf("branded job path = %q", jobs[1].ApplyURL)
	}
}

func TestSuccessFactorsReadsTileLayoutAcrossPages(t *testing.T) {
	withPublicLookup(t, "203.0.113.10")
	page := func(from int, tiles ...string) string {
		return `<span id="searchresultslabel" class="sr-only">Search results. Showing ` + string(rune('0'+from)) +
			` to 3 of 3 Jobs</span><ul>` + strings.Join(tiles, "\n") + `</ul>`
	}
	var paths []string
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		paths = append(paths, request.URL.RequestURI())
		body := ""
		switch {
		case strings.HasSuffix(request.URL.Path, "/robots.txt"):
			return &http.Response{StatusCode: http.StatusNotFound, Body: io.NopCloser(strings.NewReader("")), Request: request}, nil
		case request.URL.Query().Get("startrow") == "0":
			body = page(1, sfTile("1410201700", "AI Engineering Technical Lead", "Burbank, CA, US, 91505", "Nov 10, 2026"),
				sfTile("1410201800", "Senior Product Manager", "New York, NY, US", "Nov 9, 2026"))
		case request.URL.Query().Get("startrow") == "2":
			body = page(3, sfTile("1410201900", "Site Reliability Engineer", "Remote, US", "Nov 8, 2026"))
		default:
			t.Fatalf("unexpected request %s", request.URL)
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
	jobs, complete, err := FetchSuccessFactors(context.Background(), "careers.paramount.com")
	if err != nil || !complete || len(jobs) != 3 {
		t.Fatalf("jobs = %d, complete = %v, err = %v (requests %v)", len(jobs), complete, err, paths)
	}
	if jobs[0].Title != "AI Engineering Technical Lead" || jobs[2].ExternalID != "1410201900" || jobs[0].PostedAt.IsZero() {
		t.Fatalf("tile jobs = %#v", jobs)
	}
	if !strings.Contains(paths[1], "sortColumn=referencedate") || !strings.Contains(paths[2], "startrow=2") {
		t.Fatalf("requests = %v", paths)
	}
}

func TestSuccessFactorsHonorsRobotsAndPrivateHosts(t *testing.T) {
	t.Run("robots disallow", func(t *testing.T) {
		withPublicLookup(t, "203.0.113.10")
		useRoutedFixtures(t, map[string]string{"careers.acme.com/robots.txt": "User-agent: *\nDisallow: /\n"})
		_, _, err := FetchSuccessFactors(context.Background(), "careers.acme.com")
		if err == nil || !strings.Contains(err.Error(), "robots.txt") {
			t.Fatalf("err = %v, want a robots refusal", err)
		}
	})
	t.Run("named group overrides star", func(t *testing.T) {
		withPublicLookup(t, "203.0.113.10")
		useRoutedFixtures(t, map[string]string{"careers.acme.com/robots.txt": "User-agent: *\nAllow: /\n\nUser-agent: linear-pad\nDisallow: /search/\n"})
		if _, _, err := FetchSuccessFactors(context.Background(), "careers.acme.com"); err == nil {
			t.Fatal("a linear-pad group disallowing /search/ must stop the poll")
		}
	})
	for _, ip := range []string{"127.0.0.1", "10.1.2.3", "169.254.169.254", "100.64.0.9", "fd12::1", "::1"} {
		t.Run("private "+ip, func(t *testing.T) {
			withPublicLookup(t, ip)
			useRoutedFixtures(t, map[string]string{})
			if _, _, err := FetchSuccessFactors(context.Background(), "careers.acme.com"); !errors.Is(err, errPrivateHost) {
				t.Fatalf("err = %v, want errPrivateHost", err)
			}
		})
	}
	t.Run("off-host redirect", func(t *testing.T) {
		withPublicLookup(t, "203.0.113.10")
		previous := httpClient
		httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
			if strings.HasSuffix(request.URL.Path, "/robots.txt") {
				return &http.Response{StatusCode: http.StatusNotFound, Body: io.NopCloser(strings.NewReader("")), Request: request}, nil
			}
			if request.URL.Host != "careers.acme.com" {
				t.Fatalf("followed a redirect to %s", request.URL)
			}
			return &http.Response{StatusCode: http.StatusFound, Header: http.Header{"Location": []string{"http://169.254.169.254/latest/"}},
				Body: io.NopCloser(strings.NewReader("")), Request: request}, nil
		})}
		t.Cleanup(func() { httpClient = previous })
		if _, _, err := FetchSuccessFactors(context.Background(), "careers.acme.com"); err == nil {
			t.Fatal("a redirect off the career host must fail")
		}
	})
}

func TestSuccessFactorsStopsWhereRobotsStops(t *testing.T) {
	withPublicLookup(t, "203.0.113.10")
	var paths []string
	previous := httpClient
	httpClient = &http.Client{Transport: fixtureRoundTripper(func(request *http.Request) (*http.Response, error) {
		paths = append(paths, request.URL.RequestURI())
		body := "User-agent: *\nDisallow: /*startrow=2\n"
		if !strings.HasSuffix(request.URL.Path, "/robots.txt") {
			body = `<span>Showing 1 to 2 of 9 Jobs</span>` +
				sfTile("1410201700", "Platform Engineer", "Remote, US", "Nov 10, 2026") +
				sfTile("1410201800", "Data Engineer", "Remote, US", "Nov 9, 2026")
		}
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body)), Request: request}, nil
	})}
	t.Cleanup(func() { httpClient = previous })
	jobs, complete, err := FetchSuccessFactors(context.Background(), "careers.acme.com")
	if err != nil || complete || len(jobs) != 2 || len(paths) != 2 {
		t.Fatalf("jobs = %d, complete = %v, err = %v, requests = %v", len(jobs), complete, err, paths)
	}
}

func TestPublicDialControl(t *testing.T) {
	for _, address := range []string{"127.0.0.1:443", "10.0.0.8:443", "[::1]:443", "169.254.169.254:80", "100.100.1.1:443", "0.0.0.0:443", "[fd00::5]:443"} {
		if err := publicDialControl("tcp", address, nil); !errors.Is(err, errPrivateHost) {
			t.Errorf("dial %s: err = %v, want errPrivateHost", address, err)
		}
	}
	for _, address := range []string{"203.0.113.10:443", "[2606:4700::1111]:443"} {
		if err := publicDialControl("tcp", address, nil); err != nil {
			t.Errorf("dial %s: %v", address, err)
		}
	}
	previous := httpClient
	httpClient = &http.Client{Timeout: time.Second}
	t.Cleanup(func() { httpClient = previous })
	if sameHostClient("careers.acme.com").Transport != publicOnlyTransport {
		t.Fatal("career-site requests must dial through the public-only transport")
	}
}

func TestListingComplete(t *testing.T) {
	for _, c := range []struct {
		total, read int
		want        bool
	}{{-1, 5, false}, {0, 10, false}, {0, 0, true}, {12, 12, true}, {12, 11, false}} {
		if got := listingComplete(c.total, c.read); got != c.want {
			t.Errorf("listingComplete(%d, %d) = %v, want %v", c.total, c.read, got, c.want)
		}
	}
}

func TestSuccessFactorsTokens(t *testing.T) {
	for _, valid := range []string{"careers.paramount.com", "jobs.teradyne.com", "jobs.newyorklife.com", "careers.acme.co.uk"} {
		if !ValidBoardToken("successfactors", valid) {
			t.Errorf("valid host %q was rejected", valid)
		}
	}
	for _, invalid := range []string{"", "localhost", "acme", "10.0.0.1", "jobs.acme.internal", "printer.local", "Careers.Acme.com",
		"https://careers.acme.com", "careers.acme.com/search", "careers.acme.com:8443", "-bad.acme.com", "metadata.google.internal"} {
		if ValidBoardToken("successfactors", invalid) {
			t.Errorf("invalid host %q was accepted", invalid)
		}
	}
}

func TestRobotsRules(t *testing.T) {
	rules := parseRobots(`# comment
User-agent: Googlebot
Disallow: /

User-agent: *
User-agent: otherbot
Disallow: /services/
Disallow: /*?q=
Disallow: /*.pdf$
Allow: /services/public/
Disallow:
`)
	for path, want := range map[string]bool{
		"/search/?sortColumn=referencedate&startrow=0": true,
		"/services/rss/job/":                           false,
		"/services/public/feed":                        true,
		"/search/?q=engineer":                          false,
		"/docs/terms.pdf":                              false,
		"/docs/terms.pdf?x=1":                          true,
	} {
		if got := robotsAllowsPath(rules, path); got != want {
			t.Errorf("robotsAllowsPath(%q) = %v, want %v", path, got, want)
		}
	}
	if !robotsAllowsPath(parseRobots(""), "/anything") {
		t.Error("an empty robots.txt allows everything")
	}
	longLine := "# " + strings.Repeat("x", 128*1024) + "\r\nUser-agent: *\r\nDisallow: /private/\r\n"
	longRules := parseRobots(longLine)
	if robotsAllowsPath(longRules, "/private/secret") {
		t.Error("rules after >64KB comment line must not be silently dropped")
	}
}

func TestLiveSuccessFactors(t *testing.T) {
	if os.Getenv("LIVE_JOB_SOURCE_TEST") != "1" {
		t.Skip("LIVE_JOB_SOURCE_TEST not enabled")
	}
	jobs, _, err := FetchBoardListing(context.Background(), "successfactors", "careers.aflac.com")
	if err != nil || len(jobs) == 0 || jobs[0].Title == "" || jobs[0].ApplyURL == "" {
		t.Fatalf("live fetch: %d jobs, err = %v", len(jobs), err)
	}
}
