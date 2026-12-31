package resume

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/jackc/pgx/v5"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/resumefocus"
)

func (r *Repository) GetResumeShare(ctx context.Context, resumeID, ownerID string) (ResumeShare, bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return ResumeShare{}, false, nil
	}
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return ResumeShare{}, false, err
	}
	var out ResumeShare
	var slug *string
	err = r.db.Pool().QueryRow(ctx, `
select share_enabled, share_slug, share_views from jobs.resumes
 where id = $1 and owner_profile_id = $2 and deleted_at is null`, rid, oid).Scan(&out.Enabled, &slug, &out.Views)
	if errors.Is(err, pgx.ErrNoRows) {
		return ResumeShare{}, false, nil
	}
	if err != nil {
		return ResumeShare{}, false, err
	}
	if slug != nil {
		out.Slug, out.Path = *slug, sharePath(*slug)
	}
	return out, true, nil
}

// SetResumeShare turns the link on or off; the first switch-on mints the slug,
// which then stays the same so a link once sent keeps working. Rotate swaps
// in newSlug (and resets the view count) so a leaked link stops working.
func (r *Repository) SetResumeShare(ctx context.Context, resumeID, ownerID string, enabled bool, newSlug string, rotate bool) (ResumeShare, bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return ResumeShare{}, false, nil
	}
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return ResumeShare{}, false, err
	}
	var out ResumeShare
	var slug *string
	err = r.db.Pool().QueryRow(ctx, `
update jobs.resumes
   set share_enabled = $3,
       share_slug = case when $5 then $4 when $3 then coalesce(share_slug, $4) else share_slug end,
       share_views = case when $5 then 0 else share_views end
 where id = $1 and owner_profile_id = $2 and deleted_at is null
returning share_enabled, share_slug, share_views`, rid, oid, enabled, newSlug, rotate).Scan(&out.Enabled, &slug, &out.Views)
	if errors.Is(err, pgx.ErrNoRows) {
		return ResumeShare{}, false, nil
	}
	if err != nil {
		return ResumeShare{}, false, err
	}
	if slug != nil {
		out.Slug, out.Path = *slug, sharePath(*slug)
	}
	return out, true, nil
}

// SetResumeShareWithCredentialsPref updates share link state and the verified
// credentials opt-in flag in a single atomic statement.
func (r *Repository) SetResumeShareWithCredentialsPref(ctx context.Context, resumeID, ownerID string, enabled bool, newSlug string, rotate, includeCredentials bool) (ResumeShare, bool, error) {
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return ResumeShare{}, false, nil
	}
	oid, err := database.ParseUUID(ownerID)
	if err != nil {
		return ResumeShare{}, false, err
	}
	var out ResumeShare
	var slug *string
	err = r.db.Pool().QueryRow(ctx, `
update jobs.resumes
   set share_enabled = $3,
       share_slug = case when $5 then $4 when $3 then coalesce(share_slug, $4) else share_slug end,
       share_views = case when $5 then 0 else share_views end,
       include_verified_credentials = $6
 where id = $1 and owner_profile_id = $2 and deleted_at is null
returning share_enabled, share_slug, share_views, coalesce(include_verified_credentials, false)`,
		rid, oid, enabled, newSlug, rotate, includeCredentials,
	).Scan(&out.Enabled, &slug, &out.Views, &out.IncludeVerifiedCredentials)
	if errors.Is(err, pgx.ErrNoRows) {
		return ResumeShare{}, false, nil
	}
	if err != nil {
		return ResumeShare{}, false, err
	}
	if slug != nil {
		out.Slug, out.Path = *slug, sharePath(*slug)
	}
	return out, true, nil
}

func (r *Repository) GetSharedResume(ctx context.Context, slug string) (*SharedResume, error) {
	var out SharedResume
	var mapping []byte
	err := r.db.Pool().QueryRow(ctx, `
select owner_profile_id::text, title, mapping, updated_at from jobs.resumes
 where share_slug = $1 and share_enabled and deleted_at is null`, slug).Scan(&out.OwnerID, &out.Title, &mapping, &out.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out.Mapping = publicShareMapping(mapping)
	return &out, nil
}

// publicShareMapping is what a share link shows: the résumé as its typed
// mapping (keys a client stored beside it stay private) with the sections the
// owner hid left out, as every rendered copy leaves them out.
func publicShareMapping(raw []byte) json.RawMessage {
	var m Mapping
	if err := json.Unmarshal(raw, &m); err != nil {
		return json.RawMessage(`{}`)
	}
	encoded, err := json.Marshal(m)
	if err != nil {
		return json.RawMessage(`{}`)
	}
	return resumefocus.PublicMapping(encoded)
}

func (r *Repository) CountResumeShareView(ctx context.Context, slug string) error {
	_, err := r.db.Pool().Exec(ctx, `
update jobs.resumes set share_views = share_views + 1
 where share_slug = $1 and share_enabled and deleted_at is null`, slug)
	return err
}
