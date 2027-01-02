package employer

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (r *Repository) GetERPLink(ctx context.Context, organizationID string) (*ERPLink, error) {
	var link ERPLink
	err := r.db.Pool().QueryRow(ctx, `
		select employer_org_id::text, erp_tenant_id::text, erp_company_id,
		  coalesce(linked_by_profile_id::text, ''), last_synced_at, created_at
		from jobs.employer_erp_links
		where employer_org_id=$1::uuid`, organizationID,
	).Scan(&link.OrganizationID, &link.TenantID, &link.CompanyID, &link.LinkedByProfileID,
		&link.LastSyncedAt, &link.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &link, nil
}

// lockCurrentERPLink prevents relinking or unlinking until the hire commits.
func lockCurrentERPLink(ctx context.Context, tx pgx.Tx, link ERPLink) (bool, error) {
	var current bool
	err := tx.QueryRow(ctx, `
		select true from jobs.employer_erp_links
		where employer_org_id=$1::uuid and erp_tenant_id=$2::uuid and erp_company_id=$3
		for share`, link.OrganizationID, link.TenantID, link.CompanyID).Scan(&current)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return current, err
}

// PutERPLink links the organization to an ERP company, or moves its link. A
// moved link forgets its sync watermark, so the next sync replays the
// organization's applicants into the new company.
func (r *Repository) PutERPLink(ctx context.Context, organizationID, tenantID, companyID, actorID string) (ERPLink, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return ERPLink{}, err
	}
	defer database.RollbackTx(ctx, tx)
	var link ERPLink
	err = tx.QueryRow(ctx, `
		insert into jobs.employer_erp_links(
		  employer_org_id, erp_tenant_id, erp_company_id, linked_by_profile_id)
		values ($1::uuid, $2::uuid, $3, nullif($4, '')::uuid)
		on conflict (employer_org_id) do update set
		  erp_tenant_id=excluded.erp_tenant_id,
		  erp_company_id=excluded.erp_company_id,
		  linked_by_profile_id=excluded.linked_by_profile_id,
		  last_synced_at=case
		    when jobs.employer_erp_links.erp_tenant_id=excluded.erp_tenant_id
		     and jobs.employer_erp_links.erp_company_id=excluded.erp_company_id
		    then jobs.employer_erp_links.last_synced_at end,
		  updated_at=now()
		returning employer_org_id::text, erp_tenant_id::text, erp_company_id,
		  coalesce(linked_by_profile_id::text, ''), last_synced_at, created_at`,
		organizationID, tenantID, companyID, actorID,
	).Scan(&link.OrganizationID, &link.TenantID, &link.CompanyID, &link.LinkedByProfileID,
		&link.LastSyncedAt, &link.CreatedAt)
	if err != nil {
		return ERPLink{}, err
	}
	if link.LastSyncedAt == nil {
		if _, err := tx.Exec(ctx, `delete from jobs.employer_erp_sync_failures where organization_id=$1::uuid`, organizationID); err != nil {
			return ERPLink{}, err
		}
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "erp_link.saved", "organization", organizationID,
		fmt.Sprintf(`{"tenantId":%q,"companyId":%q}`, tenantID, companyID)); err != nil {
		return ERPLink{}, err
	}
	return link, tx.Commit(ctx)
}

// DeleteERPLink unlinks the organization. What was mirrored stays in the ERP.
func (r *Repository) DeleteERPLink(ctx context.Context, organizationID, actorID string) (bool, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return false, err
	}
	defer database.RollbackTx(ctx, tx)
	tag, err := tx.Exec(ctx, `delete from jobs.employer_erp_links where employer_org_id=$1::uuid`, organizationID)
	if err != nil {
		return false, err
	}
	if tag.RowsAffected() == 0 {
		return false, tx.Commit(ctx)
	}
	if _, err := tx.Exec(ctx, `delete from jobs.employer_erp_sync_failures where organization_id=$1::uuid`, organizationID); err != nil {
		return false, err
	}
	if err := auditTx(ctx, tx, organizationID, actorID, "erp_link.removed", "organization", organizationID, `{}`); err != nil {
		return false, err
	}
	return true, tx.Commit(ctx)
}

// ListERPLinks lists every linked organization, for the reconcile.
func (r *Repository) ListERPLinks(ctx context.Context) ([]ERPLink, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select employer_org_id::text, erp_tenant_id::text, erp_company_id,
		  coalesce(linked_by_profile_id::text, ''), last_synced_at, created_at
		from jobs.employer_erp_links
		order by employer_org_id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []ERPLink{}
	for rows.Next() {
		var link ERPLink
		if err := rows.Scan(&link.OrganizationID, &link.TenantID, &link.CompanyID, &link.LinkedByProfileID,
			&link.LastSyncedAt, &link.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, link)
	}
	return out, rows.Err()
}

// markERPSynced advances the link's watermark to at, unless the link moved
// or went away while the sync ran.
func (r *Repository) markERPSynced(ctx context.Context, link ERPLink, at time.Time) error {
	_, err := r.db.Pool().Exec(ctx, `
		update jobs.employer_erp_links
		set last_synced_at=greatest(coalesce(last_synced_at, $4), $4)
		where employer_org_id=$1::uuid and erp_tenant_id=$2::uuid and erp_company_id=$3`,
		link.OrganizationID, link.TenantID, link.CompanyID, at)
	return err
}

func (r *Repository) enrichERPSyncSubmissions(ctx context.Context, submissions []erpSyncSubmission, candidateIDs []string) error {
	if len(submissions) == 0 || r.profileLookup == nil {
		return nil
	}
	var ids []string
	for i := range submissions {
		if (submissions[i].CandidateName == "" || submissions[i].CandidateEmail == "") && candidateIDs[i] != "" {
			ids = append(ids, candidateIDs[i])
		}
	}
	if len(ids) == 0 {
		return nil
	}
	profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, ids)
	if err != nil {
		return err
	}
	for i := range submissions {
		if candidateIDs[i] == "" {
			continue
		}
		if p, ok := profiles[candidateIDs[i]]; ok {
			if submissions[i].CandidateName == "" {
				submissions[i].CandidateName = p.DisplayName
			}
			if submissions[i].CandidateEmail == "" {
				submissions[i].CandidateEmail = p.Email
			}
		}
	}
	return nil
}

func (r *Repository) erpSyncSubmissionByID(ctx context.Context, submissionID string) (erpSyncSubmission, *ERPLink, error) {
	var s erpSyncSubmission
	var candidateID string
	var link ERPLink
	var tenantID *string
	err := r.db.Pool().QueryRow(ctx, `
		select `+erpSyncSubmissionColumns+`,
		  l.erp_tenant_id::text, coalesce(l.erp_company_id, ''), coalesce(l.linked_by_profile_id::text, ''),
		  l.last_synced_at, coalesce(l.created_at, now())
		from jobs.employer_application_submissions s
		left join jobs.employer_erp_links l on l.employer_org_id=s.organization_id
		where s.id=$1::uuid`, submissionID,
	).Scan(&s.ID, &s.OrganizationID, &s.PostingID, &candidateID, &s.CandidateName, &s.CandidateEmail, &s.Stage,
		&s.SubmittedAt, &tenantID, &link.CompanyID, &link.LinkedByProfileID, &link.LastSyncedAt, &link.CreatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, nil, ErrNotFound
	}
	if err != nil {
		return s, nil, err
	}
	subs := []erpSyncSubmission{s}
	if err := r.enrichERPSyncSubmissions(ctx, subs, []string{candidateID}); err != nil {
		return s, nil, err
	}
	s = subs[0]
	if tenantID == nil {
		return s, nil, nil
	}
	link.OrganizationID = s.OrganizationID
	link.TenantID = *tenantID
	return s, &link, nil
}

func (r *Repository) linkedApplicantStage(ctx context.Context, link ERPLink, submissionID string) (string, error) {
	var stage string
	err := r.db.Pool().QueryRow(ctx, `
		select s.stage
		from jobs.employer_application_submissions s
		join jobs.employer_erp_links l on l.employer_org_id=s.organization_id
		where s.id=$1::uuid and s.organization_id=$2::uuid
		  and l.erp_tenant_id=$3::uuid and l.erp_company_id=$4`,
		submissionID, link.OrganizationID, link.TenantID, link.CompanyID).Scan(&stage)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	return stage, err
}

func (r *Repository) erpSyncPostingByID(ctx context.Context, organizationID, postingID string) (erpSyncPosting, error) {
	p, err := scanERPSyncPosting(r.db.Pool().QueryRow(ctx, `
		select `+erpSyncPostingColumns+`
		from jobs.employer_job_postings p
		where p.id=$1::uuid and p.organization_id=$2::uuid`, postingID, organizationID))
	if errors.Is(err, pgx.ErrNoRows) {
		return p, ErrNotFound
	}
	return p, err
}

func (r *Repository) erpSyncPostingsByIDs(ctx context.Context, organizationID string, postingIDs []string) (map[string]erpSyncPosting, error) {
	out := make(map[string]erpSyncPosting, len(postingIDs))
	if len(postingIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
		select `+erpSyncPostingColumns+`
		from jobs.employer_job_postings p
		where p.organization_id=$1::uuid and p.id = any($2::uuid[])`, organizationID, postingIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		p, err := scanERPSyncPosting(rows)
		if err != nil {
			return nil, err
		}
		out[p.ID] = p
	}
	return out, rows.Err()
}

func (r *Repository) erpSyncPostings(ctx context.Context, organizationID string, since *time.Time, limit int) ([]erpSyncPosting, error) {
	window, newestFirst := erpSyncWindow("jobs.employer_job_postings", "p", since)
	rows, err := r.db.Pool().Query(ctx, `
		select `+erpSyncPostingColumns+`
		from jobs.employer_job_postings p`+window,
		erpSyncWindowArgs(organizationID, since, limit)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []erpSyncPosting{}
	for rows.Next() {
		p, err := scanERPSyncPosting(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	if newestFirst {
		slices.Reverse(out)
	}
	return out, rows.Err()
}

func (r *Repository) erpSyncSubmissions(ctx context.Context, organizationID string, since *time.Time, limit int) ([]erpSyncSubmission, error) {
	window, newestFirst := erpSyncWindow("jobs.employer_application_submissions", "s", since)
	rows, err := r.db.Pool().Query(ctx, `
		select `+erpSyncSubmissionColumns+`, s.updated_at
		from jobs.employer_application_submissions s`+window,
		erpSyncWindowArgs(organizationID, since, limit)...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []erpSyncSubmission{}
	candidateIDs := []string{}
	for rows.Next() {
		var s erpSyncSubmission
		var candidateID string
		if err := rows.Scan(&s.ID, &s.OrganizationID, &s.PostingID, &candidateID, &s.CandidateName, &s.CandidateEmail,
			&s.Stage, &s.SubmittedAt, &s.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, s)
		candidateIDs = append(candidateIDs, candidateID)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := r.enrichERPSyncSubmissions(ctx, out, candidateIDs); err != nil {
		return nil, err
	}
	if newestFirst {
		slices.Reverse(out)
	}
	return out, nil
}

func (r *Repository) openSubmissionIDs(ctx context.Context, organizationID, after string, limit int) ([]string, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select id::text
		from jobs.employer_application_submissions
		where organization_id=$1::uuid and stage not in ('hired', 'rejected', 'withdrawn')
		  and (nullif($2, '') is null or id > nullif($2, '')::uuid)
		order by id
		limit $3`, organizationID, after, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func (r *Repository) linksForTenant(ctx context.Context, tenantID string) ([]string, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select employer_org_id::text from jobs.employer_erp_links where erp_tenant_id=$1::uuid`, tenantID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		out = append(out, id)
	}
	return out, rows.Err()
}

func (r *Repository) withERPReconcileLock(ctx context.Context, lockKey int64, fn func(context.Context)) (bool, error) {
	conn, err := r.db.Pool().Acquire(ctx)
	if err != nil {
		return false, err
	}
	defer conn.Release()
	var locked bool
	if err := conn.QueryRow(ctx, `select pg_try_advisory_lock($1)`, lockKey).Scan(&locked); err != nil || !locked {
		return false, err
	}
	defer func() {
		_, _ = conn.Exec(context.WithoutCancel(ctx), `select pg_advisory_unlock($1)`, lockKey)
	}()
	fn(ctx)
	return true, nil
}
