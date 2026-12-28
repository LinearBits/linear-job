package privateworkspace

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Sentinel errors returned by non-HTTP private workspace helpers (e.g. MCP).
var (
	ErrUnavailable = errors.New("private tracker unavailable")
	ErrNotFound    = errors.New("not found")
	ErrConflict    = errors.New("private tracker changed")
	ErrInvalid     = errors.New("invalid private tracker")
)

// TrackerSnapshot is the decrypted private follow-up tracker snapshot.
type TrackerSnapshot struct {
	File     File          `json:"file"`
	Revision int64         `json:"revision"`
	State    *trackerState `json:"state"`
}

// TrackerReminders reports due and overdue follow-up counts for one calendar day.
type TrackerReminders struct {
	Initialized bool  `json:"initialized"`
	Revision    int64 `json:"revision"`
	Due         int   `json:"due"`
	Overdue     int   `json:"overdue"`
}

// IsAdminProfile checks whether p is the configured private workspace administrator
// (non-anonymous, non-suspended, admin/owner role, verified matching email).
// Unlike HTTP administrator(), MCP requests use bearer auth without cookies or
// impersonation; callers must still ensure no impersonation occurred.
func (ws *Workspace) IsAdminProfile(p *jobcontract.Profile) bool {
	if ws == nil || ws.auth == nil || ws.store == nil || ws.aead == nil || ws.drafts == nil || ws.followUps == nil || ws.tracker == nil {
		return false
	}
	if p == nil || strings.TrimSpace(p.ID) == "" ||
		p.IsAnonymous || p.IsSuspended() || !p.IsAdminTier() ||
		(p.AdminRole != "" && p.AdminRole != jobcontract.RoleOwner && p.AdminRole != jobcontract.RoleAdmin) ||
		p.EmailVerifiedAt == nil || p.EmailVerifiedAt.IsZero() ||
		!strings.EqualFold(strings.TrimSpace(p.Email), ws.email) {
		return false
	}
	return true
}

func (ws *Workspace) loadVerifiedTracker(ctx context.Context, admin string) (File, int64, *trackerState, error) {
	file, ok := ws.currentTracker(ctx)
	if !ok {
		return File{}, 0, nil, ErrUnavailable
	}
	if file.ID == "" {
		return File{}, 0, nil, ErrNotFound
	}
	revision, sealed, err := ws.tracker.Load(ctx, admin)
	if err != nil {
		return File{}, 0, nil, ErrUnavailable
	}
	var state *trackerState
	if revision != 0 {
		data, err := ws.followUps.Open(nil, nil, sealed, file.trackerAAD(admin, revision))
		if err != nil || json.Unmarshal(data, &state) != nil || state == nil || !state.valid() {
			return File{}, 0, nil, ErrUnavailable
		}
	}
	return file, revision, state, nil
}

// IsAdmin checks whether p is the configured private workspace administrator
// and the current session is not impersonated.
func (ws *Workspace) IsAdmin(ctx context.Context, p *jobcontract.Profile) bool {
	if ws == nil || ws.auth == nil || ws.auth.IsImpersonating(ctx) {
		return false
	}
	return ws.IsAdminProfile(p)
}

// LoadTrackerForAdmin decrypts and returns the current private tracker snapshot
// for the verified administrator profile.
func (ws *Workspace) LoadTrackerForAdmin(ctx context.Context, p *jobcontract.Profile) (*TrackerSnapshot, error) {
	if !ws.IsAdmin(ctx, p) {
		return nil, ErrNotFound
	}
	file, rev, state, err := ws.loadVerifiedTracker(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	return &TrackerSnapshot{File: file, Revision: rev, State: state}, nil
}

// RemindersForAdmin computes due and overdue counts for calendar day today (YYYY-MM-DD).
func (ws *Workspace) RemindersForAdmin(ctx context.Context, p *jobcontract.Profile, today string) (*TrackerReminders, error) {
	if !ws.IsAdmin(ctx, p) {
		return nil, ErrNotFound
	}
	if !trackerDate(today) {
		return nil, ErrInvalid
	}
	_, rev, state, err := ws.loadVerifiedTracker(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	due, overdue := state.counts(today)
	return &TrackerReminders{
		Initialized: state != nil,
		Revision:    rev,
		Due:         due,
		Overdue:     overdue,
	}, nil
}

// SaveTrackerForAdmin validates, seals with optimistic revision check, and
// stores an updated private tracker snapshot for the verified administrator.
func (ws *Workspace) SaveTrackerForAdmin(ctx context.Context, p *jobcontract.Profile, raw json.RawMessage) (int64, error) {
	if !ws.IsAdmin(ctx, p) {
		return 0, ErrNotFound
	}
	if len(raw) == 0 || len(raw) > MaxTrackerLimit || !utf8.Valid(raw) {
		return 0, ErrInvalid
	}
	var update trackerUpdate
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&update); err != nil || dec.Decode(new(any)) != io.EOF ||
		!workspaceID.MatchString(update.FileID) || !workspaceDigest.MatchString(update.SHA256) ||
		update.Revision == nil || *update.Revision < 0 || *update.Revision >= maxTrackerRevision || !update.State.valid() {
		return 0, ErrInvalid
	}
	file, revision, _, err := ws.loadVerifiedTracker(ctx, p.ID)
	if err != nil {
		return 0, err
	}
	if *update.Revision != revision || update.FileID != file.ID || update.SHA256 != file.SHA256 {
		return 0, ErrConflict
	}
	data, err := json.Marshal(update.State)
	if err != nil || len(data) > MaxTrackerLimit {
		return 0, ErrInvalid
	}
	next := ws.followUps.Seal(nil, nil, data, file.trackerAAD(p.ID, revision+1)) //nolint:gosec // G407: NewGCMWithRandomNonce generates a random nonce when nil.
	written, err := ws.tracker.Replace(ctx, p.ID, revision, next)
	if err != nil {
		return 0, ErrUnavailable
	}
	if !written {
		return 0, ErrConflict
	}
	return revision + 1, nil
}
