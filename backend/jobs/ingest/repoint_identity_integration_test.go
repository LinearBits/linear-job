package ingest

import (
	"context"
	"testing"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/google/uuid"
)

func TestRepointJobIdentityConflictsAndReplay(t *testing.T) {
	db, pool := migratedTestDB(t)
	for _, mode := range []string{"selected", "expiry"} {
		t.Run(mode, func(t *testing.T) {
			ctx := t.Context()
			company := uuid.NewString()
			if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_companies(id,name,slug,ats_provider,board_token)
values ($1,'Identity fixture',$1::uuid::text,'manual','')`, company); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if _, err := pool.Exec(context.Background(), "delete from linear_job.jobtrace_companies where id=$1", company); err != nil {
					t.Error(err)
				}
			})
			old, winner := uuid.NewString(), uuid.NewString()
			if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_jobs(id,company_id,external_id,title,status,is_canonical,canonical_job_id)
values ($1,$3,'old','Engineer','gone',true,null),
       ($2,$3,'new','Engineer','active',false,$1)`, old, winner, company); err != nil {
				t.Fatal(err)
			}
			f := newIdentityFixture(t, pool, uuid.NewString())
			f.attach(t, pool, old)
			f.attach(t, pool, winner)
			if _, err := pool.Exec(ctx, "update linear_job.jobtrace_match_scores set score=60 where job_id=$1", old); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(ctx, "update linear_job.jobtrace_saved_search_hits set score=60 where job_id=$1", old); err != nil {
				t.Fatal(err)
			}
			if _, err := pool.Exec(ctx, `
insert into linear_job.jobtrace_job_sources(canonical_job_id,source_job_id,source,last_seen_at)
values ($1,$1,'manual','2026-02-02'), ($2,$1,'manual','2026-02-01'), ($1,$2,'manual','2026-02-03')`, old, winner); err != nil {
				t.Fatal(err)
			}
			from, _ := database.ParseUUID(old)
			to, _ := database.ParseUUID(winner)
			tx, err := pool.Begin(ctx)
			if err != nil {
				t.Fatal(err)
			}
			defer tx.Rollback(ctx)
			for range 2 {
				if mode == "expiry" {
					err = promoteSiblingsOfClosedPrimaries(ctx, tx)
				} else {
					err = mergeJobIdentity(ctx, db.Q.WithTx(tx), to, from)
				}
				if err != nil {
					t.Fatal(err)
				}
			}
			if err := tx.Commit(ctx); err != nil {
				t.Fatal(err)
			}
			if score, hit, report := f.identityOf(t, pool, winner); !score || !hit || !report {
				t.Fatalf("winner score=%t hit=%t report=%t", score, hit, report)
			}
			var canonical, sightings, scores, hitScore int
			var sourcesMoved bool
			if err := pool.QueryRow(ctx, `
select (select count(*) from linear_job.jobtrace_jobs where company_id=$3
          and ((id=$2 and is_canonical and canonical_job_id is null)
            or (id=$1 and not is_canonical and canonical_job_id=$2 and status='gone'))),
       (select count(*) from linear_job.jobtrace_job_sources where canonical_job_id in ($1,$2)),
       (select bool_and(canonical_job_id=$2 and last_seen_at >= '2026-02-02')
          from linear_job.jobtrace_job_sources where canonical_job_id in ($1,$2)),
       (select count(*) from linear_job.jobtrace_match_scores where job_id in ($1,$2)),
       (select sum(score) from linear_job.jobtrace_saved_search_hits where job_id in ($1,$2))`,
				old, winner, company).Scan(&canonical, &sightings, &sourcesMoved, &scores, &hitScore); err != nil {
				t.Fatal(err)
			}
			if canonical != 2 || sightings != 2 || !sourcesMoved || scores != 1 || hitScore != 77 {
				t.Fatalf("cluster members=%d sightings=%d moved=%t scores=%d total hit score=%d", canonical, sightings, sourcesMoved, scores, hitScore)
			}
		})
	}
}
