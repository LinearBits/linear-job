package jobs

import (
	"context"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
)

// Contact is a person the user knows or has met in a hiring process.
type Contact struct {
	ID             string     `json:"id"`
	CompanyID      string     `json:"companyId,omitempty"`
	CompanyName    string     `json:"companyName"`
	FullName       string     `json:"fullName"`
	Role           string     `json:"role"`
	Email          string     `json:"email"`
	LinkedInURL    string     `json:"linkedinUrl"`
	Relationship   string     `json:"relationship"`
	Source         string     `json:"source"`
	Notes          string     `json:"notes"`
	LeadStatus     string     `json:"leadStatus,omitempty"`
	NextFollowUpAt *time.Time `json:"nextFollowUpAt,omitempty"`
	Tags           []string   `json:"tags,omitempty"`
	CreatedAt      time.Time  `json:"createdAt"`
	UpdatedAt      time.Time  `json:"updatedAt"`
}

type ContactInput struct {
	ID                string
	ProfileID         string
	CompanyID         string
	CompanyName       string
	FullName          string
	Role              string
	Email             string
	LinkedInURL       string
	Relationship      string
	Source            string
	Notes             string
	LeadStatus        string
	SetNextFollowUpAt bool
	NextFollowUpAt    *time.Time
	SetTags           bool
	Tags              []string
}

// ContactTouch is one logged interaction, optionally scheduling a follow-up.
type ContactTouch struct {
	ID            int64      `json:"id"`
	ContactID     string     `json:"contactId"`
	ApplicationID string     `json:"applicationId,omitempty"`
	Channel       string     `json:"channel"`
	Direction     string     `json:"direction"`
	Summary       string     `json:"summary"`
	OccurredAt    time.Time  `json:"occurredAt"`
	FollowUpAt    *time.Time `json:"followUpAt,omitempty"`
}

type ContactTouchInput struct {
	ProfileID     string
	ContactID     string
	ApplicationID string
	Channel       string
	Direction     string
	Summary       string
	FollowUpAt    *time.Time
}

// FollowUp is a due/overdue reminder joined to its contact.
type FollowUp struct {
	ID            int64     `json:"id"`
	ContactID     string    `json:"contactId"`
	ApplicationID string    `json:"applicationId,omitempty"`
	Channel       string    `json:"channel"`
	Summary       string    `json:"summary"`
	FollowUpAt    time.Time `json:"followUpAt"`
	ContactName   string    `json:"contactName"`
	CompanyName   string    `json:"companyName"`
}

// contactStore is the capability interface for the contacts CRM, type-asserted on
// h.repo like the other optional stores.
type contactStore interface {
	CreateContact(ctx context.Context, in ContactInput) (Contact, error)
	GetContact(ctx context.Context, id, profileID string) (*Contact, error)
	FindContactDuplicate(ctx context.Context, profileID, email, linkedin string) (*Contact, error)
	ListContacts(ctx context.Context, profileID, companyID, applicationID string) ([]Contact, error)
	UpdateContact(ctx context.Context, in ContactInput) (*Contact, error)
	DeleteContact(ctx context.Context, id, profileID string) (bool, error)
	AttachContact(ctx context.Context, profileID, applicationID, contactID string) (bool, error)
	DetachContact(ctx context.Context, profileID, applicationID, contactID string) (bool, error)
	CreateContactTouch(ctx context.Context, in ContactTouchInput) (*ContactTouch, error)
	ListContactTouches(ctx context.Context, profileID, contactID string) ([]ContactTouch, error)
	ListDueFollowUps(ctx context.Context, profileID string, now time.Time) ([]FollowUp, error)
	ListApplicationFollowUps(ctx context.Context, profileID, applicationID string) ([]FollowUp, error)
}

func optTimestamptz(t *time.Time) pgtype.Timestamptz {
	if t == nil {
		return pgtype.Timestamptz{}
	}
	return pgtype.Timestamptz{Time: *t, Valid: true}
}

func contactFromRow(r postgres.GetContactRow) Contact {
	return Contact{
		ID:           r.ID,
		CompanyID:    r.CompanyID,
		CompanyName:  r.CompanyName,
		FullName:     r.FullName,
		Role:         r.Role,
		Email:        r.Email,
		LinkedInURL:  r.LinkedinUrl,
		Relationship: r.Relationship,
		Source:       r.Source,
		Notes:        r.Notes,
		CreatedAt:    database.PgTimestamptzTime(r.CreatedAt),
		UpdatedAt:    database.PgTimestamptzTime(r.UpdatedAt),
	}
}

func (r *Repository) CreateContact(ctx context.Context, in ContactInput) (Contact, error) {
	pid, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return Contact{}, err
	}
	companyID, err := optUUIDParam(in.CompanyID)
	if err != nil {
		return Contact{}, err
	}
	// jobtrace_contacts checks both columns against fixed vocabularies, so an
	// empty value from a caller would fail the insert as a 500.
	if in.Source == "" {
		in.Source = "manual"
	}
	if in.Relationship == "" {
		in.Relationship = "unknown"
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return Contact{}, err
	}
	defer database.RollbackTx(ctx, tx)
	row, err := r.db.Q.WithTx(tx).CreateContact(ctx, postgres.CreateContactParams{
		ProfileID:    pid,
		CompanyID:    companyID,
		CompanyName:  in.CompanyName,
		FullName:     in.FullName,
		Role:         in.Role,
		Email:        in.Email,
		LinkedinUrl:  in.LinkedInURL,
		Relationship: in.Relationship,
		Source:       in.Source,
		Notes:        in.Notes,
	})
	if err != nil {
		return Contact{}, err
	}
	c := contactFromRow(postgres.GetContactRow(row))
	if in.LeadStatus != "" || in.SetNextFollowUpAt || in.SetTags {
		if err := saveContactLeadFieldsTx(ctx, tx, c.ID, in.ProfileID, in.LeadStatus, in.SetNextFollowUpAt, in.NextFollowUpAt, in.SetTags, in.Tags); err != nil {
			return Contact{}, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return Contact{}, err
	}
	r.attachContactLeadFields(ctx, []*Contact{&c})
	return c, nil
}

func (r *Repository) GetContact(ctx context.Context, id, profileID string) (*Contact, error) {
	cid, err := database.ParseUUID(id)
	if err != nil {
		return nil, nil //nolint:nilerr // malformed UUID treated as not found
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetContact(ctx, postgres.GetContactParams{ID: cid, ProfileID: pid})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	c := contactFromRow(row)
	r.attachContactLeadFields(ctx, []*Contact{&c})
	return &c, nil
}

func (r *Repository) FindContactDuplicate(ctx context.Context, profileID, email, linkedin string) (*Contact, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.FindContactByEmailOrLinkedIn(ctx, postgres.FindContactByEmailOrLinkedInParams{
		ProfileID: pid, Email: email, LinkedinUrl: linkedin,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	c := contactFromRow(postgres.GetContactRow(row))
	r.attachContactLeadFields(ctx, []*Contact{&c})
	return &c, nil
}

func (r *Repository) ListContacts(ctx context.Context, profileID, companyID, applicationID string) ([]Contact, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	company, err := optUUIDParam(companyID)
	if err != nil {
		return nil, err
	}
	application, err := optUUIDParam(applicationID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListContacts(ctx, postgres.ListContactsParams{
		ProfileID: pid, CompanyID: company, ApplicationID: application,
	})
	if err != nil {
		return nil, err
	}
	out := make([]Contact, len(rows))
	refs := make([]*Contact, len(rows))
	for i, row := range rows {
		out[i] = contactFromRow(postgres.GetContactRow(row))
		refs[i] = &out[i]
	}
	r.attachContactLeadFields(ctx, refs)
	return out, nil
}

// SearchContacts filters contacts by optional UUID scopes plus company name and
// free-text query q, capped at limit (default 50).
func (r *Repository) SearchContacts(ctx context.Context, profileID, companyID, applicationID, company, q string, limit int) ([]Contact, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	companyUID, err := optUUIDParam(companyID)
	if err != nil {
		return nil, err
	}
	appUID, err := optUUIDParam(applicationID)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	companyPat := ""
	if trimmed := strings.TrimSpace(company); trimmed != "" {
		companyPat = "%" + likeEscaper.Replace(trimmed) + "%"
	}
	qPat := ""
	if trimmed := strings.TrimSpace(q); trimmed != "" {
		qPat = "%" + likeEscaper.Replace(trimmed) + "%"
	}
	rows, err := r.db.Pool().Query(ctx, `
select
  c.id::text,
  coalesce(c.company_id::text, '')::text,
  c.company_name, c.full_name, c.role, c.email, c.linkedin_url, c.relationship, c.source, c.notes,
  c.created_at, c.updated_at
from jobs.jobtrace_contacts c
where c.profile_id = $1::uuid
  and ($2::uuid is null or c.company_id = $2::uuid)
  and (
    $3::uuid is null
    or exists (
      select 1 from jobs.jobtrace_application_contacts ac
      where ac.application_id = $3::uuid and ac.contact_id = c.id
    )
  )
  and ($4::text = '' or c.company_name ilike $4)
  and (
    $5::text = ''
    or c.full_name ilike $5
    or c.company_name ilike $5
    or c.role ilike $5
    or c.email ilike $5
    or c.notes ilike $5
  )
order by c.created_at desc
limit $6`, pid, companyUID, appUID, companyPat, qPat, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]Contact, 0, min(limit, 50))
	for rows.Next() {
		var (
			c         Contact
			createdAt pgtype.Timestamptz
			updatedAt pgtype.Timestamptz
		)
		if err := rows.Scan(
			&c.ID, &c.CompanyID, &c.CompanyName, &c.FullName, &c.Role, &c.Email,
			&c.LinkedInURL, &c.Relationship, &c.Source, &c.Notes, &createdAt, &updatedAt,
		); err != nil {
			return nil, err
		}
		c.CreatedAt = database.PgTimestamptzTime(createdAt)
		c.UpdatedAt = database.PgTimestamptzTime(updatedAt)
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	refs := make([]*Contact, len(out))
	for i := range out {
		refs[i] = &out[i]
	}
	r.attachContactLeadFields(ctx, refs)
	return out, nil
}

func (r *Repository) UpdateContact(ctx context.Context, in ContactInput) (*Contact, error) {
	cid, err := database.ParseUUID(in.ID)
	if err != nil {
		return nil, nil //nolint:nilerr // malformed UUID treated as not found
	}
	pid, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return nil, err
	}
	companyID, err := optUUIDParam(in.CompanyID)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer database.RollbackTx(ctx, tx)
	row, err := r.db.Q.WithTx(tx).UpdateContact(ctx, postgres.UpdateContactParams{
		CompanyID:    companyID,
		CompanyName:  in.CompanyName,
		FullName:     in.FullName,
		Role:         in.Role,
		Email:        in.Email,
		LinkedinUrl:  in.LinkedInURL,
		Relationship: in.Relationship,
		Notes:        in.Notes,
		ID:           cid,
		ProfileID:    pid,
	})
	if database.IsNoRows(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	c := contactFromRow(postgres.GetContactRow(row))
	if in.LeadStatus != "" || in.SetNextFollowUpAt || in.SetTags {
		if err := saveContactLeadFieldsTx(ctx, tx, c.ID, in.ProfileID, in.LeadStatus, in.SetNextFollowUpAt, in.NextFollowUpAt, in.SetTags, in.Tags); err != nil {
			return nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	r.attachContactLeadFields(ctx, []*Contact{&c})
	return &c, nil
}

func (r *Repository) DeleteContact(ctx context.Context, id, profileID string) (bool, error) {
	cid, err := database.ParseUUID(id)
	if err != nil {
		return false, nil //nolint:nilerr // malformed UUID treated as not found
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteContact(ctx, postgres.DeleteContactParams{ID: cid, ProfileID: pid})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) AttachContact(ctx context.Context, profileID, applicationID, contactID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	aid, ok := database.ResourceUUID(applicationID)
	if !ok {
		return false, nil
	}
	cid, ok := database.ResourceUUID(contactID)
	if !ok {
		return false, nil
	}
	return r.db.Q.AttachContactToApplication(ctx, postgres.AttachContactToApplicationParams{
		ApplicationID: aid, ContactID: cid, ProfileID: pid,
	})
}

func (r *Repository) DetachContact(ctx context.Context, profileID, applicationID, contactID string) (bool, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return false, err
	}
	aid, ok := database.ResourceUUID(applicationID)
	if !ok {
		return false, nil
	}
	cid, ok := database.ResourceUUID(contactID)
	if !ok {
		return false, nil
	}
	n, err := r.db.Q.DetachContactFromApplication(ctx, postgres.DetachContactFromApplicationParams{
		ApplicationID: aid, ContactID: cid, ProfileID: pid,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (r *Repository) CreateContactTouch(ctx context.Context, in ContactTouchInput) (*ContactTouch, error) {
	return createContactTouch(ctx, r.db.Q, in)
}

func createContactTouch(ctx context.Context, queries *postgres.Queries, in ContactTouchInput) (*ContactTouch, error) {
	pid, err := database.ParseUUID(in.ProfileID)
	if err != nil {
		return nil, err
	}
	cid, ok := database.ResourceUUID(in.ContactID)
	if !ok {
		return nil, nil
	}
	application, err := optUUIDParam(in.ApplicationID)
	if err != nil {
		return nil, err
	}
	row, err := queries.CreateContactTouch(ctx, postgres.CreateContactTouchParams{
		ProfileID:     pid,
		ContactID:     cid,
		ApplicationID: application,
		Channel:       in.Channel,
		Direction:     in.Direction,
		Summary:       in.Summary,
		FollowUpAt:    optTimestamptz(in.FollowUpAt),
	})
	if database.IsNoRows(err) {
		return nil, nil // contact not owned
	}
	if err != nil {
		return nil, err
	}
	touch := ContactTouch{
		ID:            row.ID,
		ContactID:     row.ContactID,
		ApplicationID: row.ApplicationID,
		Channel:       row.Channel,
		Direction:     row.Direction,
		Summary:       row.Summary,
		OccurredAt:    database.PgTimestamptzTime(row.OccurredAt),
	}
	if row.FollowUpAt.Valid {
		t := row.FollowUpAt.Time
		touch.FollowUpAt = &t
	}
	return &touch, nil
}

func (r *Repository) ListContactTouches(ctx context.Context, profileID, contactID string) ([]ContactTouch, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	cid, ok := database.ResourceUUID(contactID)
	if !ok {
		return []ContactTouch{}, nil
	}
	rows, err := r.db.Q.ListContactTouches(ctx, postgres.ListContactTouchesParams{ProfileID: pid, ContactID: cid})
	if err != nil {
		return nil, err
	}
	out := make([]ContactTouch, len(rows))
	for i, row := range rows {
		t := ContactTouch{
			ID:            row.ID,
			ContactID:     row.ContactID,
			ApplicationID: row.ApplicationID,
			Channel:       row.Channel,
			Direction:     row.Direction,
			Summary:       row.Summary,
			OccurredAt:    database.PgTimestamptzTime(row.OccurredAt),
		}
		if row.FollowUpAt.Valid {
			ts := row.FollowUpAt.Time
			t.FollowUpAt = &ts
		}
		out[i] = t
	}
	return out, nil
}

func (r *Repository) ListDueFollowUps(ctx context.Context, profileID string, now time.Time) ([]FollowUp, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListDueFollowUps(ctx, postgres.ListDueFollowUpsParams{
		ProfileID: pid, Now: pgtype.Timestamptz{Time: now, Valid: true},
	})
	if err != nil {
		return nil, err
	}
	out := make([]FollowUp, len(rows))
	for i, row := range rows {
		out[i] = FollowUp{
			ID:            row.ID,
			ContactID:     row.ContactID,
			ApplicationID: row.ApplicationID,
			Channel:       row.Channel,
			Summary:       row.Summary,
			FollowUpAt:    database.PgTimestamptzTime(row.FollowUpAt),
			ContactName:   row.FullName,
			CompanyName:   row.CompanyName,
		}
	}
	return out, nil
}

// ListApplicationFollowUps returns every follow-up scheduled against one
// application — upcoming as well as due — soonest first, for its card and
// timeline. (ListDueFollowUps stays due-only for badges.) Plain SQL: the sqlc
// schema parse is blocked by migration 327's temp tables.
func (r *Repository) ListApplicationFollowUps(ctx context.Context, profileID, applicationID string) ([]FollowUp, error) {
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	aid, err := database.ParseUUID(applicationID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Pool().Query(ctx, `
select t.id, t.contact_id::text, coalesce(t.application_id::text, ''), t.channel, t.summary,
       t.follow_up_at, c.full_name, c.company_name
from jobs.jobtrace_contact_touches t
join jobs.jobtrace_contacts c on c.id = t.contact_id
where t.profile_id = $1 and t.application_id = $2 and t.follow_up_at is not null
order by t.follow_up_at asc
limit 50`, pid, aid)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []FollowUp{}
	for rows.Next() {
		var f FollowUp
		var at pgtype.Timestamptz
		if err := rows.Scan(&f.ID, &f.ContactID, &f.ApplicationID, &f.Channel, &f.Summary, &at, &f.ContactName, &f.CompanyName); err != nil {
			return nil, err
		}
		f.FollowUpAt = database.PgTimestamptzTime(at)
		out = append(out, f)
	}
	return out, rows.Err()
}
