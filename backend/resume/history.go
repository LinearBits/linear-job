package resume

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"reflect"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-job/internal/jobdb/postgres"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

const (
	maxAutoSnapshotsPerResume = 45
	// maxManualSnapshotsPerResume caps pinned checkpoints, which are never
	// pruned; with the autos it fits the list query's limit of 100.
	maxManualSnapshotsPerResume = 50
	maxSnapshotLabelRunes       = 80
	maxSnapshotNoteRunes        = 500
)

// ResumeSnapshot is a saved point-in-time checkpoint of a résumé.
type ResumeSnapshot struct {
	ID             string          `json:"id"`
	ResumeID       string          `json:"resumeId"`
	OwnerProfileID string          `json:"ownerProfileId"`
	Title          string          `json:"title"`
	Label          string          `json:"label"`
	Kind           string          `json:"kind"`
	Note           string          `json:"note"`
	Mapping        json.RawMessage `json:"mapping"`
	CreatedAt      time.Time       `json:"createdAt"`
}

type resumeSnapshotStore interface {
	ListResumeSnapshots(ctx context.Context, resumeID, ownerID string) ([]ResumeSnapshot, error)
	CreateResumeSnapshot(ctx context.Context, resumeID, ownerID, title, label, kind, note string, mapping json.RawMessage) (*ResumeSnapshot, error)
	// UpdateResumeSnapshotMeta renames a snapshot; a nil kind or note keeps
	// what the snapshot has.
	UpdateResumeSnapshotMeta(ctx context.Context, id, resumeID, ownerID, label string, kind, note *string) (*ResumeSnapshot, bool, error)
	DeleteResumeSnapshot(ctx context.Context, id, resumeID, ownerID string) (bool, error)
}

var _ resumeSnapshotStore = (*Repository)(nil)

// errSnapshotLimit refuses one pinned checkpoint more than a résumé may keep.
var errSnapshotLimit = errors.New("pinned snapshot limit reached")

// pinSnapshot runs write, which adds or re-pins one pinned snapshot, when the
// résumé has room for it; except names a snapshot already counted (one being
// re-pinned). A résumé's pins are counted and written under one lock, so
// concurrent pins cannot both take the last place.
func (r *Repository) pinSnapshot(ctx context.Context, rid, uid pgtype.UUID, except string, write func(*postgres.Queries) error) error {
	tx, err := r.db.Pool().Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `select pg_advisory_xact_lock(hashtextextended('linear_job.resume_pins:' || $1::text, 0))`, rid); err != nil {
		return err
	}
	var n int
	if err := tx.QueryRow(ctx, `
select count(*)::int from linear_job.resume_snapshots
 where resume_id = $1 and owner_profile_id = $2 and kind = 'manual' and id::text <> $3`, rid, uid, except).Scan(&n); err != nil {
		return err
	}
	if n >= maxManualSnapshotsPerResume {
		return errSnapshotLimit
	}
	if err := write(r.db.Q.WithTx(tx)); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func validSnapshotKind(kind string) string {
	switch strings.ToLower(strings.TrimSpace(kind)) {
	case "manual", "save", "restore", "ai", "import":
		return strings.ToLower(strings.TrimSpace(kind))
	default:
		return "save"
	}
}

func snapshotFromRow(
	id, resumeID, ownerID, title, label, kind, note string,
	mapping []byte,
	createdAt pgtype.Timestamptz,
) ResumeSnapshot {
	return ResumeSnapshot{
		ID:             id,
		ResumeID:       resumeID,
		OwnerProfileID: ownerID,
		Title:          title,
		Label:          label,
		Kind:           kind,
		Note:           note,
		Mapping:        json.RawMessage(mapping),
		CreatedAt:      database.PgTimestamptzTime(createdAt),
	}
}

func (r *Repository) ListResumeSnapshots(ctx context.Context, resumeID, ownerID string) ([]ResumeSnapshot, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return nil, err
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	rows, err := r.db.Q.ListResumeSnapshots(ctx, postgres.ListResumeSnapshotsParams{
		ResumeID:       rid,
		OwnerProfileID: uid,
	})
	if err != nil {
		return nil, err
	}
	out := make([]ResumeSnapshot, len(rows))
	for i, row := range rows {
		out[i] = snapshotFromRow(
			row.ID,
			row.ResumeID,
			row.OwnerProfileID,
			row.Title,
			row.Label,
			row.Kind,
			row.Note,
			row.Mapping,
			row.CreatedAt,
		)
	}
	return out, nil
}

func (r *Repository) CreateResumeSnapshot(
	ctx context.Context,
	resumeID, ownerID, title, label, kind, note string,
	mapping json.RawMessage,
) (*ResumeSnapshot, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return nil, err
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	cleanKind := validSnapshotKind(kind)
	params := postgres.CreateResumeSnapshotParams{
		ResumeID:       rid,
		OwnerProfileID: uid,
		Title:          sanitizeResumeTitle(title),
		Label:          clampRunes(strings.TrimSpace(pgtext.Text(label)), maxSnapshotLabelRunes),
		Kind:           cleanKind,
		Note:           clampRunes(strings.TrimSpace(pgtext.Text(note)), maxSnapshotNoteRunes),
		Mapping:        mapping,
	}
	var row postgres.CreateResumeSnapshotRow
	if cleanKind == "manual" {
		err = r.pinSnapshot(ctx, rid, uid, "", func(q *postgres.Queries) (err error) {
			row, err = q.CreateResumeSnapshot(ctx, params)
			return err
		})
	} else {
		row, err = r.db.Q.CreateResumeSnapshot(ctx, params)
	}
	if err != nil {
		return nil, err
	}
	if cleanKind != "manual" {
		_ = r.db.Q.PruneAutoResumeSnapshots(ctx, postgres.PruneAutoResumeSnapshotsParams{
			ResumeID:       rid,
			OwnerProfileID: uid,
			KeepCount:      maxAutoSnapshotsPerResume,
		})
	}
	snap := snapshotFromRow(
		row.ID,
		row.ResumeID,
		row.OwnerProfileID,
		row.Title,
		row.Label,
		row.Kind,
		row.Note,
		row.Mapping,
		row.CreatedAt,
	)
	return &snap, nil
}

func (r *Repository) UpdateResumeSnapshotMeta(
	ctx context.Context,
	id, resumeID, ownerID, label string, kind, note *string,
) (*ResumeSnapshot, bool, error) {
	// A malformed id names no snapshot: not found, not a server error.
	sid, ok := database.ResourceUUID(id)
	if !ok {
		return nil, false, nil
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return nil, false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, false, err
	}
	params := postgres.UpdateResumeSnapshotMetaParams{
		ID:             sid,
		ResumeID:       rid,
		OwnerProfileID: uid,
		Label:          clampRunes(strings.TrimSpace(pgtext.Text(label)), maxSnapshotLabelRunes),
	}
	if kind != nil {
		params.Kind = pgtype.Text{String: validSnapshotKind(*kind), Valid: true}
	}
	if note != nil {
		params.Note = pgtype.Text{String: clampRunes(strings.TrimSpace(pgtext.Text(*note)), maxSnapshotNoteRunes), Valid: true}
	}
	var row postgres.UpdateResumeSnapshotMetaRow
	// Pinning counts against the per-résumé limit; a rename that keeps the
	// kind leaves the count as it is.
	if params.Kind.Valid && params.Kind.String == "manual" {
		err = r.pinSnapshot(ctx, rid, uid, id, func(q *postgres.Queries) (err error) {
			row, err = q.UpdateResumeSnapshotMeta(ctx, params)
			return err
		})
	} else {
		row, err = r.db.Q.UpdateResumeSnapshotMeta(ctx, params)
	}
	if database.IsNoRows(err) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	snap := snapshotFromRow(
		row.ID,
		row.ResumeID,
		row.OwnerProfileID,
		row.Title,
		row.Label,
		row.Kind,
		row.Note,
		row.Mapping,
		row.CreatedAt,
	)
	return &snap, true, nil
}

func (r *Repository) DeleteResumeSnapshot(ctx context.Context, id, resumeID, ownerID string) (bool, error) {
	sid, ok := database.ResourceUUID(id)
	if !ok {
		return false, nil
	}
	rid, ok := database.ResourceUUID(resumeID)
	if !ok {
		return false, nil
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return false, err
	}
	n, err := r.db.Q.DeleteResumeSnapshot(ctx, postgres.DeleteResumeSnapshotParams{
		ID:             sid,
		ResumeID:       rid,
		OwnerProfileID: uid,
	})
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

func (h *Handler) handleListSnapshots(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	res, err := h.repo.GetResumeForOwner(ctx, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if res == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	store, ok := h.repo.(resumeSnapshotStore)
	if !ok {
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"snapshots": []ResumeSnapshot{}})
		return
	}
	snapshots, err := store.ListResumeSnapshots(ctx, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"snapshots": snapshots})
}

func (h *Handler) handleCreateSnapshot(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	res, err := h.repo.GetResumeForOwner(ctx, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return
	}
	if res == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}

	var body struct {
		Title   string          `json:"title"`
		Label   string          `json:"label"`
		Kind    string          `json:"kind"`
		Note    string          `json:"note"`
		Mapping json.RawMessage `json:"mapping"`
	}
	// A snapshot holds what a résumé save may hold, so it takes the same size.
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxGoExtractorFileBytes)).Decode(&body); err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			httputil.WriteErr(w, http.StatusRequestEntityTooLarge, "this version is too large to save")
			return
		}
		httputil.WriteErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if len(body.Mapping) == 0 {
		body.Mapping = res.Mapping
	}
	mapping, ok := storableResumeMapping(body.Mapping)
	if !ok {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid mapping payload")
		return
	}
	body.Mapping = sanitizeMappingSourceStyle(mapping)
	title := strings.TrimSpace(body.Title)
	if title == "" {
		title = res.Title
	}
	label := strings.TrimSpace(body.Label)
	if label == "" {
		label = "Saved"
	}

	store, ok := h.repo.(resumeSnapshotStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotImplemented, "snapshot store unavailable")
		return
	}
	// A plain save of exactly what the newest snapshot already holds adds
	// nothing but noise, and since autos are pruned it would push real history
	// (a version from before an AI edit or import) out of the list. Every open
	// of the studio, every tab and every device asks for one, so the newest
	// snapshot answers instead of a duplicate. Only saves collapse: an AI,
	// import or restore checkpoint is labelled history of its own (the "AI &
	// imports" filter lists it) even when its content matches the last save.
	if validSnapshotKind(body.Kind) == "save" {
		if latest := latestMatchingSnapshot(ctx, store, resumeID, p.ID, sanitizeResumeTitle(title), body.Mapping); latest != nil {
			httputil.WriteJSON(w, http.StatusOK, latest)
			return
		}
	}
	snap, err := store.CreateResumeSnapshot(ctx, resumeID, p.ID, title, label, body.Kind, body.Note, body.Mapping)
	if errors.Is(err, errSnapshotLimit) {
		httputil.WriteErr(w, http.StatusConflict, fmt.Sprintf("you can pin up to %d versions of a résumé; unpin or delete one first", maxManualSnapshotsPerResume))
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "snapshot failed")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, snap)
}

// latestSnapshotStore reads only the newest snapshot, so the duplicate check
// on every autosave never loads the whole history.
type latestSnapshotStore interface {
	LatestResumeSnapshot(ctx context.Context, resumeID, ownerID string) (*ResumeSnapshot, error)
}

var _ latestSnapshotStore = (*Repository)(nil)

// LatestResumeSnapshot is the newest snapshot of a résumé, nil when it has none.
func (r *Repository) LatestResumeSnapshot(ctx context.Context, resumeID, ownerID string) (*ResumeSnapshot, error) {
	rid, err := database.ParseUUID(resumeID)
	if err != nil {
		return nil, err
	}
	uid, err := database.ParseUUID(ownerID)
	if err != nil {
		return nil, err
	}
	row, err := r.db.Q.GetLatestResumeSnapshot(ctx, postgres.GetLatestResumeSnapshotParams{
		ResumeID:       rid,
		OwnerProfileID: uid,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	snap := snapshotFromRow(
		row.ID, row.ResumeID, row.OwnerProfileID, row.Title, row.Label, row.Kind, row.Note, row.Mapping, row.CreatedAt,
	)
	return &snap, nil
}

// latestMatchingSnapshot is the newest snapshot when it already holds title
// and mapping; nil when it differs, there is none, or it cannot be read (a
// failed read must not block a save). A store without the one-row read is not
// asked for its whole history: the snapshot is simply taken.
func latestMatchingSnapshot(
	ctx context.Context, store resumeSnapshotStore, resumeID, ownerID, title string, mapping json.RawMessage,
) *ResumeSnapshot {
	reader, ok := store.(latestSnapshotStore)
	if !ok {
		return nil
	}
	latest, err := reader.LatestResumeSnapshot(ctx, resumeID, ownerID)
	if err != nil || latest == nil {
		return nil
	}
	if latest.Title != title || !sameJSONValue(latest.Mapping, mapping) {
		return nil
	}
	return latest
}

// sameJSONValue compares two JSON documents by value: jsonb hands back its own
// key order and spacing, so the bytes of an identical mapping differ.
func sameJSONValue(a, b json.RawMessage) bool {
	var av, bv any
	if json.Unmarshal(a, &av) != nil || json.Unmarshal(b, &bv) != nil {
		return false
	}
	return reflect.DeepEqual(av, bv)
}

func (h *Handler) handleUpdateSnapshot(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	snapshotID := r.PathValue("snapshotID")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	var body struct {
		Label string  `json:"label"`
		Kind  *string `json:"kind"`
		Note  *string `json:"note"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 32*1024)).Decode(&body); err != nil {
		httputil.WriteErr(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if strings.TrimSpace(body.Label) == "" {
		httputil.WriteErr(w, http.StatusBadRequest, "label required")
		return
	}
	if !h.liveOwnedResume(w, r, resumeID, p.ID) {
		return
	}
	store, ok := h.repo.(resumeSnapshotStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotImplemented, "snapshot store unavailable")
		return
	}
	// A rename that leaves kind or note out keeps what the snapshot has.
	snap, found, err := store.UpdateResumeSnapshotMeta(ctx, snapshotID, resumeID, p.ID, body.Label, body.Kind, body.Note)
	if errors.Is(err, errSnapshotLimit) {
		httputil.WriteErr(w, http.StatusConflict, fmt.Sprintf("you can pin up to %d versions of a résumé; unpin or delete one first", maxManualSnapshotsPerResume))
		return
	}
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "update failed")
		return
	}
	if !found {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, snap)
}

func (h *Handler) handleDeleteSnapshot(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	resumeID := r.PathValue("id")
	snapshotID := r.PathValue("snapshotID")
	p, code, msg := h.auth.ProfileFromRequest(ctx, r)
	if code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if code, msg := h.requireResumesAccess(ctx, p); code != 0 {
		httputil.WriteErr(w, code, msg)
		return
	}
	if !h.liveOwnedResume(w, r, resumeID, p.ID) {
		return
	}
	store, ok := h.repo.(resumeSnapshotStore)
	if !ok {
		httputil.WriteErr(w, http.StatusNotImplemented, "snapshot store unavailable")
		return
	}
	deleted, err := store.DeleteResumeSnapshot(ctx, snapshotID, resumeID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "delete failed")
		return
	}
	if !deleted {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// liveOwnedResume answers 404 unless resumeID is the caller's and not in the
// trash: a trashed résumé's history is kept as it was until it is restored.
func (h *Handler) liveOwnedResume(w http.ResponseWriter, r *http.Request, resumeID, ownerID string) bool {
	res, err := h.repo.GetResumeForOwner(r.Context(), resumeID, ownerID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "query failed")
		return false
	}
	if res == nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return false
	}
	return true
}
