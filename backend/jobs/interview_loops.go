package jobs

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/jackc/pgx/v5/pgtype"
)

// PrepChecklistItem tracks a per-round preparation item.
type PrepChecklistItem struct {
	ID    string `json:"id"`
	Label string `json:"label"`
	Done  bool   `json:"done"`
}

// RecommendedPracticeItem maps an interview focus area to a concrete Learn item.
type RecommendedPracticeItem struct {
	ProblemID string `json:"problemId"`
	Title     string `json:"title"`
	Category  string `json:"category"`
	Path      string `json:"path"`
}

// InterviewLoopAppDTO aggregates rounds, scheduled events, checklists,
// thank-you follow-up state, and targeted Learn drills for one active loop.
type InterviewLoopAppDTO struct {
	ApplicationID        string                    `json:"applicationId"`
	JobID                string                    `json:"jobId,omitempty"`
	Company              string                    `json:"company"`
	RoleTitle            string                    `json:"roleTitle"`
	Status               string                    `json:"status"`
	StageEnteredAt       *time.Time                `json:"stageEnteredAt,omitempty"`
	Notes                []InterviewPrepNoteDTO    `json:"notes"`
	Events               []InterviewEvent          `json:"events"`
	ChecklistDone        int                       `json:"checklistDone"`
	ChecklistTotal       int                       `json:"checklistTotal"`
	ThankYouPendingCount int                       `json:"thankYouPendingCount"`
	NextRoundAt          *time.Time                `json:"nextRoundAt,omitempty"`
	RecommendedProblems  []RecommendedPracticeItem `json:"recommendedProblems"`
	ReadinessSummary     string                    `json:"readinessSummary"`
}

type interviewPrepExtrasRow struct {
	Checklist             []PrepChecklistItem
	ThankYouSentAt        *time.Time
	RecommendedProblemIDs []string
}

type interviewPrepExtrasStore interface {
	FetchInterviewPrepExtras(ctx context.Context, profileID string, noteIDs []string) (map[string]interviewPrepExtrasRow, error)
	UpdateInterviewPrepExtras(ctx context.Context, noteID, profileID string, setChecklist bool, checklist []PrepChecklistItem, thankYouSentAt *time.Time, clearThankYou bool, setRecommended bool, recommended []string) (interviewPrepExtrasRow, error)
}

func sanitizeChecklist(items []PrepChecklistItem) []PrepChecklistItem {
	out := make([]PrepChecklistItem, 0, min(len(items), 30))
	seen := map[string]bool{}
	for i, item := range items {
		label := strings.TrimSpace(item.Label)
		if label == "" {
			continue
		}
		if utf8.RuneCountInString(label) > 200 {
			label = string([]rune(label)[:200])
		}
		id := strings.TrimSpace(item.ID)
		if id == "" {
			id = fmt.Sprintf("item-%d", i+1)
		}
		if seen[id] {
			id = fmt.Sprintf("%s-%d", id, i+1)
		}
		seen[id] = true
		out = append(out, PrepChecklistItem{
			ID:    id,
			Label: label,
			Done:  item.Done,
		})
	}
	return out
}

func sanitizeProblemIDs(ids []string) []string {
	out := make([]string, 0, min(len(ids), 12))
	seen := map[string]bool{}
	for _, id := range ids {
		clean := strings.TrimSpace(id)
		if clean == "" || utf8.RuneCountInString(clean) > 120 || seen[clean] {
			continue
		}
		seen[clean] = true
		out = append(out, clean)
	}
	return out
}

func (r *Repository) FetchInterviewPrepExtras(ctx context.Context, profileID string, noteIDs []string) (map[string]interviewPrepExtrasRow, error) {
	out := map[string]interviewPrepExtrasRow{}
	if len(noteIDs) == 0 {
		return out, nil
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return nil, err
	}
	uuids := make([]pgtype.UUID, 0, len(noteIDs))
	for _, id := range noteIDs {
		if u, uerr := database.ParseUUID(id); uerr == nil {
			uuids = append(uuids, u)
		}
	}
	if len(uuids) == 0 {
		return out, nil
	}
	rows, err := r.db.Pool().Query(ctx, `
select id::text, prep_checklist, thank_you_sent_at, recommended_problem_ids
from linear_job.jobtrace_interview_prep_notes
where profile_id = $1 and id = any($2::uuid[])`, pid, uuids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var rawChecklist []byte
		var thankAt pgtype.Timestamptz
		var recIDs []string
		if err := rows.Scan(&id, &rawChecklist, &thankAt, &recIDs); err != nil {
			return nil, err
		}
		var checklist []PrepChecklistItem
		if len(rawChecklist) > 0 {
			_ = json.Unmarshal(rawChecklist, &checklist)
		}
		out[id] = interviewPrepExtrasRow{
			Checklist:             checklist,
			ThankYouSentAt:        pgTimestamptzPtr(thankAt),
			RecommendedProblemIDs: recIDs,
		}
	}
	return out, rows.Err()
}

func (r *Repository) UpdateInterviewPrepExtras(
	ctx context.Context,
	noteID, profileID string,
	setChecklist bool,
	checklist []PrepChecklistItem,
	thankYouSentAt *time.Time,
	clearThankYou bool,
	setRecommended bool,
	recommended []string,
) (interviewPrepExtrasRow, error) {
	nid, err := database.ParseUUID(noteID)
	if err != nil {
		return interviewPrepExtrasRow{}, err
	}
	pid, err := database.ParseUUID(profileID)
	if err != nil {
		return interviewPrepExtrasRow{}, err
	}
	var checklistJSON []byte
	if setChecklist {
		checklistJSON, _ = json.Marshal(sanitizeChecklist(checklist))
	}
	var pgThank pgtype.Timestamptz
	if thankYouSentAt != nil {
		pgThank = pgtype.Timestamptz{Time: *thankYouSentAt, Valid: true}
	}
	var recParam []string
	if setRecommended {
		recParam = sanitizeProblemIDs(recommended)
		if recParam == nil {
			recParam = []string{}
		}
	}
	var rawOut []byte
	var outThank pgtype.Timestamptz
	var outRec []string
	err = r.db.Pool().QueryRow(ctx, `
update linear_job.jobtrace_interview_prep_notes
set
  prep_checklist = case when $3 then $4::jsonb else prep_checklist end,
  thank_you_sent_at = case when $5 then null when $6 then $7::timestamptz else thank_you_sent_at end,
  recommended_problem_ids = case when $8 then $9::text[] else recommended_problem_ids end,
  updated_at = now()
where id = $1 and profile_id = $2
returning prep_checklist, thank_you_sent_at, recommended_problem_ids`,
		nid, pid,
		setChecklist, checklistJSON,
		clearThankYou, thankYouSentAt != nil, pgThank,
		setRecommended, recParam,
	).Scan(&rawOut, &outThank, &outRec)
	if err != nil {
		return interviewPrepExtrasRow{}, err
	}
	var parsedChecklist []PrepChecklistItem
	if len(rawOut) > 0 {
		_ = json.Unmarshal(rawOut, &parsedChecklist)
	}
	return interviewPrepExtrasRow{
		Checklist:             parsedChecklist,
		ThankYouSentAt:        pgTimestamptzPtr(outThank),
		RecommendedProblemIDs: outRec,
	}, nil
}

func (h *Handler) hydratePrepNoteSlice(ctx context.Context, profileID string, notes []InterviewPrepNoteDTO) {
	if len(notes) == 0 {
		return
	}
	store, ok := h.repo.(interviewPrepExtrasStore)
	if !ok {
		return
	}
	ids := make([]string, len(notes))
	for i, n := range notes {
		ids[i] = n.ID
	}
	extras, err := store.FetchInterviewPrepExtras(ctx, profileID, ids)
	if err != nil {
		return
	}
	for i := range notes {
		if ex, ok := extras[notes[i].ID]; ok {
			notes[i].PrepChecklist = ex.Checklist
			notes[i].ThankYouSentAt = ex.ThankYouSentAt
			notes[i].RecommendedProblemIDs = ex.RecommendedProblemIDs
		}
	}
}

func (h *Handler) applyInterviewPrepExtras(ctx context.Context, profileID string, note *InterviewPrepNoteDTO, checklist []PrepChecklistItem, thankYouSentAt *time.Time, clearThankYou bool, recommended []string) error {
	return h.updateInterviewPrepExtras(ctx, profileID, note, len(checklist) > 0, checklist, thankYouSentAt, clearThankYou, len(recommended) > 0, recommended)
}

func (h *Handler) updateInterviewPrepExtras(
	ctx context.Context,
	profileID string,
	note *InterviewPrepNoteDTO,
	setChecklist bool,
	checklist []PrepChecklistItem,
	thankYouSentAt *time.Time,
	clearThankYou bool,
	setRecommended bool,
	recommended []string,
) error {
	if note == nil {
		return nil
	}
	if !setChecklist && thankYouSentAt == nil && !clearThankYou && !setRecommended {
		return nil
	}
	store, ok := h.repo.(interviewPrepExtrasStore)
	if !ok {
		return fmt.Errorf("interview checklist storage unavailable")
	}
	ex, err := store.UpdateInterviewPrepExtras(ctx, note.ID, profileID, setChecklist, checklist, thankYouSentAt, clearThankYou, setRecommended, recommended)
	if err != nil {
		return err
	}
	note.PrepChecklist = ex.Checklist
	note.ThankYouSentAt = ex.ThankYouSentAt
	note.RecommendedProblemIDs = ex.RecommendedProblemIDs
	return nil
}

func defaultChecklistForRound(roundType string) []PrepChecklistItem {
	switch roundType {
	case "system_design":
		return []PrepChecklistItem{
			{ID: "sd-scope", Label: "Clarify traffic/QPS, SLAs & data model before boxes", Done: false},
			{ID: "sd-capacity", Label: "Run back-of-the-envelope storage & bandwidth math", Done: false},
			{ID: "sd-bottlenecks", Label: "Call out failure modes, caching & backpressure trade-offs", Done: false},
		}
	case "behavioral", "hiring_manager":
		return []PrepChecklistItem{
			{ID: "bh-star", Label: "Prepare 4 quantified STAR stories (scope, conflict, impact)", Done: false},
			{ID: "bh-questions", Label: "Draft 3 thoughtful questions on roadmap & team culture", Done: false},
		}
	default:
		return []PrepChecklistItem{
			{ID: "tech-patterns", Label: "Review core pattern templates & complexity bounds", Done: false},
			{ID: "tech-tests", Label: "Practice narrating edge cases before coding", Done: false},
		}
	}
}

var catalogPracticeLibrary = map[string]RecommendedPracticeItem{
	"prep-arrays-two-sum": {
		ProblemID: "prep-arrays-two-sum", Title: "Two Sum", Category: "Arrays & Hashing", Path: "/learn/problems/prep-arrays-two-sum",
	},
	"two-sum-sorted": {
		ProblemID: "two-sum-sorted", Title: "Two Sum II (Sorted)", Category: "Two Pointers", Path: "/learn/problems/two-sum-sorted",
	},
	"prep-design-lru-cache": {
		ProblemID: "prep-design-lru-cache", Title: "LRU Cache", Category: "Object & Cache Design", Path: "/learn/problems/prep-design-lru-cache",
	},
	"prep-design-insert-delete-getrandom-o1": {
		ProblemID: "prep-design-insert-delete-getrandom-o1", Title: "Insert Delete GetRandom O(1)", Category: "Data Structure Design", Path: "/learn/problems/prep-design-insert-delete-getrandom-o1",
	},
	"prep-design-find-median-from-data-stream": {
		ProblemID: "prep-design-find-median-from-data-stream", Title: "Find Median from Data Stream", Category: "Heaps & Streaming", Path: "/learn/problems/prep-design-find-median-from-data-stream",
	},
	"prep-design-design-in-memory-file-system": {
		ProblemID: "prep-design-design-in-memory-file-system", Title: "In-Memory File System", Category: "System Design Coding", Path: "/learn/problems/prep-design-design-in-memory-file-system",
	},
	"prep-arrays-task-scheduler": {
		ProblemID: "prep-arrays-task-scheduler", Title: "Task Scheduler", Category: "Scheduling & Queues", Path: "/learn/problems/prep-arrays-task-scheduler",
	},
	"prep-database-department-top-three-salaries": {
		ProblemID: "prep-database-department-top-three-salaries", Title: "Department Top Three Salaries", Category: "SQL Analytics", Path: "/learn/problems/prep-database-department-top-three-salaries",
	},
}

func recommendPracticeItems(roleTitle string, notes []InterviewPrepNoteDTO) []RecommendedPracticeItem {
	seen := map[string]bool{}
	out := make([]RecommendedPracticeItem, 0, 5)
	add := func(id string) {
		if seen[id] {
			return
		}
		if item, ok := catalogPracticeLibrary[id]; ok {
			seen[id] = true
			out = append(out, item)
		}
	}
	for _, n := range notes {
		for _, id := range n.RecommendedProblemIDs {
			add(id)
		}
		if n.RoundType == "system_design" {
			add("prep-design-lru-cache")
			add("prep-design-design-in-memory-file-system")
			add("prep-arrays-task-scheduler")
		}
	}
	lowerRole := strings.ToLower(roleTitle)
	if strings.Contains(lowerRole, "data") || strings.Contains(lowerRole, "sql") || strings.Contains(lowerRole, "analytics") {
		add("prep-database-department-top-three-salaries")
		add("prep-design-find-median-from-data-stream")
	}
	if strings.Contains(lowerRole, "backend") || strings.Contains(lowerRole, "distributed") || strings.Contains(lowerRole, "platform") || strings.Contains(lowerRole, "systems") {
		add("prep-design-lru-cache")
		add("prep-arrays-task-scheduler")
	}
	add("prep-arrays-two-sum")
	add("two-sum-sorted")
	add("prep-design-insert-delete-getrandom-o1")
	if len(out) > 4 {
		return out[:4]
	}
	return out
}

func isThankYouPending(note InterviewPrepNoteDTO, now time.Time) bool {
	if note.ThankYouSentAt != nil {
		return false
	}
	if note.Outcome != "upcoming" {
		return true
	}
	return note.ScheduledAt != nil && note.ScheduledAt.Before(now)
}

func buildInterviewLoops(apps []Application, notes []InterviewPrepNoteDTO, events []InterviewEvent, now time.Time) []InterviewLoopAppDTO {
	notesByApp := map[string][]InterviewPrepNoteDTO{}
	for _, n := range notes {
		notesByApp[n.ApplicationID] = append(notesByApp[n.ApplicationID], n)
	}
	eventsByApp := map[string][]InterviewEvent{}
	for _, ev := range events {
		if ev.ApplicationID != "" {
			eventsByApp[ev.ApplicationID] = append(eventsByApp[ev.ApplicationID], ev)
		}
	}

	out := make([]InterviewLoopAppDTO, 0, len(apps))
	for _, app := range apps {
		appNotes := notesByApp[app.ID]
		appEvents := eventsByApp[app.ID]
		activeStage := app.Status == "interviewing" || app.Status == "offer"
		if !activeStage && len(appNotes) == 0 && len(appEvents) == 0 {
			continue
		}
		doneCount, totalCount, tyPending := 0, 0, 0
		var nextAt *time.Time
		for _, n := range appNotes {
			list := n.PrepChecklist
			if len(list) == 0 {
				list = defaultChecklistForRound(n.RoundType)
			}
			totalCount += len(list)
			for _, item := range list {
				if item.Done {
					doneCount++
				}
			}
			if isThankYouPending(n, now) {
				tyPending++
			}
			if n.ScheduledAt != nil && !n.ScheduledAt.Before(now) {
				if nextAt == nil || n.ScheduledAt.Before(*nextAt) {
					t := *n.ScheduledAt
					nextAt = &t
				}
			}
		}
		for _, ev := range appEvents {
			if ev.Status == "dismissed" {
				continue
			}
			if ev.StartsAt != nil && !ev.StartsAt.Before(now) {
				if nextAt == nil || ev.StartsAt.Before(*nextAt) {
					t := *ev.StartsAt
					nextAt = &t
				}
			}
		}
		company := firstNonBlank(app.JobCompany, "Target Company")
		role := firstNonBlank(app.JobTitle, "Engineering Role")
		summary := fmt.Sprintf("%d round(s) logged", len(appNotes))
		if len(appNotes) == 0 {
			summary = "No rounds logged yet — add your first round checklist"
		} else if tyPending > 0 {
			summary = fmt.Sprintf("%d round(s) · %d thank-you note(s) pending", len(appNotes), tyPending)
		} else if totalCount > 0 {
			summary = fmt.Sprintf("%d/%d checklist items ready across %d round(s)", doneCount, totalCount, len(appNotes))
		}
		out = append(out, InterviewLoopAppDTO{
			ApplicationID:        app.ID,
			JobID:                app.JobID,
			Company:              company,
			RoleTitle:            role,
			Status:               app.Status,
			Notes:                appNotes,
			Events:               appEvents,
			ChecklistDone:        doneCount,
			ChecklistTotal:       totalCount,
			ThankYouPendingCount: tyPending,
			NextRoundAt:          nextAt,
			RecommendedProblems:  recommendPracticeItems(role, appNotes),
			ReadinessSummary:     summary,
		})
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].NextRoundAt != nil && out[j].NextRoundAt != nil {
			return out[i].NextRoundAt.Before(*out[j].NextRoundAt)
		}
		if out[i].NextRoundAt != nil {
			return true
		}
		if out[j].NextRoundAt != nil {
			return false
		}
		return out[i].ThankYouPendingCount > out[j].ThankYouPendingCount
	})
	return out
}

// maxInterviewLoopApplications bounds the applications one loops view reads.
const maxInterviewLoopApplications = 500

type interviewLoopApplicationsStore interface {
	ListInterviewLoopApplications(ctx context.Context, profileID string, applicationIDs []string, limit int) ([]Application, error)
}

// interviewLoopApplications reads the applications the loops view can show.
// The newest page of the tracker is not enough: with a hundred newer saves an
// interview-stage application, and its rounds, dropped off the view.
func (h *Handler) interviewLoopApplications(ctx context.Context, profileID string, notes []InterviewPrepNoteDTO, events []InterviewEvent) ([]Application, error) {
	store, ok := h.repo.(interviewLoopApplicationsStore)
	if !ok {
		page, err := h.repo.ListApplications(ctx, profileID, 100, 0, "", "")
		return page.Applications, err
	}
	seen := map[string]bool{}
	var ids []string
	add := func(id string) {
		if id != "" && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	for _, n := range notes {
		add(n.ApplicationID)
	}
	for _, ev := range events {
		add(ev.ApplicationID)
	}
	return store.ListInterviewLoopApplications(ctx, profileID, ids, maxInterviewLoopApplications)
}

// handleListInterviewLoops serves GET /api/jobs/interviews/loops (#16).
func (h *Handler) handleListInterviewLoops(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	notes, err := store.ListInterviewPrepNotes(ctx, p.ID, "")
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "prep notes lookup failed")
		return
	}
	h.hydratePrepNoteSlice(ctx, p.ID, notes)
	events, err := h.repo.ListInterviewEvents(ctx, p.ID, true)
	if err != nil {
		events = nil
	}
	apps, err := h.interviewLoopApplications(ctx, p.ID, notes, events)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "applications lookup failed")
		return
	}
	loops := buildInterviewLoops(apps, notes, events, time.Now().UTC())
	httputil.WriteJSON(w, http.StatusOK, map[string]any{"loops": loops})
}

// handleSavePrepFromSession serves POST /api/jobs/applications/{id}/prep-from-session (#18).
// Converts an /interviews live whiteboard / mock practice debrief into a structured
// interview prep note on the target job application.
func (h *Handler) handleSavePrepFromSession(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, ok := h.requireSignedIn(w, r)
	if !ok {
		return
	}
	if h.refuseWhileImpersonating(w, r) {
		return
	}
	store, ok := h.offersPrepStore()
	if !ok {
		httputil.WriteErr(w, http.StatusServiceUnavailable, "database not available")
		return
	}
	appID := strings.TrimSpace(r.PathValue("id"))
	if _, err := database.ParseUUID(appID); err != nil {
		httputil.WriteErr(w, http.StatusNotFound, "not found")
		return
	}
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "application query failed")
		return
	}
	if app == nil {
		httputil.WriteErr(w, http.StatusNotFound, "application not found")
		return
	}

	var body struct {
		SessionID             string   `json:"sessionId"`
		Mode                  string   `json:"mode"`
		Topic                 string   `json:"topic"`
		Prompt                string   `json:"prompt"`
		RoundName             string   `json:"roundName"`
		RoundType             string   `json:"roundType"`
		Score                 *int     `json:"score"`
		Feedback              string   `json:"feedback"`
		Strengths             []string `json:"strengths"`
		Improvements          []string `json:"improvements"`
		RecommendedProblemIDs []string `json:"recommendedProblemIds"`
		BoardSummary          string   `json:"boardSummary"`
		DurationMinutes       int      `json:"durationMinutes"`
	}
	if !decodeJSONBody(w, r, &body) {
		return
	}
	topic := clampLen(strings.TrimSpace(firstNonBlank(body.Topic, body.Prompt, "Interview Practice Session")), 100)
	roundName := clampLen(strings.TrimSpace(firstNonBlank(body.RoundName, "Practice Debrief: "+topic)), 120)
	roundType := strings.TrimSpace(strings.ToLower(body.RoundType))
	if !prepRoundTypes[roundType] {
		switch strings.ToLower(strings.TrimSpace(body.Mode)) {
		case "system-design", "system_design", "architecture":
			roundType = "system_design"
		case "behavioral", "star":
			roundType = "behavioral"
		default:
			roundType = "technical"
		}
	}

	var ratingPtr *int
	outcome := "upcoming"
	if body.Score != nil {
		sc := max(0, min(*body.Score, 100))
		r5 := max(1, min(5, (sc+19)/20))
		ratingPtr = &r5
		switch {
		case sc >= 75:
			outcome = "passed"
		case sc >= 55:
			outcome = "mixed"
		default:
			outcome = "failed"
		}
	}

	var notesBuf strings.Builder
	notesBuf.WriteString("Synced from Live Interview Practice")
	if body.SessionID != "" {
		notesBuf.WriteString(" (" + body.SessionID + ")")
	}
	if body.DurationMinutes > 0 {
		notesBuf.WriteString(fmt.Sprintf(" · %d min", body.DurationMinutes))
	}
	notesBuf.WriteString("\n\n")
	if strings.TrimSpace(body.BoardSummary) != "" {
		notesBuf.WriteString("Architecture / Board Snapshot:\n" + strings.TrimSpace(body.BoardSummary) + "\n\n")
	}
	if strings.TrimSpace(body.Feedback) != "" {
		notesBuf.WriteString("Debrief Summary:\n" + strings.TrimSpace(body.Feedback) + "\n\n")
	}
	if len(body.Strengths) > 0 {
		notesBuf.WriteString("Strengths:\n")
		for _, s := range body.Strengths {
			if st := strings.TrimSpace(s); st != "" {
				notesBuf.WriteString("- " + st + "\n")
			}
		}
		notesBuf.WriteString("\n")
	}
	checklist := make([]PrepChecklistItem, 0, len(body.Improvements)+2)
	if len(body.Improvements) > 0 {
		notesBuf.WriteString("Focus Areas Before Live Loop:\n")
		for i, imp := range body.Improvements {
			if trim := strings.TrimSpace(imp); trim != "" {
				notesBuf.WriteString("- " + trim + "\n")
				checklist = append(checklist, PrepChecklistItem{
					ID:    fmt.Sprintf("drill-%d", i+1),
					Label: "Drill: " + trim,
					Done:  false,
				})
			}
		}
	}
	if len(checklist) == 0 {
		checklist = defaultChecklistForRound(roundType)
	}
	questionsAsked := strings.TrimSpace(firstNonBlank(body.Prompt, body.Topic))
	notesText := clampLen(strings.TrimSpace(notesBuf.String()), 7900)
	questionsText := clampLen(questionsAsked, 7900)

	note, err := store.CreateInterviewPrepNote(
		ctx, p.ID, appID, roundName, roundType,
		"LinearBits AI Practice Interviewer", questionsText, notesText, outcome, nil, ratingPtr,
	)
	if err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "could not save session debrief")
		return
	}
	recIDs := sanitizeProblemIDs(body.RecommendedProblemIDs)
	if len(recIDs) == 0 {
		for _, rec := range recommendPracticeItems(firstNonBlank(app.JobTitle, topic), []InterviewPrepNoteDTO{{RoundType: roundType}}) {
			recIDs = append(recIDs, rec.ProblemID)
		}
	}
	if err := h.applyInterviewPrepExtras(ctx, p.ID, &note, checklist, nil, false, recIDs); err != nil {
		httputil.LogAndWriteErr(w, err, http.StatusInternalServerError, "could not save interview checklist")
		return
	}
	httputil.WriteJSON(w, http.StatusCreated, map[string]any{"note": note})
}
