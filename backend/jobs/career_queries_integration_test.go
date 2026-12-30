package jobs

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestCareerQueriesUseStoredApplicationDetails(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	owner := uuid.NewString()
	if _, err := db.Pool().Exec(ctx, `insert into identity.users(id) values ($1)`, owner); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), db.Pool(), owner)
		_, _ = db.Pool().Exec(context.Background(), `delete from identity.users where id=$1`, owner)
	}()
	var appID string
	if err := db.Pool().QueryRow(ctx, `insert into jobs.jobtrace_applications
 (profile_id,status,job_title,job_company,applied_at) values ($1,'applied','Stored Role','Stored Company',now()) returning id::text`, owner).Scan(&appID); err != nil {
		t.Fatal(err)
	}
	repo := NewRepository(db)
	since := time.Now().Add(-24 * time.Hour)
	t.Run("reapply", func(t *testing.T) {
		rows, err := repo.ListRecentSubmittedApplications(ctx, owner, since)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].ID != appID || rows[0].Title != "Stored Role" || rows[0].Company != "Stored Company" {
			t.Fatalf("unexpected history: %+v", rows)
		}
	})
	t.Run("network", func(t *testing.T) {
		rows, err := repo.ListOpenApplicationsForNetwork(ctx, owner)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].Title != "Stored Role" || rows[0].Company != "Stored Company" {
			t.Fatalf("unexpected network: %+v", rows)
		}
	})
	t.Run("followups", func(t *testing.T) {
		rows, err := repo.ListFollowUpCandidates(ctx, owner)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].Title != "Stored Role" || rows[0].Company != "Stored Company" {
			t.Fatalf("unexpected followups: %+v", rows)
		}
	})
	t.Run("velocity", func(t *testing.T) {
		rows, _, err := repo.QueryPipelineVelocityData(ctx, owner, since)
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].Company != "Stored Company" {
			t.Fatalf("unexpected velocity: %+v", rows)
		}
	})
}
