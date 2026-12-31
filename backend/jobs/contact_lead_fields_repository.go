package jobs

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

type contactLeadFieldsStore interface {
	attachContactLeadFields(ctx context.Context, contacts []*Contact)
	saveContactLeadFields(ctx context.Context, id, profileID string, status string, setFollowUp bool, followUpAt *time.Time, setTags bool, tags []string) error
	markContactReachedOut(ctx context.Context, id, profileID string, setFollowUp bool, followUpAt *time.Time) error
}

// attachContactLeadFields hydrates lead_status, next_follow_up_at, and tags
// onto contacts in one indexed query.
func (r *Repository) attachContactLeadFields(ctx context.Context, contacts []*Contact) {
	if r == nil || r.db == nil || len(contacts) == 0 {
		return
	}
	ids := make([]string, 0, len(contacts))
	byID := make(map[string]*Contact, len(contacts))
	for _, c := range contacts {
		if c == nil || c.ID == "" {
			continue
		}
		ids = append(ids, c.ID)
		byID[c.ID] = c
	}
	if len(ids) == 0 {
		return
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, lead_status, next_follow_up_at, tags
  from jobs.jobtrace_contacts
 where id = any($1::uuid[])`, ids)
	if err != nil {
		slog.WarnContext(ctx, "jobs: contact lead fields lookup", "err", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var (
			id, status string
			followAt   pgtype.Timestamptz
			tags       []string
		)
		if err := rows.Scan(&id, &status, &followAt, &tags); err != nil {
			slog.WarnContext(ctx, "jobs: contact lead fields scan", "err", err)
			return
		}
		c := byID[id]
		if c == nil {
			continue
		}
		c.LeadStatus = status
		c.NextFollowUpAt = pgTimestamptzPtr(followAt)
		if len(tags) > 0 {
			c.Tags = tags
		}
	}
	if err := rows.Err(); err != nil {
		slog.WarnContext(ctx, "jobs: contact lead fields rows err", "err", err)
	}
}

func (r *Repository) saveContactLeadFields(ctx context.Context, id, profileID string, status string, setFollowUp bool, followUpAt *time.Time, setTags bool, tags []string) error {
	return saveContactLeadFieldsTx(ctx, r.db.Pool(), id, profileID, status, setFollowUp, followUpAt, setTags, tags)
}

func saveContactLeadFieldsTx(ctx context.Context, db postgres.DBTX, id, profileID string, status string, setFollowUp bool, followUpAt *time.Time, setTags bool, tags []string) error {
	cid, err := database.ParseUUID(id)
	if err != nil {
		return err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	var statusParam *string
	if status != "" {
		norm := normalizeLeadStatus(status)
		statusParam = &norm
	}
	cleanTags := normalizeLeadTags(tags)
	if cleanTags == nil {
		cleanTags = []string{}
	}
	tag, err := db.Exec(ctx, `
update jobs.jobtrace_contacts
   set lead_status       = coalesce($3::text, lead_status),
       next_follow_up_at = case when $4::bool then $5::timestamptz else next_follow_up_at end,
       tags              = case when $6::bool then $7::text[] else tags end,
       updated_at        = now()
 where id = $1::uuid and profile_id = $2::uuid`,
		cid, pid,
		database.OptionalText(statusParam),
		setFollowUp, optTimestamptz(followUpAt),
		setTags, cleanTags,
	)
	if err == nil && tag.RowsAffected() == 0 {
		return errContactMissing
	}
	return err
}

// markContactReachedOut moves a new or cold lead to reached_out without
// pulling a replied, referred or active contact backwards.
func (r *Repository) markContactReachedOut(ctx context.Context, id, profileID string, setFollowUp bool, followUpAt *time.Time) error {
	cid, err := database.ParseUUID(id)
	if err != nil {
		return err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return err
	}
	_, err = r.db.Pool().Exec(ctx, `
update jobs.jobtrace_contacts
   set lead_status       = case when lead_status in ('new', 'cold') then 'reached_out' else lead_status end,
       next_follow_up_at = case when $3::bool then $4::timestamptz else next_follow_up_at end,
       updated_at        = now()
 where id = $1::uuid and profile_id = $2::uuid`,
		cid, pid, setFollowUp, optTimestamptz(followUpAt))
	return err
}
