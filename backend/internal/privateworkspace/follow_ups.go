package privateworkspace

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/httputil"
)

const (
	// MaxTrackerLimit bounds the serialized private tracker snapshot size.
	MaxTrackerLimit    = 2 << 20
	maxTrackerRevision = 1<<53 - 1
)

type trackerEvent struct {
	Kind string `json:"kind"`
	On   string `json:"on"`
	Due  string `json:"due,omitempty"`
}

type trackerApplication struct {
	Row     int                `json:"row"`
	Cells   map[string]*string `json:"cells"`
	History []trackerEvent     `json:"history,omitempty"`
}

func (app trackerApplication) cell(column string) string {
	if text := app.Cells[column]; text != nil {
		return *text
	}
	return ""
}

type trackerState struct {
	Version      int                  `json:"version"`
	Applications []trackerApplication `json:"applications"`
	// Additional sheet edits retain the existing [sheet, row, column, text] wire format.
	Changes [][]any `json:"changes"`
}

type trackerUpdate struct {
	FileID   string       `json:"fileId"`
	SHA256   string       `json:"sha256"`
	Revision *int64       `json:"revision"`
	State    trackerState `json:"state"`
}

var trackerColumn = regexp.MustCompile(`^[A-Z]{1,2}$`)

func trackerDate(s string) bool {
	_, err := time.Parse(time.DateOnly, s)
	return err == nil && s >= "0001-01-01"
}

func trackerCell(column, value string) bool {
	return trackerColumn.MatchString(column) && utf8.RuneCountInString(value) <= 32767
}

func (s *trackerState) valid() bool {
	if s.Version != 1 || s.Applications == nil || s.Changes == nil {
		return false
	}
	seen := make(map[int]bool, len(s.Applications))
	for _, app := range s.Applications {
		if app.Row < 6 || app.Row > 999999 || seen[app.Row] || app.Cells == nil {
			return false
		}
		seen[app.Row] = true
		for col, text := range app.Cells {
			if text == nil || !trackerCell(col, *text) || (col == "E" && *text != "" && !trackerDate(*text)) {
				return false
			}
		}
		for _, event := range app.History {
			switch event.Kind {
			case "done", "snooze", "schedule", "outreach", "close", "reopen":
			default:
				return false
			}
			if !trackerDate(event.On) || (event.Due != "" && !trackerDate(event.Due)) {
				return false
			}
		}
	}
	for _, change := range s.Changes {
		if len(change) != 4 {
			return false
		}
		sheet, sheetOK := change[0].(float64)
		row, rowOK := change[1].(float64)
		column, colOK := change[2].(string)
		text, textOK := change[3].(string)
		if !sheetOK || sheet < 0 || sheet >= 12 || sheet != float64(int(sheet)) ||
			!rowOK || row < 6 || row > 999999 || row != float64(int(row)) ||
			!colOK || !textOK || !trackerCell(column, text) {
			return false
		}
	}
	return true
}

// IsTerminalStage reports whether a private tracker stage no longer schedules
// follow-up reminders.
func IsTerminalStage(stage string) bool {
	switch strings.ToLower(strings.TrimSpace(stage)) {
	case "closed", "accepted", "rejected", "withdrawn":
		return true
	}
	return false
}

// These are calendar dates in the administrator's local time. All rows in the
// snapshot are evaluated against the same day. No background job or ordinary
// Jobs notification ever needs a private name, next step or due date.
func (s *trackerState) counts(today string) (due, overdue int) {
	if s == nil {
		return 0, 0
	}
	for _, app := range s.Applications {
		stage := strings.TrimSpace(app.cell("D"))
		date := app.cell("E")
		if strings.TrimSpace(app.cell("A")) == "" || stage == "" || IsTerminalStage(stage) || date == "" || date > today {
			continue
		}
		due++
		if date < today {
			overdue++
		}
	}
	return due, overdue
}

func (file File) trackerAAD(profile string, revision int64) []byte {
	return []byte(file.ID + file.SHA256 + profile + ":" + strconv.FormatInt(revision, 10))
}

func readTrackerUpdate(w http.ResponseWriter, r *http.Request) (*trackerUpdate, bool) {
	contentType, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if contentType != "application/json" {
		httputil.WriteErrForRequest(w, r, http.StatusUnsupportedMediaType, "", "expected JSON")
		return nil, false
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, MaxTrackerLimit))
	var update trackerUpdate
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if err != nil || !utf8.Valid(body) || decoder.Decode(&update) != nil || decoder.Decode(new(any)) != io.EOF ||
		!workspaceID.MatchString(update.FileID) || !workspaceDigest.MatchString(update.SHA256) ||
		update.Revision == nil || *update.Revision < 0 || *update.Revision >= maxTrackerRevision || !update.State.valid() {
		httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid private tracker")
		return nil, false
	}
	return &update, true
}

// Resolve the one current tracker from the authenticated manifest. Missing and
// ambiguous tracker entries both fail closed.
func (ws *Workspace) currentTracker(ctx context.Context) (File, bool) {
	_, index, ok := ws.readIndex(ctx)
	var file File
	for _, f := range index {
		if f.Role != "tracker" {
			continue
		}
		if file.ID != "" {
			return File{}, false
		}
		file = f
	}
	return file, ok
}

// The profile header prevents a stale page from reading or writing after a
// cookie switch. It never grants authority, which comes from the live session.
func (ws *Workspace) privateTracker(reminders bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		admin := ws.administrator(r)
		profiles := r.Header.Values("X-Jobs-Profile")
		if admin == "" || len(profiles) != 1 || profiles[0] != admin {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		today := r.URL.Query().Get("today")
		if reminders && !trackerDate(today) {
			httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid date")
			return
		}
		var update *trackerUpdate
		if r.Method == http.MethodPost {
			var ok bool
			update, ok = readTrackerUpdate(w, r)
			if !ok {
				return
			}
		}
		unavailable := func() {
			httputil.WriteErrForRequest(w, r, http.StatusServiceUnavailable, "", "private tracker unavailable")
		}
		conflict := func() { httputil.WriteErrForRequest(w, r, http.StatusConflict, "", "private tracker changed") }
		ctx := r.Context()
		if ws.followUps == nil || ws.tracker == nil {
			unavailable()
			return
		}
		file, ok := ws.currentTracker(ctx)
		if !ok {
			unavailable()
			return
		}
		if file.ID == "" {
			httputil.WriteErrForRequest(w, r, http.StatusNotFound, "", "not found")
			return
		}
		revision, sealed, err := ws.tracker.Load(ctx, admin)
		if err != nil {
			unavailable()
			return
		}
		if update != nil && (*update.Revision != revision || update.FileID != file.ID || update.SHA256 != file.SHA256) {
			conflict()
			return
		}
		// Authenticate before replacement too. A new workbook, changed key,
		// corrupted ciphertext or mismatched profile must never silently reset
		// a previously initialized tracker.
		var state *trackerState
		if revision != 0 {
			data, err := ws.followUps.Open(nil, nil, sealed, file.trackerAAD(admin, revision))
			if err != nil || json.Unmarshal(data, &state) != nil || state == nil || !state.valid() {
				unavailable()
				return
			}
		}
		if update != nil {
			data, err := json.Marshal(update.State)
			if err != nil || len(data) > MaxTrackerLimit {
				httputil.WriteErrForRequest(w, r, http.StatusBadRequest, "", "invalid private tracker")
				return
			}
			next := ws.followUps.Seal(nil, nil, data, file.trackerAAD(admin, revision+1)) //nolint:gosec // G407: NewGCMWithRandomNonce generates a random nonce when nil.
			written, err := ws.tracker.Replace(ctx, admin, revision, next)
			if err != nil {
				unavailable()
				return
			}
			if !written {
				conflict()
				return
			}
			httputil.WriteJSON(w, http.StatusOK, map[string]int64{"revision": revision + 1})
			return
		}
		if reminders {
			due, overdue := state.counts(today)
			httputil.WriteJSON(w, http.StatusOK, map[string]any{
				"initialized": state != nil, "revision": revision, "due": due, "overdue": overdue,
			})
			return
		}
		httputil.WriteJSON(w, http.StatusOK, map[string]any{"file": file, "revision": revision, "state": state})
	}
}
