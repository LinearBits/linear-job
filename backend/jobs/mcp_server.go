package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	database "github.com/LinearBits/linear-job/internal/jobdb"
	"github.com/LinearBits/linear-bits/shared/httputil"
	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// The Jobs MCP server: Streamable HTTP, stateless, JSON responses only. AI
// assistants connect with an OAuth access token (oauth_server.go); jobs:read
// tools look things up, jobs:write tools act for the candidate.

const mcpProtocolVersion = "2025-06-18"

var mcpSupportedVersions = map[string]bool{"2025-06-18": true, "2025-03-26": true, "2024-11-05": true}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type mcpTool struct {
	Name        string         `json:"name"`
	Title       string         `json:"title"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
	Annotations map[string]any `json:"annotations"`
	scope       string
	run         func(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error)
}

// mcpUserError is a tool failure worth telling the assistant about.
type mcpUserError struct{ msg string }

func (e mcpUserError) Error() string { return e.msg }

func objectSchema(props map[string]any, required ...string) map[string]any {
	schema := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
	if len(required) > 0 {
		schema["required"] = required
	}
	return schema
}

func argString(args map[string]any, key string) string {
	v, _ := args[key].(string)
	return strings.TrimSpace(v)
}

func argInt(args map[string]any, key string, def, lo, hi int) int {
	if v, ok := args[key].(float64); ok {
		return min(max(int(v), lo), hi)
	}
	return def
}

func readOnly() map[string]any {
	return map[string]any{"readOnlyHint": true, "openWorldHint": false}
}

func acting(destructive bool) map[string]any {
	return map[string]any{"readOnlyHint": false, "destructiveHint": destructive, "openWorldHint": false}
}

func mcpTools() []mcpTool {
	return []mcpTool{
		{
			Name: "search_jobs", Title: "Search jobs", scope: scopeRead, Annotations: readOnly(),
			Description: "Search active job postings on LinearBits by keyword, newest first.",
			InputSchema: objectSchema(map[string]any{
				"query":  map[string]any{"type": "string", "description": "Words to match in the title, company or description."},
				"remote": map[string]any{"type": "boolean", "description": "Only remote jobs."},
				"limit":  map[string]any{"type": "integer", "minimum": 1, "maximum": 20},
			}),
			run: mcpSearchJobs,
		},
		{
			Name: "list_matches", Title: "Matches waiting for review", scope: scopeRead, Annotations: readOnly(),
			Description: "Jobs AI Apply matched to the candidate that wait for their approve-or-decline.",
			InputSchema: objectSchema(map[string]any{"limit": map[string]any{"type": "integer", "minimum": 1, "maximum": 25}}),
			run:         mcpListMatches,
		},
		{
			Name: "list_applications", Title: "Tracked applications", scope: scopeRead, Annotations: readOnly(),
			Description: "The candidate's tracked applications, optionally by status.",
			InputSchema: objectSchema(map[string]any{
				"status": map[string]any{"type": "string", "enum": []string{"saved", "applied", "interviewing", "offer", "rejected", "withdrawn"}},
				"limit":  map[string]any{"type": "integer", "minimum": 1, "maximum": 50},
			}),
			run: mcpListApplications,
		},
		{
			Name: "get_application", Title: "Preview an application", scope: scopeRead, Annotations: readOnly(),
			Description: "One application: the role, its status and dates, and whether its kit (résumé, cover letter) is ready.",
			InputSchema: objectSchema(map[string]any{"applicationId": map[string]any{"type": "string"}}, "applicationId"),
			run:         mcpGetApplication,
		},
		{
			Name: "get_preferences", Title: "Job preferences", scope: scopeRead, Annotations: readOnly(),
			Description: "What the candidate's searches target: titles, places, levels, job types, pay floor, daily cap, and each role search.",
			InputSchema: objectSchema(map[string]any{}),
			run:         mcpGetPreferences,
		},
		{
			Name: "get_credits", Title: "Application credits", scope: scopeRead, Annotations: readOnly(),
			Description: "How many AI Apply application credits remain this month.",
			InputSchema: objectSchema(map[string]any{}),
			run:         mcpGetCredits,
		},
		{
			Name: "get_setup_status", Title: "Setup status", scope: scopeRead, Annotations: readOnly(),
			Description: "Which setup steps are done: résumé, preferences, vault essentials (and which answers are missing), matching, Job Companion, first kit, apply inbox and AI Apply.",
			InputSchema: objectSchema(map[string]any{}),
			run:         mcpGetSetupStatus,
		},
		{
			Name: "list_unread_mail", Title: "Unread employer mail", scope: scopeRead, Annotations: readOnly(),
			Description: "Who wrote to the candidate's apply inbox and what about (sender, subject, category); never the message bodies. A sender the mail server did not authenticate is marked senderVerified false and its subject withheld.",
			InputSchema: objectSchema(map[string]any{"limit": map[string]any{"type": "integer", "minimum": 1, "maximum": 25}}),
			run:         mcpListUnreadMail,
		},
		{
			Name: "save_job", Title: "Save a job", scope: scopeWrite, Annotations: acting(false),
			Description: "Track a job as a saved application.",
			InputSchema: objectSchema(map[string]any{"jobId": map[string]any{"type": "string"}}, "jobId"),
			run:         mcpSaveJob,
		},
		{
			Name: "decide_match", Title: "Approve or decline a match", scope: scopeWrite, Annotations: acting(true),
			Description: "Approve a waiting match (AI Apply then applies, spending one credit) or decline it (it is removed and teaches future matching).",
			InputSchema: objectSchema(map[string]any{
				"applicationId": map[string]any{"type": "string"},
				"decision":      map[string]any{"type": "string", "enum": []string{"approve", "decline"}},
				"reason":        map[string]any{"type": "string", "description": "Why it was declined (optional)."},
			}, "applicationId", "decision"),
			run: mcpDecideMatch,
		},
		{
			Name: "set_autopilot", Title: "Pause or resume matching", scope: scopeWrite, Annotations: acting(false),
			Description: "Pause or resume the daily matching pass that finds new jobs.",
			InputSchema: objectSchema(map[string]any{"running": map[string]any{"type": "boolean"}}, "running"),
			run:         mcpSetAutopilot,
		},
	}
}

func (h *Handler) handleMCP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		httputil.WriteErr(w, http.StatusMethodNotAllowed, "this MCP server answers POST only")
		return
	}
	grant, ok := h.bearerGrant(w, r)
	if !ok {
		return
	}
	p, err := h.profileByID(r.Context(), grant.ProfileID)
	if err != nil || p == nil || !h.connectorAllowed(r.Context(), p) {
		httputil.WriteErr(w, http.StatusUnauthorized, "unauthorized")
		return
	}
	var raw json.RawMessage
	if err := json.NewDecoder(io.LimitReader(r.Body, 256*1024)).Decode(&raw); err != nil {
		writeRPC(w, rpcResponse{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcError{Code: -32700, Message: "parse error: send one JSON-RPC 2.0 request"}})
		return
	}
	var req rpcRequest
	if trimmed := bytes.TrimSpace(raw); len(trimmed) > 0 && trimmed[0] == '[' {
		writeRPC(w, rpcResponse{JSONRPC: "2.0", ID: json.RawMessage("null"), Error: &rpcError{Code: -32600, Message: "batches are not supported; send one request at a time"}})
		return
	}
	if err := json.Unmarshal(raw, &req); err != nil || req.JSONRPC != "2.0" || req.Method == "" {
		id := req.ID
		if len(id) == 0 {
			id = json.RawMessage("null")
		}
		writeRPC(w, rpcResponse{JSONRPC: "2.0", ID: id, Error: &rpcError{Code: -32600, Message: "invalid request: send one JSON-RPC 2.0 request"}})
		return
	}
	if len(req.ID) == 0 {
		// A notification (notifications/initialized and the like): accept it.
		w.WriteHeader(http.StatusAccepted)
		return
	}
	resp := rpcResponse{JSONRPC: "2.0", ID: req.ID}
	switch req.Method {
	case "initialize":
		var params struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(req.Params, &params)
		version := mcpProtocolVersion
		if mcpSupportedVersions[params.ProtocolVersion] {
			version = params.ProtocolVersion
		}
		resp.Result = map[string]any{
			"protocolVersion": version,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]any{"name": "linearbits-jobs", "title": "LinearBits Jobs", "version": "1.0.0"},
			"instructions": "Tools for the candidate's LinearBits job search. Read tools look things up; " +
				"save_job, decide_match and set_autopilot act for them, so confirm with the candidate first.",
		}
	case "ping":
		resp.Result = map[string]any{}
	case "tools/list":
		tools := []mcpTool{}
		for _, tool := range mcpTools() {
			if grant.can(tool.scope) {
				tools = append(tools, tool)
			}
		}
		resp.Result = map[string]any{"tools": tools}
	case "tools/call":
		resp.Result, resp.Error = h.callMCPTool(r.Context(), grant, req.Params)
	default:
		resp.Error = &rpcError{Code: -32601, Message: "method not found: " + req.Method}
	}
	writeRPC(w, resp)
}

func writeRPC(w http.ResponseWriter, resp rpcResponse) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(resp)
}

func (h *Handler) callMCPTool(ctx context.Context, grant *tokenGrant, raw json.RawMessage) (any, *rpcError) {
	var params struct {
		Name      string         `json:"name"`
		Arguments map[string]any `json:"arguments"`
	}
	if err := json.Unmarshal(raw, &params); err != nil {
		return nil, &rpcError{Code: -32602, Message: "invalid params"}
	}
	var tool *mcpTool
	for _, t := range mcpTools() {
		if t.Name == params.Name {
			t := t
			tool = &t
		}
	}
	if tool == nil {
		return nil, &rpcError{Code: -32602, Message: "unknown tool: " + params.Name}
	}
	if !grant.can(tool.scope) {
		return toolResult(nil, mcpUserError{"This connection can only read. Reconnect and allow changes to use " + tool.Name + "."}), nil
	}
	p, err := h.profileByID(ctx, grant.ProfileID)
	if err != nil || p == nil || !h.connectorAllowed(ctx, p) {
		return toolResult(nil, mcpUserError{"The LinearBits account behind this connection is unavailable."}), nil
	}
	if params.Arguments == nil {
		params.Arguments = map[string]any{}
	}
	out, err := tool.run(ctx, h, p, params.Arguments)
	if err != nil {
		var userErr mcpUserError
		if !errors.As(err, &userErr) {
			slog.Warn("jobs: MCP tool failed", "tool", tool.Name, "profile", p.ID, "error", err)
			err = mcpUserError{"Something went wrong on LinearBits' side. Try again in a moment."}
		}
		return toolResult(nil, err), nil
	}
	return toolResult(out, nil), nil
}

func toolResult(out any, err error) map[string]any {
	if err != nil {
		return map[string]any{"content": []map[string]any{{"type": "text", "text": err.Error()}}, "isError": true}
	}
	text, _ := json.Marshal(out)
	result := map[string]any{"content": []map[string]any{{"type": "text", "text": string(text)}}, "isError": false}
	if obj, ok := out.(map[string]any); ok {
		result["structuredContent"] = obj
	}
	return result
}

// --- Tools ---

func jobBrief(j JobSummary) map[string]any {
	out := map[string]any{"id": j.ID, "title": j.Title, "company": j.CompanyName, "location": j.Location, "remote": j.Remote, "applyUrl": j.ApplyURL}
	if j.SalaryMin != nil || j.SalaryMax != nil {
		out["salary"] = map[string]any{"min": j.SalaryMin, "max": j.SalaryMax, "currency": j.SalaryCurrency}
	}
	if j.PostedAt != nil {
		out["postedAt"] = j.PostedAt.Format(time.RFC3339)
	}
	return out
}

func appBrief(a Application) map[string]any {
	out := map[string]any{"id": a.ID, "title": a.JobTitle, "company": a.JobCompany, "status": a.Status, "createdAt": a.CreatedAt.Format(time.RFC3339)}
	if a.JobID != "" {
		out["jobId"] = a.JobID
	}
	if a.AppliedAt != nil {
		out["appliedAt"] = a.AppliedAt.Format(time.RFC3339)
	}
	return out
}

func mcpSearchJobs(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	f := JobFilter{Q: clampLen(argString(args, "query"), 200), Status: "active", Sort: "fresh", Limit: int32(argInt(args, "limit", 10, 1, 20))}
	if p != nil {
		f.MutedBy = p.ID
	}
	if remote, ok := args["remote"].(bool); ok && remote {
		f.Remote = "true"
	}
	page, err := h.repo.ListJobs(ctx, f)
	if err != nil {
		return nil, err
	}
	jobs := make([]map[string]any, 0, len(page.Jobs))
	for _, j := range page.Jobs {
		jobs = append(jobs, jobBrief(j))
	}
	return map[string]any{"jobs": jobs, "total": page.Total}, nil
}

func mcpListMatches(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	limit := argInt(args, "limit", 10, 1, 25)
	waiting, err := h.waitingMatches(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	matches := []map[string]any{}
	for _, a := range waiting {
		matches = append(matches, appBrief(a))
		if len(matches) == limit {
			break
		}
	}
	return map[string]any{"matches": matches}, nil
}

func mcpListApplications(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	status := argString(args, "status")
	if status != "" && !applicationStatuses[status] {
		return nil, mcpUserError{"Unknown status."}
	}
	page, err := h.repo.ListApplications(ctx, p.ID, argInt(args, "limit", 20, 1, 50), 0, status, "")
	if err != nil {
		return nil, err
	}
	apps := make([]map[string]any, 0, len(page.Applications))
	for _, a := range page.Applications {
		apps = append(apps, appBrief(a))
	}
	return map[string]any{"applications": apps, "total": page.Total}, nil
}

func mcpGetApplication(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	id := argString(args, "applicationId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give an application id from list_applications."}
	}
	a, err := h.repo.GetApplication(ctx, id, p.ID)
	if err != nil {
		return nil, err
	}
	if a == nil {
		return nil, mcpUserError{"No such application."}
	}
	out := appBrief(*a)
	out["kitReady"] = a.KitReady
	out["hasCoverLetter"] = a.CoverLetterID != nil && *a.CoverLetterID != ""
	out["hasTailoredResume"] = a.ResumeVariantID != nil && *a.ResumeVariantID != ""
	if a.Notes != "" {
		out["notes"] = clampLen(a.Notes, 1000)
	}
	return out, nil
}

func mcpGetPreferences(ctx context.Context, h *Handler, p *jobcontract.Profile, _ map[string]any) (any, error) {
	prefs, err := h.repo.GetApplyPreferences(ctx, p.ID)
	if err != nil {
		return nil, err
	}
	out := map[string]any{
		"titles": prefs.Titles, "places": prefs.LocationPrefs, "experienceLevels": prefs.ExperienceLevels,
		"jobTypes": prefs.JobTypes, "industries": prefs.Industries, "minSalary": prefs.MinSalary,
		"salaryCurrency": prefs.SalaryCurrency, "matchFloor": prefs.MatchFloor, "dailyCap": prefs.DailyCap,
		"autopilotRunning": prefs.AutopilotEnabled,
	}
	if store, ok := h.roles(); ok {
		if roles, err := store.ListSearchRoles(ctx, p.ID); err == nil {
			names := []map[string]any{}
			for _, role := range roles {
				titles := role.Targeting.Titles
				if role.IsDefault {
					titles = prefs.Titles
				}
				names = append(names, map[string]any{"name": role.Name, "titles": titles, "paused": role.Paused})
			}
			out["roleSearches"] = names
		}
	}
	return out, nil
}

func mcpGetCredits(ctx context.Context, h *Handler, p *jobcontract.Profile, _ map[string]any) (any, error) {
	remaining, err := h.availableCredits(ctx, p)
	if err != nil {
		return nil, err
	}
	return map[string]any{"remaining": remaining, "monthlyAllowance": h.monthlyApplyCredits(ctx, p)}, nil
}

func mcpGetSetupStatus(ctx context.Context, h *Handler, p *jobcontract.Profile, _ map[string]any) (any, error) {
	return h.setupStatus(ctx, p), nil
}

func mcpListUnreadMail(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.repo.(mailThreadStore)
	if !ok {
		return map[string]any{"threads": []any{}}, nil
	}
	threads, _, err := store.ListEmailThreads(ctx, p.ID, MailThreadFilter{Folder: "inbox", UnreadOnly: true}, int32(argInt(args, "limit", 10, 1, 25)), 0)
	if err != nil {
		return nil, err
	}
	verified := h.threadsSenderVerified(ctx, p.ID, threads)
	out := make([]map[string]any, 0, len(threads))
	for _, t := range threads {
		out = append(out, mcpUnreadThread(t, verified[t.ID]))
	}
	return map[string]any{"threads": out}, nil
}

func mcpSaveJob(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	jobID := argString(args, "jobId")
	if _, err := database.ParseUUID(jobID); err != nil {
		return nil, mcpUserError{"Give a job id from search_jobs."}
	}
	jobs, err := h.listJobsForMatch(ctx, []string{jobID}, p.ID)
	if err != nil {
		return nil, err
	}
	if len(jobs) == 0 {
		return nil, mcpUserError{"No such job."}
	}
	if visible, err := h.jobVisibleTo(ctx, jobID, p.ID); err != nil {
		return nil, err
	} else if !visible {
		return nil, mcpUserError{"No such job."}
	}
	app, created, err := h.repo.CreateApplication(ctx, p.ID, jobID, "saved", jobs[0].Title, jobs[0].CompanyName)
	if err != nil {
		return nil, err
	}
	if app == nil {
		return nil, mcpUserError{"That job could not be tracked. Try again in a moment."}
	}
	return map[string]any{"application": appBrief(*app), "alreadyTracked": !created}, nil
}

func mcpDecideMatch(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	id := argString(args, "applicationId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give an application id from list_matches."}
	}
	app, err := h.repo.GetApplication(ctx, id, p.ID)
	if err != nil {
		return nil, err
	}
	return h.decideMatch(ctx, p, app, argString(args, "decision"), clampLen(argString(args, "reason"), maxReasonLen), "mcp")
}

// matchReviewWindow is how long a saved board job waits for a decision.
const matchReviewWindow = 14 * 24 * time.Hour

// aiApplyRanStore answers which applications AI Apply has run for.
type aiApplyRanStore interface {
	AIApplyRanFor(ctx context.Context, profileID string, applicationIDs []string) (map[string]bool, error)
}

// errMatchNotWaiting answers a decision on anything outside the waiting set.
var errMatchNotWaiting = mcpUserError{"That match is not waiting for a decision any more."}

// waitingMatches lists the matches waiting on the candidate, newest first: the
// set CountAIApplyWaitingForReview counts. Saved board jobs from the last two
// weeks that AI Apply never ran for; an approved match (queued, running or
// finished run) is no longer one.
func (h *Handler) waitingMatches(ctx context.Context, profileID string) ([]Application, error) {
	if store, ok := h.repo.(interface {
		ListWaitingMatches(context.Context, string) ([]Application, error)
	}); ok {
		return store.ListWaitingMatches(ctx, profileID)
	}
	page, err := h.repo.ListApplications(ctx, profileID, 100, 0, "saved", "")
	if err != nil {
		return nil, err
	}
	cutoff := time.Now().Add(-matchReviewWindow)
	out := make([]Application, 0, len(page.Applications))
	ids := make([]string, 0, len(page.Applications))
	for _, a := range page.Applications {
		if a.JobID == "" || a.CreatedAt.Before(cutoff) {
			continue
		}
		out = append(out, a)
		ids = append(ids, a.ID)
	}
	if len(out) == 0 {
		return out, nil
	}
	store, ok := h.repo.(aiApplyRanStore)
	if !ok {
		return out, nil
	}
	ran, err := store.AIApplyRanFor(ctx, profileID, ids)
	if err != nil {
		return nil, err
	}
	kept := out[:0]
	for _, a := range out {
		if !ran[a.ID] {
			kept = append(kept, a)
		}
	}
	return kept, nil
}

// matchWaiting reports whether app is still in the waiting set, so a decision
// can never decline (delete) an application AI Apply already ran for.
func (h *Handler) matchWaiting(ctx context.Context, profileID string, app *Application) (bool, error) {
	if app == nil || app.Status != "saved" || app.JobID == "" || app.CreatedAt.Before(time.Now().Add(-matchReviewWindow)) {
		return false, nil
	}
	store, ok := h.repo.(aiApplyRanStore)
	if !ok {
		return true, nil
	}
	ran, err := store.AIApplyRanFor(ctx, profileID, []string{app.ID})
	if err != nil {
		return false, err
	}
	return !ran[app.ID], nil
}

// decideMatch approves (queues AI Apply) or declines (records the decline,
// learns from it, drops the saved application) a match waiting for review.
// The Telegram assistant uses it too.
func (h *Handler) decideMatch(ctx context.Context, p *jobcontract.Profile, app *Application, decision, reason, via string) (map[string]any, error) {
	if decision != "approve" && decision != "decline" {
		return nil, mcpUserError{"Decide approve or decline."}
	}
	waiting, err := h.matchWaiting(ctx, p.ID, app)
	if err != nil {
		return nil, err
	}
	if !waiting {
		return nil, errMatchNotWaiting
	}
	switch decision {
	case "approve":
		if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
			return nil, mcpUserError{msg}
		}
		store, ok := h.repo.(aiApplyStore)
		if !ok {
			return nil, mcpUserError{"AI Apply is not available."}
		}
		if err := ensureAIApplyEnabled(ctx, store, p.ID); err != nil {
			return nil, err
		}
		grant := aiApplyGrantCache{}
		run, _, skip, err := h.queueAIApplyForApplication(ctx, store, p, app.ID, "manual", &grant)
		if err != nil {
			return nil, err
		}
		if skip != nil {
			return nil, mcpUserError{fmt.Sprintf("AI Apply could not take it: %s", aiApplySkipCopy(skip.Reason))}
		}
		return map[string]any{"decision": "approve", "runId": run.ID, "via": via}, nil
	case "decline":
		if app.JobID != "" {
			if err := h.repo.RecordReviewDecision(ctx, p.ID, app.JobID, "decline", reason); err != nil {
				return nil, err
			}
			if jobs, err := h.listJobsForMatch(ctx, []string{app.JobID}, p.ID); err == nil && len(jobs) > 0 {
				resumeID := ""
				if app.ResumeID != nil {
					resumeID = *app.ResumeID
				}
				h.learnFromDecline(ctx, p, jobs[0], reason, resumeID)
			}
		}
		if _, err := h.deleteApplication(ctx, app.ID, p.ID); err != nil {
			return nil, err
		}
		return map[string]any{"decision": "decline", "via": via}, nil
	}
	return nil, mcpUserError{"Decide approve or decline."}
}

func mcpSetAutopilot(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	running, ok := args["running"].(bool)
	if !ok {
		return nil, mcpUserError{"Say running: true or false."}
	}
	if err := h.setAutopilot(ctx, p, running); err != nil {
		return nil, err
	}
	return map[string]any{"running": running}, nil
}

// setAutopilot pauses or resumes the matching pass, as the web buttons do.
func (h *Handler) setAutopilot(ctx context.Context, p *jobcontract.Profile, running bool) error {
	if running {
		if code, msg := h.requireEntitlement(ctx, p, jobcontract.FlagAutoApply); code != 0 {
			return mcpUserError{msg}
		}
	}
	if _, err := h.patchApplyPreferences(ctx, p.ID, ApplyPreferences{AutopilotEnabled: running}, []string{"autopilotEnabled"}); err != nil {
		return err
	}
	if store, ok := h.repo.(autopilotRunStore); ok {
		if err := store.SetAutopilotRunPaused(ctx, p.ID, !running); err != nil {
			return err
		}
	}
	return nil
}
