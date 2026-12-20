//go:build integration

package employer

import "testing"

func TestNotificationReplayStartsAtTheNewestPage(t *testing.T) {
	ctx, pool, repo, organization := employerIntegrationRepo(t)
	const extra = 7
	if candidate, employer, err := repo.NotificationReplayStart(ctx, integrationOwnerID, organization.ID); err != nil || candidate != 0 || employer != 0 {
		t.Fatalf("an empty history starts at %d, %d (%v), want 0, 0", candidate, employer, err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_notifications(profile_id,kind,title) select $1::uuid,'system','candidate '||n from generate_series(1,$2::int) n`,
		integrationOwnerID, notificationPageSize+extra); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `
insert into linear_job.employer_notifications(profile_id,organization_id,kind,title) select $1::uuid,$2::uuid,'system','employer '||n from generate_series(1,$3::int) n`,
		integrationOwnerID, organization.ID, notificationPageSize); err != nil {
		t.Fatal(err)
	}
	candidate, employer, err := repo.NotificationReplayStart(ctx, integrationOwnerID, organization.ID)
	if err != nil || candidate == 0 || employer != 0 {
		t.Fatalf("start %d, %d (%v); want a candidate cursor and, within one page, no employer cursor", candidate, employer, err)
	}
	events, nextCandidate, nextEmployer, err := repo.ListNotificationEvents(ctx, integrationOwnerID, organization.ID, candidate, employer)
	if err != nil {
		t.Fatal(err)
	}
	titles := map[string][]string{}
	for _, event := range events {
		titles[event.Scope] = append(titles[event.Scope], event.Title)
	}
	if got := titles["candidate"]; len(got) != notificationPageSize || got[0] != "candidate 8" || got[len(got)-1] != "candidate 107" {
		t.Fatalf("candidate replay is %d events, %v", len(got), got)
	}
	if got := titles["employer"]; len(got) != notificationPageSize || got[0] != "employer 1" {
		t.Fatalf("employer replay is %d events, %v", len(got), got)
	}
	if events, _, _, err = repo.ListNotificationEvents(ctx, integrationOwnerID, organization.ID, nextCandidate, nextEmployer); err != nil || len(events) != 0 {
		t.Fatalf("the first page must reach the newest event: %d more (%v)", len(events), err)
	}
	if candidate, employer, err = repo.NotificationReplayStart(ctx, integrationOtherID, ""); err != nil || candidate != 0 || employer != 0 {
		t.Fatalf("another member starts at %d, %d (%v)", candidate, employer, err)
	}
}
