package ingest

import (
	"context"
	"fmt"
	"testing"
)

func TestPublisherDiscoveryRotatesBoundedBatch(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	withSettings(t, DefaultSettings())
	withITOnly(t, false)
	const prefix = "publisher rotation fixture "
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_company_discovery where company_key like $1`, prefix+"%")
	})
	jobs := make([]CompanyJob, discoverPerPass+7)
	for i := range jobs {
		jobs[i] = CompanyJob{CompanyName: fmt.Sprintf("%s%04d", prefix, i), Job: RawJob{Title: "Java Developer", ApplyURL: "https://www.dice.com/job-detail/rotation"}}
	}
	for pass, want := range []int{discoverPerPass, len(jobs)} {
		if err := enqueuePublisherDiscovery(ctx, db, "rotation-fixture", jobs); err != nil {
			t.Fatal(err)
		}
		var count int
		err := pool.QueryRow(ctx, `select count(*) from linear_job.jobtrace_discovery_observations where source='rotation-fixture'`).Scan(&count)
		if err != nil || count != want {
			t.Fatalf("pass %d observed %d publishers, want %d: %v", pass+1, count, want, err)
		}
	}
}

func TestPublisherDiscoveryCandidatesPreserveIdentity(t *testing.T) {
	withSettings(t, DefaultSettings())
	withITOnly(t, false)
	job := func(name, link string) CompanyJob {
		return CompanyJob{CompanyName: name, Job: RawJob{Title: "Java Developer", ApplyURL: link}}
	}
	got := publishersToDiscover([]CompanyJob{
		job(" Skill ", "https://www.linkedin.com/jobs/view/1"),
		job("SKILL", "https://www.dice.com/job-detail/2"),
		job("Skillz", "https://www.linkedin.com/jobs/view/3"),
		job("Skill Inc", "https://www.linkedin.com/jobs/view/4"),
		job("Known", "https://jobs.lever.co/known/123"),
		job("Unknown", "https://example.com/1"),
	})
	if len(got) != 3 || got[0].CompanyName != "Skill" || got[1].CompanyName != "Skillz" || got[2].CompanyName != "Skill Inc" {
		t.Fatalf("publisher identity collapsed or distribution link lost: %+v", got)
	}
}

func TestPublisherDiscoveryDurableWithoutApplication(t *testing.T) {
	db, pool := migratedTestDB(t)
	ctx := context.Background()
	withSettings(t, DefaultSettings())
	withITOnly(t, false)
	name := "Publisher Discovery Fixture"
	jobs := []CompanyJob{{CompanyName: name, Job: RawJob{Title: "Java Developer", ApplyURL: "https://www.dice.com/job-detail/fixture"}}}
	t.Cleanup(func() {
		_, _ = pool.Exec(ctx, `delete from linear_job.jobtrace_company_discovery where company_key='publisher discovery fixture'`)
	})
	for _, source := range []string{"jsearch", "jsearch", "serpapi"} {
		if err := enqueuePublisherDiscovery(ctx, db, source, jobs); err != nil {
			t.Fatal(err)
		}
	}
	var id string
	var count int
	if err := pool.QueryRow(ctx, `select d.id::text,count(o.source) from linear_job.jobtrace_company_discovery d join linear_job.jobtrace_discovery_observations o on o.discovery_id=d.id where company_key='publisher discovery fixture' group by d.id`).Scan(&id, &count); err != nil || count != 2 {
		t.Fatalf("durable source deduplication: count=%d error=%v", count, err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set next_attempt_at=now()+interval '1 day' where id<>$1::uuid`, id); err != nil {
		t.Fatal(err)
	}
	claimed, err := claimApplicationDiscovery(ctx, db, true)
	if err != nil || claimed.ID != id {
		t.Fatalf("publisher without application not claimed: %+v %v", claimed, err)
	}
	if _, err := pool.Exec(ctx, `update linear_job.jobtrace_company_discovery set state='paused',website_url='https://verified.example/careers',lease_until=null,claim_token=null where id=$1::uuid`, id); err != nil {
		t.Fatal(err)
	}
	if err := enqueuePublisherDiscovery(ctx, db, "jsearch", jobs); err != nil {
		t.Fatal(err)
	}
	var state, website string
	if err := pool.QueryRow(ctx, `select state,website_url from linear_job.jobtrace_company_discovery where id=$1::uuid`, id).Scan(&state, &website); err != nil || state != "paused" || website != "https://verified.example/careers" {
		t.Fatalf("sighting changed operator decision: %s %s %v", state, website, err)
	}
}
