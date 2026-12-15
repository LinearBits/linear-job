package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/jackc/pgx/v5/pgtype"
)

var errSavedSearchLimit = errors.New("saved search limit reached")

// SavedSearch is a named, independently-alerting search subscription.
type SavedSearch struct {
	ID                      string          `json:"id"`
	ProfileID               string          `json:"-"`
	Name                    string          `json:"name"`
	Filter                  json.RawMessage `json:"filter"`
	ResumeID                string          `json:"resumeId,omitempty"`
	MatchFloor              int             `json:"matchFloor"`
	Channels                []string        `json:"channels"`
	Cadence                 string          `json:"cadence"`
	QuietStart              *int            `json:"quietStart,omitempty"`
	QuietEnd                *int            `json:"quietEnd,omitempty"`
	Timezone                string          `json:"timezone"`
	DailyCap                int             `json:"dailyCap"`
	LastAlertAt             *time.Time      `json:"lastAlertAt,omitempty"`
	CursorAt                time.Time       `json:"cursorAt"`
	CursorJobID             string          `json:"-"`
	Active                  bool            `json:"active"`
	HitCount                int             `json:"hitCount"`
	CreatedAt               time.Time       `json:"createdAt"`
	UpdatedAt               time.Time       `json:"updatedAt"`
	PriorityAlerts          bool            `json:"priorityAlerts"`
	PriorityAlertsEnabledAt *time.Time      `json:"-"`
	// Feed state (owner's list only): without it a reloaded client could not
	// tell an existing feed from none and re-saving rotated the token.
	FeedToken   string `json:"feedToken,omitempty"`
	WebhookURL  string `json:"webhookUrl,omitempty"`
	JSONFeedURL string `json:"jsonFeedUrl,omitempty"`
	RSSFeedURL  string `json:"rssFeedUrl,omitempty"`
}

// SavedSearchInput carries a create or update. On update, ID must be set.
type SavedSearchInput struct {
	ID                      string
	ProfileID               string
	Name                    string
	Filter                  json.RawMessage
	ResumeID                string // "" = none
	MatchFloor              int
	Channels                []string
	Cadence                 string
	QuietStart              *int
	QuietEnd                *int
	Timezone                string
	DailyCap                int
	Active                  bool
	MaxCount                *int
	PriorityAlertsSet       bool
	PriorityAlertsEnabledAt *time.Time
}

// savedSearchStore is the capability interface the handler and dispatcher assert
// on h.repo, matching the established optional-interface pattern (boardScoreStore
// etc.) rather than widening the big Store interface and every test fake.
type savedSearchStore interface {
	CreateSavedSearch(ctx context.Context, in SavedSearchInput) (SavedSearch, error)
	GetSavedSearch(ctx context.Context, id, profileID string) (*SavedSearch, error)
	ListSavedSearches(ctx context.Context, profileID string) ([]SavedSearch, error)
	UpdateSavedSearch(ctx context.Context, in SavedSearchInput) (*SavedSearch, error)
	DeleteSavedSearch(ctx context.Context, id, profileID string) (bool, error)
	CountSavedSearches(ctx context.Context, profileID string) (int, error)
	// ListDueSavedSearches returns one id-ordered, cursor-paginated batch of
	// active/alerting searches: rows with id > cursor, capped at limit. Pass ""
	// to start a sweep from the beginning; the caller advances the cursor to the
	// last row's id, or back to "" once a batch comes back shorter than limit
	// (the sweep is exhausted).
	ListDueSavedSearches(ctx context.Context, cursor string, limit int) ([]SavedSearch, error)
	InsertSavedSearchHit(ctx context.Context, searchID, jobID string, score *int) (bool, error)
	CountSavedSearchHitsSince(ctx context.Context, searchID string, since time.Time) (int, error)
	MarkSavedSearchAlerted(ctx context.Context, id string, cursor time.Time, jobID string) error
	ListActiveSavedSearchCompanies(ctx context.Context) ([]string, error)
	ListActiveSavedSearchResumes(ctx context.Context) ([]string, error)
}

func optUUIDParam(s string) (pgtype.UUID, error) {
	if strings.TrimSpace(s) == "" {
		return pgtype.UUID{}, nil
	}
	// Malformed optional ids (e.g. guest "local-…") are treated as absent so
	// list/create paths return empty filters / NULL columns instead of 500s.
	uid, ok := database.ResourceUUID(s)
	if !ok {
		return pgtype.UUID{}, nil
	}
	return uid, nil
}

func optInt4(p *int) pgtype.Int4 {
	if p == nil {
		return pgtype.Int4{}
	}
	return pgtype.Int4{Int32: int32(*p), Valid: true}
}

func priorityAlertTimestamp(at *time.Time) pgtype.Timestamptz {
	if at == nil {
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: *at, Valid: true}
}

// keysetCursorUUID converts a worker-tracked resume cursor into the uuid a
// keyset-paginated query compares rows against with `id > cursor`. Unlike
// optUUIDParam, "" must map to a valid all-zero uuid (not an invalid/null
// one): a null uuid makes every `> cursor` comparison evaluate to null in
// Postgres, matching zero rows, whereas the all-zero uuid sorts before every
// real (gen_random_uuid()) row and so correctly means "start of the sweep".
func keysetCursorUUID(cursor string) (pgtype.UUID, error) {
	if cursor == "" {
		return pgtype.UUID{Valid: true}, nil
	}
	return database.ParseUUID(cursor)
}

func savedFilterBytes(raw json.RawMessage) []byte {
	if len(raw) == 0 {
		return []byte("{}")
	}
	return raw
}

// savedSearchFromRow converts the shared projection (Create/Get/Update/Due all
// have an identical field set) into the domain struct. Callers cast their
// specific generated row to GetSavedSearchRow first.
func savedSearchFromRow(r postgres.GetSavedSearchRow) SavedSearch {
	ss := SavedSearch{
		ID:          r.ID,
		ProfileID:   r.ProfileID,
		Name:        r.Name,
		Filter:      json.RawMessage(savedFilterBytes(r.Filter)),
		ResumeID:    r.ResumeID,
		MatchFloor:  int(r.MatchFloor),
		Channels:    nonNilSlice(r.Channels),
		Cadence:     r.Cadence,
		Timezone:    r.Timezone,
		DailyCap:    int(r.DailyCap),
		CursorAt:    database.PgTimestamptzTime(r.CursorAt),
		CursorJobID: r.CursorJobID,
		Active:      r.Active,
		CreatedAt:   database.PgTimestamptzTime(r.CreatedAt),
		UpdatedAt:   database.PgTimestamptzTime(r.UpdatedAt),
	}
	if r.QuietStart.Valid {
		v := int(r.QuietStart.Int32)
		ss.QuietStart = &v
	}
	if r.QuietEnd.Valid {
		v := int(r.QuietEnd.Int32)
		ss.QuietEnd = &v
	}
	if r.LastAlertAt.Valid {
		t := r.LastAlertAt.Time
		ss.LastAlertAt = &t
	}
	if r.PriorityAlertsEnabledAt.Valid {
		t := r.PriorityAlertsEnabledAt.Time
		ss.PriorityAlertsEnabledAt = &t
		ss.PriorityAlerts = true
	}
	return ss
}

func (r *Repository) CreateSavedSearch(ctx context.Context, in SavedSearchInput) (SavedSearch, error) {
	profileID, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return SavedSearch{}, err
	}
	resumeID, err := optUUIDParam(in.ResumeID)
	if err != nil {
		return SavedSearch{}, err
	}
	params := postgres.CreateSavedSearchParams{
		ProfileID:               profileID,
		Name:                    in.Name,
		Filter:                  savedFilterBytes(in.Filter),
		ResumeID:                resumeID,
		MatchFloor:              int32(in.MatchFloor),
		Channels:                nonNilSlice(in.Channels),
		Cadence:                 in.Cadence,
		QuietStart:              optInt4(in.QuietStart),
		QuietEnd:                optInt4(in.QuietEnd),
		Timezone:                in.Timezone,
		DailyCap:                int32(in.DailyCap),
		Active:                  in.Active,
		PriorityAlertsEnabledAt: priorityAlertTimestamp(in.PriorityAlertsEnabledAt),
	}
	var row postgres.CreateSavedSearchRow
	if in.MaxCount == nil {
		row, err = r.db.Q.CreateSavedSearch(ctx, params)
	} else {
		row, err = r.createSavedSearchUnderLimit(ctx, params, *in.MaxCount)
	}
	if err != nil {
		return SavedSearch{}, err
	}
	return savedSearchFromRow(postgres.GetSavedSearchRow(row)), nil
}

func (r *Repository) createSavedSearchUnderLimit(ctx context.Context, in postgres.CreateSavedSearchParams, limit int) (postgres.CreateSavedSearchRow, error) {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return postgres.CreateSavedSearchRow{}, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if _, err := tx.Exec(ctx, "select pg_advisory_xact_lock(hashtextextended('jobtrace:saved-searches:' || $1::uuid::text, 0))", in.ProfileID); err != nil {
		return postgres.CreateSavedSearchRow{}, err
	}
	queries := postgres.New(tx)
	n, err := queries.CountSavedSearchesForProfile(ctx, in.ProfileID)
	if err != nil {
		return postgres.CreateSavedSearchRow{}, err
	}
	if int(n) >= limit {
		return postgres.CreateSavedSearchRow{}, errSavedSearchLimit
	}
	row, err := queries.CreateSavedSearch(ctx, in)
	if err != nil {
		return postgres.CreateSavedSearchRow{}, err
	}
	return row, tx.Commit(ctx)
}

func (r *Repository) GetSavedSearch(ctx context.Context, id, profileID string) (*SavedSearch, error) {
	sid, err := database.ParseUUID(id)
	if err != nil {
		return nil, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetSavedSearch(ctx, postgres.GetSavedSearchParams{ID: sid, ProfileID: pid})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	ss := savedSearchFromRow(row)
	return &ss, nil
}

func (r *Repository) ListSavedSearches(ctx context.Context, profileID string) ([]SavedSearch, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListSavedSearches(ctx, pid)
	if err != nil {
		return nil, err
	}
	out := make([]SavedSearch, len(rows))
	for i, row := range rows {
		ss := savedSearchFromRow(postgres.GetSavedSearchRow{
			ID: row.ID, ProfileID: row.ProfileID, Name: row.Name, Filter: row.Filter,
			ResumeID: row.ResumeID, MatchFloor: row.MatchFloor, Channels: row.Channels,
			Cadence: row.Cadence, QuietStart: row.QuietStart, QuietEnd: row.QuietEnd,
			Timezone: row.Timezone, DailyCap: row.DailyCap, LastAlertAt: row.LastAlertAt,
			CursorAt: row.CursorAt, CursorJobID: row.CursorJobID, Active: row.Active, CreatedAt: row.CreatedAt, UpdatedAt: row.UpdatedAt,
			PriorityAlertsEnabledAt: row.PriorityAlertsEnabledAt,
		})
		ss.HitCount = int(row.HitCount)
		out[i] = ss
	}
	if len(out) == 0 {
		return out, nil
	}
	// Feed token + webhook live outside the generated projection; one extra
	// read keeps sqlc's ListSavedSearches untouched.
	feedRows, err := r.db.Pool().Query(ctx, `
select id::text, feed_token, webhook_url
from linear_job.jobtrace_saved_searches
where profile_id = $1::uuid and (feed_token <> '' or webhook_url <> '')`, pid)
	if err != nil {
		return nil, err
	}
	defer feedRows.Close()
	byID := make(map[string]int, len(out))
	for i := range out {
		byID[out[i].ID] = i
	}
	for feedRows.Next() {
		var id, token, webhook string
		if err := feedRows.Scan(&id, &token, &webhook); err != nil {
			return nil, err
		}
		if i, ok := byID[id]; ok {
			out[i].FeedToken, out[i].WebhookURL = token, webhook
			out[i].JSONFeedURL, out[i].RSSFeedURL = savedSearchFeedURLs(token)
		}
	}
	return out, feedRows.Err()
}

// savedSearchFeedURLs is the JSON and RSS path pair for a feed token ("" when
// the feed is off).
func savedSearchFeedURLs(token string) (jsonURL, rssURL string) {
	if token == "" {
		return "", ""
	}
	return "/api/jobs/feeds/" + token + ".json", "/api/jobs/feeds/" + token + ".rss"
}

func (r *Repository) UpdateSavedSearch(ctx context.Context, in SavedSearchInput) (*SavedSearch, error) {
	sid, err := database.ParseUUID(in.ID)
	if err != nil {
		return nil, nil
	}
	pid, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return nil, err
	}
	resumeID, err := optUUIDParam(in.ResumeID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.UpdateSavedSearch(ctx, postgres.UpdateSavedSearchParams{
		Name:                    in.Name,
		Filter:                  savedFilterBytes(in.Filter),
		ResumeID:                resumeID,
		MatchFloor:              int32(in.MatchFloor),
		Channels:                nonNilSlice(in.Channels),
		Cadence:                 in.Cadence,
		QuietStart:              optInt4(in.QuietStart),
		QuietEnd:                optInt4(in.QuietEnd),
		Timezone:                in.Timezone,
		DailyCap:                int32(in.DailyCap),
		Active:                  in.Active,
		PriorityAlertsEnabledAt: priorityAlertTimestamp(in.PriorityAlertsEnabledAt),
		PriorityAlertsSet:       in.PriorityAlertsSet,
		ID:                      sid,
		ProfileID:               pid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	ss := savedSearchFromRow(postgres.GetSavedSearchRow(row))
	return &ss, nil
}

func (r *Repository) DeleteSavedSearch(ctx context.Context, id, profileID string) (bool, error) {
	sid, err := database.ParseUUID(id)
	if err != nil {
		return false, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteSavedSearch(ctx, postgres.DeleteSavedSearchParams{ID: sid, ProfileID: pid})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) CountSavedSearches(ctx context.Context, profileID string) (int, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return 0, err
	}
	n, err := r.db.Q.CountSavedSearchesForProfile(ctx, pid)
	return int(n), err
}

func (r *Repository) ListDueSavedSearches(ctx context.Context, cursor string, limit int) ([]SavedSearch, error) {
	after, err := keysetCursorUUID(cursor)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListDueSavedSearches(ctx, postgres.ListDueSavedSearchesParams{
		Cursor: after,
		Lim:    int32(limit),
	})
	if err != nil {
		return nil, err
	}
	out := make([]SavedSearch, len(rows))
	for i, row := range rows {
		out[i] = savedSearchFromRow(postgres.GetSavedSearchRow(row))
	}
	return out, nil
}

func (r *Repository) InsertSavedSearchHit(ctx context.Context, searchID, jobID string, score *int) (bool, error) {
	return insertSavedSearchHit(ctx, r.db.Q.InsertSavedSearchHit, searchID, jobID, score)
}

func insertSavedSearchHit(ctx context.Context, insert func(context.Context, postgres.InsertSavedSearchHitParams) (int64, error), searchID, jobID string, score *int) (bool, error) {
	sid, err := database.ParseUUID(searchID)
	if err != nil {
		return false, err
	}
	jid, err := database.ParseUUID(jobID)
	if err != nil {
		return false, err
	}
	n, err := insert(ctx, postgres.InsertSavedSearchHitParams{
		SearchID: sid, JobID: jid, Score: optInt4(score),
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) CountSavedSearchHitsSince(ctx context.Context, searchID string, since time.Time) (int, error) {
	return countSavedSearchHitsSince(ctx, r.db.Q, searchID, since)
}

func countSavedSearchHitsSince(ctx context.Context, queries *postgres.Queries, searchID string, since time.Time) (int, error) {
	sid, err := database.ParseUUID(searchID)
	if err != nil {
		return 0, err
	}
	n, err := queries.CountSavedSearchHitsSince(ctx, postgres.CountSavedSearchHitsSinceParams{
		SearchID: sid, Since: pgtype.Timestamptz{Time: since, Valid: true},
	})
	return int(n), err
}

func (r *Repository) MarkSavedSearchAlerted(ctx context.Context, id string, cursor time.Time, jobID string) error {
	return markSavedSearchAlerted(ctx, r.db.Q, id, cursor, jobID)
}

func markSavedSearchAlerted(ctx context.Context, queries *postgres.Queries, id string, cursor time.Time, jobID string) error {
	sid, err := database.ParseUUID(id)
	if err != nil {
		return err
	}
	var cursorJobID pgtype.UUID
	if jobID != "" {
		cursorJobID, err = database.ParseUUID(jobID)
		if err != nil {
			return err
		}
	}
	return queries.MarkSavedSearchAlerted(ctx, postgres.MarkSavedSearchAlertedParams{
		CursorAt: pgtype.Timestamptz{Time: cursor, Valid: true}, ID: sid,
		CursorJobID: cursorJobID,
	})
}

func (r *Repository) ListActiveSavedSearchCompanies(ctx context.Context) ([]string, error) {
	return r.db.Q.ListActiveSavedSearchCompanies(ctx)
}

func (r *Repository) ListActiveSavedSearchResumes(ctx context.Context) ([]string, error) {
	return r.db.Q.ListActiveSavedSearchResumes(ctx)
}
