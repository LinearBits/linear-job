package jobs

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/LinearBits/linear-job/internal/applymail"
	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-job/notify"
	"github.com/jackc/pgx/v5"
)

type savedSearchDispatchStore interface {
	WithSavedSearchDispatch(context.Context, SavedSearch, func(Store, savedSearchStore, SavedSearch) error) error
}

type savedSearchDeliveryQueue interface {
	QueueSavedSearchDelivery(context.Context, SavedSearch, Notification, []JobSummary, int, string, func()) error
}

type savedSearchTxStore struct {
	*Repository
	queries     *postgres.Queries
	tx          pgx.Tx
	afterCommit []func()
}

func (r *Repository) WithSavedSearchDispatch(ctx context.Context, search SavedSearch, run func(Store, savedSearchStore, SavedSearch) error) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	var lockedID string
	if err := tx.QueryRow(ctx, `select id::text from linear_job.jobtrace_saved_searches
where id=$1::uuid and profile_id=$2::uuid for update`, search.ID, search.ProfileID).Scan(&lockedID); err != nil {
		if database.IsNoRows(err) {
			return nil
		}
		return err
	}
	sid, err := database.ParseUUID(search.ID)
	if err != nil {
		return err
	}
	pid, err := database.ParseUUID(search.ProfileID)
	if err != nil {
		return err
	}
	queries := postgres.New(tx)
	row, err := queries.GetSavedSearch(ctx, postgres.GetSavedSearchParams{ID: sid, ProfileID: pid})
	if err != nil {
		return err
	}
	store := &savedSearchTxStore{Repository: r, queries: queries, tx: tx}
	if err := run(store, store, savedSearchFromRow(row)); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	for _, deliver := range store.afterCommit {
		deliver()
	}
	return nil
}

func (s *savedSearchTxStore) InsertSavedSearchHit(ctx context.Context, searchID, jobID string, score *int) (bool, error) {
	return insertSavedSearchHit(ctx, s.queries.InsertSavedSearchHit, searchID, jobID, score)
}

func (s *savedSearchTxStore) CountSavedSearchHitsSince(ctx context.Context, searchID string, since time.Time) (int, error) {
	return countSavedSearchHitsSince(ctx, s.queries, searchID, since)
}

func (s *savedSearchTxStore) MarkSavedSearchAlerted(ctx context.Context, id string, cursor time.Time, jobID string) error {
	return markSavedSearchAlerted(ctx, s.queries, id, cursor, jobID)
}

func (s *savedSearchTxStore) CreateNotification(ctx context.Context, profileID, kind, title, body string, jobID, applicationID *string) (Notification, error) {
	return createJobNotification(ctx, s.queries, profileID, kind, title, body, jobID, applicationID)
}

func (s *savedSearchTxStore) QueueSavedSearchDelivery(ctx context.Context, search SavedSearch, notification Notification, jobs []JobSummary, withheld int, base string, afterCommit func()) error {
	if channelEnabled(search.Channels, "email") {
		digest := buildSavedSearchDigest(base, search, jobs, withheld)
		var body strings.Builder
		body.WriteString(notification.Body + "\n")
		for _, job := range digest.Jobs {
			fmt.Fprintf(&body, "\n%s — %s\n%s\n", job.Title, job.Company, job.ActionURL)
		}
		if digest.Withheld > 0 {
			fmt.Fprintf(&body, "\n%d more matches are available in your saved search.\n", digest.Withheld)
		}
		if _, err := notify.Enqueue(ctx, s.tx, notify.Params{
			ProfileID: search.ProfileID, Workspace: notify.WorkspaceCandidate, Event: "job_match",
			DedupeKey: fmt.Sprintf("saved-search:%s:%d", search.ID, notification.ID),
			// A name saved before names were kept to one line must not fail
			// the send (and retry it) on a header line break.
			Subject: applymail.OneLineHeader(notification.Title), Body: body.String(),
			DigestKey: "saved-search-digest:" + search.ID, DigestSubject: savedSearchDigestSubject(search),
		}); err != nil {
			return err
		}
	}
	s.afterCommit = append(s.afterCommit, afterCommit)
	return nil
}

// savedSearchDigestSubject titles a daily or weekly email that may gather
// several alert passes, so it names the search instead of one pass's count.
func savedSearchDigestSubject(search SavedSearch) string {
	name := applymail.OneLineHeader(search.Name)
	if name == "" {
		return "New job matches for your saved search"
	}
	return clampLen("New job matches for "+name, 200)
}
