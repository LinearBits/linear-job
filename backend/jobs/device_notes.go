package jobs

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/LinearBits/linear-bits/shared/httputil"

	"github.com/LinearBits/linear-job/access"
)

// Notes the web once kept only in the browser that wrote them, now kept with
// the account so every device shows them: the private note on a role's detail
// (one per catalog job) and the interview prep pad (one per account). Guests
// keep both on the device; the sign-up migration uploads them.

const (
	// maxRoleNoteChars bounds one role note, counted in characters.
	maxRoleNoteChars = 4000
	// maxRoleNotes bounds one account's role notes.
	maxRoleNotes = 2000
	// maxInterviewPadChars bounds each of the pad's text fields.
	maxInterviewPadChars = 10000

	roleNotesFullMessage = "You have 2,000 role notes. Clear ones you no longer need, then save this one again."
)

var errRoleNotesFull = errors.New("role notes are full")

// RoleNote is the member's private note on one catalog job.
type RoleNote struct {
	JobID     string    `json:"jobId"`
	Text      string    `json:"text"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// InterviewPad is the interview prep pad: pitch cues and questions to ask
// (the cheatsheet), and the post-interview debrief.
type InterviewPad struct {
	Mode             string    `json:"mode"`
	PitchNotes       string    `json:"pitchNotes"`
	QuestionsToAsk   string    `json:"questionsToAsk"`
	Confidence       int       `json:"confidence"`
	DebriefTakeaways string    `json:"debriefTakeaways"`
	UpdatedAt        time.Time `json:"updatedAt"`
}

type deviceNotesStore interface {
	GetRoleNote(ctx context.Context, profileID, jobID string) (*RoleNote, error)
	// PutRoleNote creates or replaces the note; a new note past maxNotes
	// returns errRoleNotesFull.
	PutRoleNote(ctx context.Context, profileID, jobID, text string, maxNotes int) (*RoleNote, error)
	DeleteRoleNote(ctx context.Context, profileID, jobID string) error
	GetInterviewPad(ctx context.Context, profileID string) (*InterviewPad, error)
	PutInterviewPad(ctx context.Context, profileID string, pad InterviewPad) (*InterviewPad, error)
}

func (h *Handler) registerDeviceNoteRoutes(mux access.Router) {
	mux.HandleFunc("GET /api/jobs/role-notes/{jobId}", h.handleGetRoleNote)
	mux.HandleFunc("PUT /api/jobs/role-notes/{jobId}", h.handlePutRoleNote)
	mux.HandleFunc("GET /api/jobs/interview-pad", h.handleGetInterviewPad)
	mux.HandleFunc("PUT /api/jobs/interview-pad", h.handlePutInterviewPad)
}

func (h *Handler) deviceNotesStore(w http.ResponseWriter, r *http.Request) (deviceNotesStore, bool) {
	store := h.storesView().deviceNotesStore
	ok := store != nil
	if !ok {
		httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "database not available")
	}
	return store, ok
}

// refuseNoteWriteWhileImpersonating keeps the member's private notes in their
// own hands; an operator may read them, never rewrite them.
func (h *Handler) refuseNoteWriteWhileImpersonating(w http.ResponseWriter, r *http.Request) bool {
	if h.impersonating(r.Context()) {
		httputil.WriteErrForRequest(w, r, http.StatusForbidden, "", "Notes cannot be changed while impersonating a member.")
		return true
	}
	return false
}

// noteText drops control characters other than line breaks and tabs (jsonb
// refuses NUL) and reports whether the text fits in limit characters.
func noteText(s string, limit int) (string, bool) {
	cleaned := strings.Map(func(r rune) rune {
		if r == '\n' || r == '\r' || r == '\t' || !unicode.IsControl(r) {
			return r
		}
		return -1
	}, strings.ToValidUTF8(s, ""))
	return cleaned, utf8.RuneCountInString(cleaned) <= limit
}

// roleNoteJobID is the path's job id in canonical form, or "" when it is not
// a catalog job id.
func roleNoteJobID(r *http.Request) string {
	id, err := uuid.Parse(strings.TrimSpace(r.PathValue("jobId")))
	if err != nil {
		return ""
	}
	return id.String()
}

func (h *Handler) handleGetRoleNote(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	jobID := roleNoteJobID(r)
	if jobID == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid job id")
		return
	}
	store, ok := h.deviceNotesStore(w, r)
	if !ok {
		return
	}
	note, err := store.GetRoleNote(r.Context(), p.ID, jobID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"note": note})
}

// handlePutRoleNote saves the note; blank text deletes it and answers
// {"note": null}.
func (h *Handler) handlePutRoleNote(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok || h.refuseNoteWriteWhileImpersonating(w, r) {
		return
	}
	jobID := roleNoteJobID(r)
	if jobID == "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid job id")
		return
	}
	store, ok := h.deviceNotesStore(w, r)
	if !ok {
		return
	}
	var body struct {
		Text string `json:"text"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	text, fits := noteText(body.Text, maxRoleNoteChars)
	if !fits {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "Keep the role note to 4,000 characters.")
		return
	}
	if strings.TrimSpace(text) == "" {
		if err := store.DeleteRoleNote(r.Context(), p.ID, jobID); err != nil {
			httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "delete failed")
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"note": nil})
		return
	}
	note, err := store.PutRoleNote(r.Context(), p.ID, jobID, text, maxRoleNotes)
	if errors.Is(err, errRoleNotesFull) {
		httputil.WriteErrForRequest(w, r, http.StatusConflict, "role_notes_full", roleNotesFullMessage)
		return
	}
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"note": note})
}

func (h *Handler) handleGetInterviewPad(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.deviceNotesStore(w, r)
	if !ok {
		return
	}
	pad, err := store.GetInterviewPad(r.Context(), p.ID)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "query failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"pad": pad})
}

func (h *Handler) handlePutInterviewPad(w http.ResponseWriter, r *http.Request) {
	p, ok := h.requireSignedIn(w, r)
	if !ok || h.refuseNoteWriteWhileImpersonating(w, r) {
		return
	}
	store, ok := h.deviceNotesStore(w, r)
	if !ok {
		return
	}
	var body InterviewPad
	if !decodeJSONBody(w, r, &body) {
		return
	}
	pad, problem := parseInterviewPad(body)
	if problem != "" {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", problem)
		return
	}
	saved, err := store.PutInterviewPad(r.Context(), p.ID, pad)
	if err != nil {
		httputil.LogAndWriteErrForRequest(w, r, err, http.StatusInternalServerError, "save failed")
		return
	}
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"pad": saved})
}

// parseInterviewPad checks the pad the web sends; the error is a sentence for
// the member.
func parseInterviewPad(in InterviewPad) (InterviewPad, string) {
	out := InterviewPad{Mode: in.Mode, Confidence: in.Confidence}
	if out.Mode != "cheatsheet" && out.Mode != "debrief" {
		return out, "Pick the cheatsheet or the debrief."
	}
	if out.Confidence < 1 || out.Confidence > 5 {
		return out, "Rate your confidence from 1 to 5."
	}
	fields := []struct {
		src *string
		dst *string
	}{
		{&in.PitchNotes, &out.PitchNotes},
		{&in.QuestionsToAsk, &out.QuestionsToAsk},
		{&in.DebriefTakeaways, &out.DebriefTakeaways},
	}
	for _, f := range fields {
		text, fits := noteText(*f.src, maxInterviewPadChars)
		if !fits {
			return out, "Keep each part of the prep pad to 10,000 characters."
		}
		*f.dst = text
	}
	return out, ""
}
