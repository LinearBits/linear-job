//go:build integration

package jobs

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/google/uuid"
)

func TestJobSearchLocationScopesRemoteAndSortsByDistance(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	pool := db.Pool()
	repo := NewRepository(db)
	board := uuid.NewString()
	if _, err := pool.Exec(ctx, `insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token) values($1,'Location Audit Company',$2,'greenhouse',$2)`, board, board); err != nil {
		t.Fatal(err)
	}
	defer pool.Exec(ctx, `delete from linear_job.jobtrace_companies where id=$1`, board)
	add := func(t *testing.T, key, loc, country, mode string, days int, lat, lng *float64) string {
		t.Helper()
		var id string
		if err := pool.QueryRow(ctx, `insert into linear_job.jobtrace_jobs
       (company_id,external_id,title,location,country,role_category,status,posted_at,first_seen_at,work_mode,remote,latitude,longitude,is_canonical,hidden)
       values($1,$2,'LocationAudit engineer '||$2,$3,$4,'backend','active',now()-$5*interval '1 day',now()-$5*interval '1 day',$6,$6='remote',$7,$8,true,false)
       returning id::text`, board, key, loc, country, days, mode, lat, lng).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	ptr := func(v float64) *float64 { return &v }
	local1 := add(t, "ChicagoNearby", "Chicago, IL", "United States", "on_site", 16, ptr(41.884), ptr(-87.633))
	local2 := add(t, "ChicagoRemote", "Chicago, IL", "United States", "remote", 1, ptr(41.887), ptr(-87.622))
	farRemote := add(t, "AustraliaRemote", "Remote, Australia", "Australia", "remote", 1, ptr(-33.87), ptr(151.21))
	london := add(t, "LondonOffice", "London, United Kingdom", "United Kingdom", "on_site", 1, ptr(51.5), ptr(-0.12))
	remoteUK := add(t, "RemoteUK", "Remote, United Kingdom", "United Kingdom", "remote", 1, nil, nil)
	farUS := add(t, "MilwaukeeNearby", "Milwaukee, WI", "United States", "on_site", 1, ptr(43.04), ptr(-87.9))
	h := NewHandler(repo, fakeAuth{}, nil, nil, nil, nil)
	list := func(t *testing.T, q string) JobsPage {
		t.Helper()
		rec := httptest.NewRecorder()
		h.handleListJobs(rec, httptest.NewRequest(http.MethodGet, "/api/jobs/jobs?q=LocationAudit&status=active&"+q, nil))
		if rec.Code != 200 {
			t.Fatalf("list: %d %s", rec.Code, rec.Body)
		}
		var page JobsPage
		if err := json.Unmarshal(rec.Body.Bytes(), &page); err != nil {
			t.Fatal(err)
		}
		return page
	}
	contains := func(page JobsPage, id string) bool {
		for _, job := range page.Jobs {
			if job.ID == id {
				return true
			}
		}
		return false
	}
	t.Run("exclude_remote_applies_inside_radius", func(t *testing.T) {
		p := list(t, `lat=41.88&lng=-87.63&radiusKm=50&includeRemote=false`)
		if !contains(p, local1) || contains(p, local2) || contains(p, farRemote) {
			t.Fatalf("unexpected result: %d rows, Chicago remote %t", len(p.Jobs), contains(p, local2))
		}
	})
	t.Run("coordinates_alone_do_not_include_unrelated_foreign_remote", func(t *testing.T) {
		p := list(t, `lat=41.88&lng=-87.63&radiusKm=50`)
		if !contains(p, local1) || contains(p, farRemote) {
			t.Fatalf("unexpected result: %d rows, Australia remote %t", len(p.Jobs), contains(p, farRemote))
		}
		scoped := list(t, `lat=41.88&lng=-87.63&radiusKm=50&location=`+url.QueryEscape("Chicago, IL"))
		if contains(scoped, farRemote) {
			t.Fatal("city scoped query unexpectedly included Australia-only role")
		}
	})
	t.Run("remote_location_overrides_an_incompatible_work_mode", func(t *testing.T) {
		q := `location=` + url.QueryEscape("Remote, United Kingdom")
		onlyRemote := list(t, q)
		p := list(t, q+`&workMode=on_site`)
		if !contains(onlyRemote, remoteUK) || contains(onlyRemote, london) || contains(p, london) || !contains(p, remoteUK) {
			t.Fatalf("expected only scoped remote jobs: standard results %d; with carried work mode %d", len(onlyRemote.Jobs), len(p.Jobs))
		}
	})
	t.Run("explicit_remote_can_use_an_unambiguous_city_country", func(t *testing.T) {
		p := list(t, `location=London&includeRemote=true`)
		resolved := list(t, `location=`+url.QueryEscape("London, United Kingdom")+`&includeRemote=true`)
		if !contains(p, london) || !contains(p, remoteUK) || !contains(resolved, remoteUK) {
			t.Fatalf("unexpected result for bare-city %d and resolved %d", len(p.Jobs), len(resolved.Jobs))
		}
	})
	t.Run("an_explicit_market_still_constrains_a_location", func(t *testing.T) {
		location := url.QueryEscape("United Kingdom")
		plain := list(t, `location=`+location)
		narrowed := list(t, `location=`+location+`&country=`+url.QueryEscape("United States"))
		if !contains(plain, london) || !contains(plain, remoteUK) || narrowed.Total != 0 || len(narrowed.Jobs) != 0 {
			t.Fatalf("unexpected result: plain %d, carried market %d", plain.Total, narrowed.Total)
		}
	})
	t.Run("distance_takes_priority_over_freshness", func(t *testing.T) {
		p := list(t, `lat=41.88&lng=-87.63&radiusKm=160&includeRemote=false&workMode=on_site&sort=distance`)
		if len(p.Jobs) < 2 || p.Jobs[0].ID != local1 || p.Jobs[1].ID != farUS || p.Jobs[0].DistanceKm == nil || p.Jobs[1].DistanceKm == nil || *p.Jobs[0].DistanceKm >= *p.Jobs[1].DistanceKm {
			t.Fatalf("unexpected first results: %+v", p.Jobs)
		}
	})
}
