//go:build integration

package employer

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

const hiringFixtureTenant = "ffffffff-ffff-4fff-8fff-ffffffffffff"
const hiringFixtureApplicant = "ffffffff-ffff-4fff-bfff-ffffffffffff"

type hiresERP struct {
	recordingERP
	company string
	sizes   []int
	onHire  func(context.Context) error
}

func (r *hiresERP) HiredApplicationsForCompany(ctx context.Context, tenantID, companyID string, ids []string) ([]string, error) {
	r.sizes = append(r.sizes, len(ids))
	if tenantID == hiringFixtureTenant && companyID == r.company && slices.Contains(ids, hiringFixtureApplicant) {
		if r.onHire != nil {
			if err := r.onHire(ctx); err != nil {
				return nil, err
			}
		}
		return []string{hiringFixtureApplicant}, nil
	}
	return nil, nil
}

func (r *hiresERP) CompanyApplicationForEvent(context.Context, string, string) (string, string, bool, error) {
	return hiringFixtureApplicant, r.company, true, nil
}

func seedHiringApplicants(t *testing.T, ctx context.Context, pool *pgxpool.Pool, orgID string, others int) {
	t.Helper()
	if _, err := pool.Exec(ctx, `
		insert into erp.tenants (id, name) values ($1::uuid, 'Jobs hire fixture')`, hiringFixtureTenant); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `delete from erp.tenants where id=$1::uuid`, hiringFixtureTenant)
	})
	if _, err := pool.Exec(ctx, `
		with postings as (
			insert into jobs.employer_job_postings (organization_id, created_by_profile_id, title)
			select $1::uuid, $2::uuid, 'ERP hire fixture'
			from generate_series(1, $5::int + 1)
			returning id
		), numbered as (
			select id, row_number() over (order by id) as n from postings
		)
		insert into jobs.employer_application_submissions
			(id, organization_id, posting_id, candidate_profile_id, consent_version, consented_at, stage, updated_at)
		select case when n > $5 then $4::uuid else lpad(to_hex(n), 32, '0')::uuid end,
			$1::uuid, id, $3::uuid, 'fixture', now(), 'offer', now() - n * interval '1 second'
		from numbered`, orgID, integrationOwnerID, integrationCandidateID, hiringFixtureApplicant, others); err != nil {
		t.Fatal(err)
	}
}

func requireHiringApplicantStage(t *testing.T, ctx context.Context, pool *pgxpool.Pool, want string) {
	t.Helper()
	var stage string
	if err := pool.QueryRow(ctx, `
		select stage from jobs.employer_application_submissions where id=$1::uuid`, hiringFixtureApplicant).Scan(&stage); err != nil {
		t.Fatal(err)
	}
	if stage != want {
		t.Fatalf("applicant stage = %q, want %q", stage, want)
	}
}

type stageRecordingERP struct {
	recordingERP
	statuses []string
}

func (r *stageRecordingERP) UpsertApplication(_ context.Context, mirror ERPApplicationMirror) (ERPApplicationState, error) {
	r.statuses = append(r.statuses, mirror.Status)
	return ERPApplicationState{Status: mirror.Status}, nil
}

func TestERPMirrorRepairsDelayedStageReplay(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	seedHiringApplicants(t, ctx, pool, org.ID, 0)
	link, err := repo.PutERPLink(ctx, org.ID, hiringFixtureTenant, "company", integrationOwnerID)
	if err != nil {
		t.Fatal(err)
	}
	sub, _, err := repo.erpSyncSubmissionByID(ctx, hiringFixtureApplicant)
	if err != nil {
		t.Fatal(err)
	}
	sub.Stage = "new"
	erp := &stageRecordingERP{}
	sync := &ERPSync{repo: repo, erp: erp}
	if _, err := sync.mirrorApplicantReport(ctx, link, sub); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(erp.statuses, []string{"applied", "offer"}) {
		t.Fatalf("ERP stages = %v, want the current offer restored", erp.statuses)
	}
}

func TestERPReconcileHiresChecksApplicantsBeyondTheFirstBatch(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	seedHiringApplicants(t, ctx, pool, org.ID, erpSyncBatch)
	link, err := repo.PutERPLink(ctx, org.ID, hiringFixtureTenant, "company", integrationOwnerID)
	if err != nil {
		t.Fatal(err)
	}
	erp := &hiresERP{company: link.CompanyID}
	sync := &ERPSync{repo: repo, erp: erp}
	moved, _, err := sync.reconcileHiresOutcome(ctx, link)
	if err != nil || moved != 1 {
		t.Fatalf("reconciled %d applicants: %v", moved, err)
	}
	if want := []int{erpSyncBatch, 1}; !slices.Equal(erp.sizes, want) {
		t.Fatalf("ERP lookup batch sizes = %v, want %v", erp.sizes, want)
	}
	requireHiringApplicantStage(t, ctx, pool, "hired")
}

func TestERPReconcileHiresRequiresCompanyReadback(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	seedHiringApplicants(t, ctx, pool, org.ID, 0)
	link, err := repo.PutERPLink(ctx, org.ID, hiringFixtureTenant, "company", integrationOwnerID)
	if err != nil {
		t.Fatal(err)
	}
	sync := &ERPSync{repo: repo, erp: &recordingERP{available: true}}
	if moved, _, err := sync.reconcileHiresOutcome(ctx, link); moved != 0 || !errors.Is(err, errERPCompanyHireUnavailable) {
		t.Fatalf("legacy ERP hire reconcile = %d, %v", moved, err)
	}
	requireHiringApplicantStage(t, ctx, pool, "offer")
}

func TestERPReconcileHiresIgnoresReadbackAfterRelinking(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	seedHiringApplicants(t, ctx, pool, org.ID, 0)
	link, err := repo.PutERPLink(ctx, org.ID, hiringFixtureTenant, "previous-company", integrationOwnerID)
	if err != nil {
		t.Fatal(err)
	}
	erp := &hiresERP{company: link.CompanyID, onHire: func(ctx context.Context) error {
		_, err := repo.PutERPLink(ctx, org.ID, hiringFixtureTenant, "linked-company", integrationOwnerID)
		return err
	}}
	sync := &ERPSync{repo: repo, erp: erp}
	if moved, _, err := sync.reconcileHiresOutcome(ctx, link); moved != 0 || err != nil {
		t.Fatalf("stale ERP hire reconcile = %d, %v", moved, err)
	}
	requireHiringApplicantStage(t, ctx, pool, "offer")
}

func TestERPEventMustMatchTheLinkedCompany(t *testing.T) {
	ctx, pool, repo, org := employerIntegrationRepo(t)
	seedHiringApplicants(t, ctx, pool, org.ID, 0)
	link, err := repo.PutERPLink(ctx, org.ID, hiringFixtureTenant, "linked-company", integrationOwnerID)
	if err != nil {
		t.Fatal(err)
	}
	erp := &hiresERP{recordingERP: recordingERP{available: true}}
	sync := &ERPSync{repo: repo, erp: erp}
	for _, companyID := range []string{"", "previous-company"} {
		erp.company = companyID
		sync.HandleERPEvent(ctx, "jobapplication.hired", link.TenantID, "event")
		requireHiringApplicantStage(t, ctx, pool, "offer")
	}
	erp.company = link.CompanyID
	sync.HandleERPEvent(ctx, "jobapplication.hired", link.TenantID, "event")
	requireHiringApplicantStage(t, ctx, pool, "hired")
}
