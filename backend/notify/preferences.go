package notify

import "context"

// resolveDeliveryPreference asks whether we may mail this person about this event.
// Jobs only uses linear_job.notification_preferences (no Learn review digests).
func resolveDeliveryPreference(
	ctx context.Context,
	db DBTX,
	params Params,
) (emailPreference, error) {
	preferences, err := listEmailPreferences(ctx, db, params)
	if err != nil {
		return emailPreference{}, err
	}
	return selectEmailPreference(params.Workspace, params.Event, preferences), nil
}
