package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// WorkSearchActivity is one work-search activity a member logged by hand, in
// the shape the Work search page keeps it (manualActivities.ts). ID is the
// browser's own id ("wsa_…"), which is what every route addresses.
type WorkSearchActivity struct {
	ID            string    `json:"id"`
	Date          string    `json:"date"`
	Category      string    `json:"category"`
	Organization  string    `json:"organization"`
	RoleOrTopic   string    `json:"roleOrTopic"`
	ContactPerson string    `json:"contactPerson,omitempty"`
	Method        string    `json:"method"`
	Result        string    `json:"result"`
	Notes         string    `json:"notes,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

// WorkSearchActivityInput is a validated activity ready to store. CreatedAt is
// only used when the row is new: an Undo or a device upload keeps the time the
// activity was first logged.
type WorkSearchActivityInput struct {
	ClientID      string     `json:"client_id"`
	Date          time.Time  `json:"activity_date"`
	Category      string     `json:"category"`
	Organization  string     `json:"organization"`
	RoleOrTopic   string     `json:"role_or_topic"`
	ContactPerson string     `json:"contact_person"`
	Method        string     `json:"method"`
	Result        string     `json:"result"`
	Notes         string     `json:"notes"`
	CreatedAt     *time.Time `json:"created_at"`
}

// WorkSearchImportOutcome says what happened to each uploaded activity, by id.
type WorkSearchImportOutcome struct {
	Imported []string
	Existing []string
	// Full lists the activities left out because the record reached its cap.
	Full []string
}

// errWorkSearchFull is returned when a new activity would take the member past
// maxWorkSearchActivities.
var errWorkSearchFull = errors.New("work-search record is full")

type workSearchStore interface {
	ListWorkSearchActivities(ctx context.Context, profileID string, limit int) ([]WorkSearchActivity, error)
	// PutWorkSearchActivity creates the activity or replaces the member's own
	// copy with the same id; created reports which.
	PutWorkSearchActivity(ctx context.Context, profileID string, in WorkSearchActivityInput, maxRows int) (activity WorkSearchActivity, created bool, err error)
	// ImportWorkSearchActivities adds the activities the member does not have
	// yet and leaves every existing one as it is.
	ImportWorkSearchActivities(ctx context.Context, profileID string, in []WorkSearchActivityInput, maxRows int) (WorkSearchImportOutcome, error)
	DeleteWorkSearchActivity(ctx context.Context, profileID, clientID string) (bool, error)
}

func workSearchActivityFromRow(row postgres.JobsJobtraceWorkSearchActivity) WorkSearchActivity {
	return WorkSearchActivity{
		ID:            row.ClientID,
		Date:          database.PgDateString(row.ActivityDate),
		Category:      row.Category,
		Organization:  row.Organization,
		RoleOrTopic:   row.RoleOrTopic,
		ContactPerson: row.ContactPerson,
		Method:        row.Method,
		Result:        row.Result,
		Notes:         row.Notes,
		CreatedAt:     database.PgTimestamptzTime(row.CreatedAt),
		UpdatedAt:     database.PgTimestamptzTime(row.UpdatedAt),
	}
}

func workSearchInsertParams(pid pgtype.UUID, in WorkSearchActivityInput) postgres.InsertJobtraceWorkSearchActivityParams {
	params := postgres.InsertJobtraceWorkSearchActivityParams{
		ProfileID:     pid,
		ClientID:      in.ClientID,
		ActivityDate:  pgtype.Date{Time: in.Date, Valid: true},
		Category:      in.Category,
		Organization:  in.Organization,
		RoleOrTopic:   in.RoleOrTopic,
		ContactPerson: in.ContactPerson,
		Method:        in.Method,
		Result:        in.Result,
		Notes:         in.Notes,
	}
	if in.CreatedAt != nil {
		params.CreatedAt = pgtype.Timestamptz{Time: *in.CreatedAt, Valid: true}
	}
	return params
}

func (r *Repository) ListWorkSearchActivities(ctx context.Context, profileID string, limit int) ([]WorkSearchActivity, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListJobtraceWorkSearchActivities(ctx, postgres.ListJobtraceWorkSearchActivitiesParams{
		ProfileID: pid, MaxRows: database.Int32Clamp(limit),
	})
	if err != nil {
		return nil, err
	}
	out := make([]WorkSearchActivity, len(rows))
	for i, row := range rows {
		out[i] = workSearchActivityFromRow(row)
	}
	return out, nil
}

func (r *Repository) PutWorkSearchActivity(ctx context.Context, profileID string, in WorkSearchActivityInput, maxRows int) (WorkSearchActivity, bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return WorkSearchActivity{}, false, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return WorkSearchActivity{}, false, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := r.db.Q.WithTx(tx)
	if err := q.LockJobtraceWorkSearchActivities(ctx, profileID); err != nil {
		return WorkSearchActivity{}, false, err
	}
	row, err := q.UpdateJobtraceWorkSearchActivity(ctx, postgres.UpdateJobtraceWorkSearchActivityParams{
		ActivityDate:  pgtype.Date{Time: in.Date, Valid: true},
		Category:      in.Category,
		Organization:  in.Organization,
		RoleOrTopic:   in.RoleOrTopic,
		ContactPerson: in.ContactPerson,
		Method:        in.Method,
		Result:        in.Result,
		Notes:         in.Notes,
		ProfileID:     pid,
		ClientID:      in.ClientID,
	})
	created := false
	if database.IsNoRows(err) {
		count, countErr := q.CountJobtraceWorkSearchActivities(ctx, pid)
		if countErr != nil {
			return WorkSearchActivity{}, false, countErr
		}
		if int(count) >= maxRows {
			return WorkSearchActivity{}, false, errWorkSearchFull
		}
		row, err = q.InsertJobtraceWorkSearchActivity(ctx, workSearchInsertParams(pid, in))
		created = true
	}
	if err != nil {
		return WorkSearchActivity{}, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return WorkSearchActivity{}, false, err
	}
	return workSearchActivityFromRow(row), created, nil
}

func (r *Repository) ImportWorkSearchActivities(ctx context.Context, profileID string, in []WorkSearchActivityInput, maxRows int) (WorkSearchImportOutcome, error) {
	out := WorkSearchImportOutcome{Imported: []string{}, Existing: []string{}, Full: []string{}}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return out, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return out, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	q := r.db.Q.WithTx(tx)
	if err := q.LockJobtraceWorkSearchActivities(ctx, profileID); err != nil {
		return out, err
	}
	ids, err := q.ListJobtraceWorkSearchActivityClientIDs(ctx, pid)
	if err != nil {
		return out, err
	}
	have := make(map[string]bool, len(ids))
	for _, id := range ids {
		have[id] = true
	}
	pending := make([]WorkSearchActivityInput, 0, len(in))
	needed := make(map[string]bool, len(in))
	for _, item := range in {
		if have[item.ClientID] || needed[item.ClientID] || len(have)+len(needed) >= maxRows {
			continue
		}
		needed[item.ClientID] = true
		pending = append(pending, item)
	}
	inserted := make(map[string]bool, len(pending))
	if len(pending) > 0 {
		payload, err := json.Marshal(pending)
		if err != nil {
			return out, err
		}
		ids, err := q.ImportJobtraceWorkSearchActivities(ctx, postgres.ImportJobtraceWorkSearchActivitiesParams{
			ProfileID: pid, Activities: payload,
		})
		if err != nil {
			return out, err
		}
		for _, id := range ids {
			inserted[id] = true
		}
	}
	for _, item := range in {
		id := item.ClientID
		switch {
		case inserted[id]:
			out.Imported = append(out.Imported, id)
			delete(inserted, id)
		case have[id] || needed[id]:
			out.Existing = append(out.Existing, id)
		default:
			out.Full = append(out.Full, id)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return out, err
	}
	return out, nil
}

func (r *Repository) DeleteWorkSearchActivity(ctx context.Context, profileID, clientID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteJobtraceWorkSearchActivity(ctx, postgres.DeleteJobtraceWorkSearchActivityParams{
		ProfileID: pid, ClientID: clientID,
	})
	return n > 0, err
}
