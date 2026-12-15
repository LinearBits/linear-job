package employer

import (
	"context"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// presenceApplicationLimit bounds the applications a presence lists; the
// count covers all of them.
const presenceApplicationLimit = 20

type (
	CandidateApplicationSummary = jobcontract.CandidateApplicationSummary
	MembershipSummary           = jobcontract.MembershipSummary
	CareerPresence              = jobcontract.CareerPresence
)

// CareerPresence reads a member's résumés, first-party applications and
// employer memberships.
func (r *Repository) CareerPresence(ctx context.Context, profileID string) (CareerPresence, error) {
	out := CareerPresence{Applications: []CandidateApplicationSummary{}, Memberships: []MembershipSummary{}}
	if err := r.db.Pool().QueryRow(ctx, `
		select
		  (select count(*) from linear_job.resumes
		    where owner_profile_id=$1::uuid and deleted_at is null),
		  (select count(*) from linear_job.employer_application_submissions
		    where candidate_profile_id=$1::uuid)`, profileID,
	).Scan(&out.Resumes, &out.ApplicationCount); err != nil {
		return out, err
	}
	rows, err := r.db.Pool().Query(ctx, `
		select s.id::text, o.name, p.title, s.stage, s.submitted_at
		from linear_job.employer_application_submissions s
		join linear_job.employer_organizations o on o.id=s.organization_id
		join linear_job.employer_job_postings p on p.id=s.posting_id
		where s.candidate_profile_id=$1::uuid
		order by s.submitted_at desc, s.id
		limit $2`, profileID, presenceApplicationLimit)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var a CandidateApplicationSummary
		if err := rows.Scan(&a.ID, &a.OrganizationName, &a.JobTitle, &a.Stage, &a.SubmittedAt); err != nil {
			return out, err
		}
		out.Applications = append(out.Applications, a)
	}
	if err := rows.Err(); err != nil {
		return out, err
	}
	memberships, err := r.MembershipsForProfiles(ctx, []string{profileID})
	if err != nil {
		return out, err
	}
	if m := memberships[profileID]; m != nil {
		out.Memberships = m
	}
	return out, nil
}

// CareerPresence reads a member's Jobs footprint (see Repository.CareerPresence).
func (h *Handler) CareerPresence(ctx context.Context, profileID string) (CareerPresence, error) {
	return h.repo.CareerPresence(ctx, profileID)
}

// MembershipsForProfiles reads several members' employer memberships.
func (h *Handler) MembershipsForProfiles(ctx context.Context, profileIDs []string) (map[string][]MembershipSummary, error) {
	return h.repo.MembershipsForProfiles(ctx, profileIDs)
}

// MembershipsForProfiles reads the employer memberships of several members in
// one query, keyed by profile ID. Revoked memberships are left out.
func (r *Repository) MembershipsForProfiles(ctx context.Context, profileIDs []string) (map[string][]MembershipSummary, error) {
	out := map[string][]MembershipSummary{}
	ids := make([]string, 0, len(profileIDs))
	for _, id := range profileIDs {
		if validUUID(id) {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
		select m.profile_id::text, o.id::text, o.name, m.role, m.status, (l.employer_org_id is not null)
		from linear_job.employer_memberships m
		join linear_job.employer_organizations o on o.id=m.organization_id
		left join linear_job.employer_erp_links l on l.employer_org_id=o.id
		where m.profile_id = any($1::uuid[]) and m.status <> 'revoked'
		order by m.profile_id, o.name, o.id`, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var profileID string
		var m MembershipSummary
		if err := rows.Scan(&profileID, &m.OrganizationID, &m.OrganizationName, &m.Role, &m.Status, &m.ERPLinked); err != nil {
			return nil, err
		}
		out[profileID] = append(out[profileID], m)
	}
	return out, rows.Err()
}
