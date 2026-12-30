package jobs

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	jobdb "github.com/LinearBits/linear-job/internal/jobdb"
)

func TestExtensionAIUsageKindsAndLimits(t *testing.T) {
	db := openJobsIntegrationDatabase(t)
	defer db.Close()
	ctx := context.Background()
	profileID := uuid.NewString()
	pool := db.Pool()
	if _, err := pool.Exec(ctx, `insert into identity.users (id, display_name) values ($1, 'Meter test')`, profileID); err != nil {
		t.Fatal(err)
	}
	defer func() {
		_ = jobdb.CleanProfileJobsData(context.Background(), pool, profileID)
		_, _ = pool.Exec(context.Background(), `delete from identity.users where id = $1`, profileID)
	}()

	const add = `insert into jobs.jobtrace_usage_events (profile_id, kind) values ($1, $2)`
	for _, kind := range []string{"kit", "mock_interview", "mock_answer", "follow_up", "outbound_mail"} {
		if _, err := pool.Exec(ctx, add, profileID, kind); err != nil {
			t.Errorf("legacy kind %s: %v", kind, err)
		}
	}
	var pgErr *pgconn.PgError
	if _, err := pool.Exec(ctx, add, profileID, "unknown"); !errors.As(err, &pgErr) || pgErr.ConstraintName != "jobtrace_usage_events_kind_check" {
		t.Fatalf("unknown kind must fail the usage check, got %v", err)
	}
	h := NewHandler(NewRepository(db), fakeAuth{}, kitResumes{}, aiApplyProfiles{}, nil, nil)
	req := httptest.NewRequest(http.MethodPost, "/", nil)
	for _, limit := range []usageLimit{usageAICoverLetters, usageAIAnswers} {
		limit.limit = 1
		slot, ok := h.takeUsage(httptest.NewRecorder(), req, profileID, limit)
		if !ok {
			t.Fatalf("first %s request denied", limit.kind)
		}
		rec := httptest.NewRecorder()
		if _, ok := h.takeUsage(rec, req, profileID, limit); ok || rec.Code != http.StatusTooManyRequests {
			t.Fatalf("expected %s refusal, got %d", limit.kind, rec.Code)
		}
		h.releaseUsage(ctx, profileID, slot)
		if _, ok := h.takeUsage(httptest.NewRecorder(), req, profileID, limit); !ok {
			t.Errorf("%s failed generation did not release its slot", limit.kind)
		}
	}
}
