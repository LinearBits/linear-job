package employer

import (
	"context"

	"github.com/LinearBits/linear-job/notify"
)

func (r *Repository) enqueueCandidateNotificationEmail(
	ctx context.Context,
	db notify.DBTX,
	profileID, event, dedupeKey, subject, body string,
	employerMessageID *int64,
) (bool, error) {
	if r == nil || !r.notificationEmailAvailable {
		return false, nil
	}
	return notify.Enqueue(ctx, db, r.profileLookup, notify.Params{
		ProfileID:         profileID,
		Workspace:         notify.WorkspaceCandidate,
		Event:             event,
		DedupeKey:         dedupeKey,
		Subject:           subject,
		Body:              body,
		EmployerMessageID: employerMessageID,
	})
}

func (r *Repository) notifyOrganizationMembers(
	ctx context.Context,
	db notify.DBTX,
	organizationID, actorID, event, kind, dedupePrefix, title, body, submissionID, postingID string,
) error {
	rows, err := db.Query(ctx, `
		select profile_id::text
		from linear_job.employer_memberships
		where organization_id=$1::uuid
		  and status='active'
		  and profile_id is not null
		order by joined_at nulls last, id`,
		organizationID,
	)
	if err != nil {
		return err
	}
	defer rows.Close()
	profileIDs := make([]string, 0)
	for rows.Next() {
		var profileID string
		if err := rows.Scan(&profileID); err != nil {
			return err
		}
		profileIDs = append(profileIDs, profileID)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, profileID := range profileIDs {
		if profileID == actorID {
			continue
		}
		if _, err := db.Exec(ctx, `
			insert into linear_job.employer_notifications(
			  organization_id, profile_id, kind, title, body, submission_id, posting_id
			) values (
			  $1::uuid, $2::uuid, $3, $4, $5,
			  nullif($6, '')::uuid, nullif($7, '')::uuid
			)`,
			organizationID, profileID, kind, title, body, submissionID, postingID,
		); err != nil {
			return err
		}
		if r == nil || !r.notificationEmailAvailable {
			continue
		}
		if _, err := notify.Enqueue(ctx, db, r.profileLookup, notify.Params{
			ProfileID:      profileID,
			OrganizationID: organizationID,
			Workspace:      notify.WorkspaceEmployer,
			Event:          event,
			DedupeKey:      dedupePrefix + ":" + profileID,
			Subject:        title,
			Body:           body,
		}); err != nil {
			return err
		}
	}
	return nil
}
