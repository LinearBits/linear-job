package employer

import "context"

func (r *Repository) enrichApplicants(ctx context.Context, applicants []Applicant) error {
	if len(applicants) == 0 || r.profileLookup == nil {
		return nil
	}
	ids := make([]string, 0, len(applicants)*2)
	for _, a := range applicants {
		if a.CandidateName == "" || a.CandidateEmail == "" {
			ids = append(ids, a.CandidateProfileID)
		}
		if a.AssigneeProfileID != "" {
			ids = append(ids, a.AssigneeProfileID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, ids)
	if err != nil {
		return err
	}
	for i := range applicants {
		if p, ok := profiles[applicants[i].CandidateProfileID]; ok {
			if applicants[i].CandidateName == "" {
				applicants[i].CandidateName = p.DisplayName
			}
			if applicants[i].CandidateEmail == "" {
				applicants[i].CandidateEmail = p.Email
			}
		}
		if applicants[i].AssigneeProfileID != "" {
			applicants[i].AssigneeDisplayName = profiles[applicants[i].AssigneeProfileID].DisplayName
		}
	}
	return nil
}

func (r *Repository) ListApplicantNotes(ctx context.Context, organizationID, submissionID string) ([]ApplicantNote, error) {
	rows, err := r.db.Pool().Query(ctx, `
		select n.id::text, n.author_profile_id::text,
		  n.body, n.created_at, n.updated_at
		from linear_job.employer_applicant_notes n
		where n.organization_id=$1::uuid and n.submission_id=$2::uuid
		order by n.created_at desc`, organizationID, submissionID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ApplicantNote, 0)
	var authorIDs []string
	for rows.Next() {
		var note ApplicantNote
		if err := rows.Scan(
			&note.ID, &note.AuthorProfileID,
			&note.Body, &note.CreatedAt, &note.UpdatedAt,
		); err != nil {
			return nil, err
		}
		if note.AuthorProfileID != "" {
			authorIDs = append(authorIDs, note.AuthorProfileID)
		}
		out = append(out, note)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(authorIDs) > 0 && r.profileLookup != nil {
		profiles, err := r.profileLookup.ProfileSummariesByIDs(ctx, authorIDs)
		if err != nil {
			return nil, err
		}
		for i := range out {
			out[i].AuthorName = profiles[out[i].AuthorProfileID].DisplayName
		}
	}
	return out, nil
}
