package jobs

import (
	"context"
	"maps"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/mcp"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func (h *Handler) mcpTrackerTools(ctx context.Context, p *jobcontract.Profile, add func(mcp.Tool, func(context.Context, *Handler, *jobcontract.Profile, map[string]any) (any, error), ...jobcontract.FeatureFlagKey)) {
	appID := mcp.Text("Application ID from list_applications.", 36)
	contactID := mcp.Text("Contact ID from list_contacts.", 36)
	statuses := slices.DeleteFunc(slices.Sorted(maps.Keys(applicationStatuses)), func(s string) bool { return s == "tentative" })
	channels := slices.Sorted(maps.Keys(touchChannels))
	relationships := slices.Sorted(maps.Keys(contactRelationships))
	leadStatuses := slices.Sorted(maps.Keys(contactLeadStatuses))
	empTypes := slices.DeleteFunc(slices.Sorted(maps.Keys(applicationEmploymentTypes)), func(s string) bool { return s == "" })
	contractTypes := slices.DeleteFunc(slices.Sorted(maps.Keys(applicationContractTypes)), func(s string) bool { return s == "" })
	workModes := slices.DeleteFunc(slices.Sorted(maps.Keys(applicationWorkModes)), func(s string) bool { return s == "" })
	compUnits := slices.DeleteFunc(slices.Sorted(maps.Keys(applicationCompUnits)), func(s string) bool { return s == "" })
	priorities := slices.Sorted(maps.Keys(applicationPriorities))
	leadSources := slices.DeleteFunc(slices.Sorted(maps.Keys(applicationLeadSources)), func(s string) bool { return s == "" })

	// --- Read tools ---
	add(mcp.Tool{
		Name: "list_contacts", Title: "List job-search contacts",
		Description: "List recruiter, hiring manager, referral, and networking contacts in your Jobs tracker.",
		InputSchema: mcp.Input(mcp.Fields{
			"companyId":     mcp.Text("Optional company UUID filter.", 36),
			"applicationId": appID,
			"limit":         mcp.Integer(1, 50),
			"offset":        mcp.Integer(0, maxListOffset),
		}),
	}, mcpListContacts)

	add(mcp.Tool{
		Name: "get_contact", Title: "Inspect a contact",
		Description: "Read one contact record from your Jobs tracker.",
		InputSchema: mcp.Input(mcp.Fields{"contactId": contactID}, "contactId"),
	}, mcpGetContact)

	add(mcp.Tool{
		Name: "list_application_timeline", Title: "List application timeline",
		Description: "List chronological stage changes, notes, calls, outreach logs, and reminders for one application.",
		InputSchema: mcp.Input(mcp.Fields{"applicationId": appID}, "applicationId"),
	}, mcpListApplicationTimeline)

	add(mcp.Tool{
		Name: "list_application_reminders", Title: "List application reminders",
		Description: "List follow-up reminders scheduled for one application.",
		InputSchema: mcp.Input(mcp.Fields{"applicationId": appID}, "applicationId"),
	}, mcpListApplicationReminders)

	// --- Write tools ---
	add(mcp.Tool{
		Name: "create_application", Title: "Add an external job application", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: false, OpenWorld: false},
		Description: "Track a job you found or applied to outside LinearBits (checks for duplicates first). Confirm details before calling.",
		InputSchema: mcp.Input(mcp.Fields{
			"title":          mcp.Text("Job title.", maxTitleLen),
			"company":        mcp.Text("Company name.", maxTitleLen),
			"location":       mcp.OptionalText("Location text.", maxShortFieldLen),
			"url":            mcp.OptionalText("Posting or application URL (http/https).", 1000),
			"status":         mcp.Choice(statuses...),
			"appliedAt":      mcp.OptionalText("Optional past application date (RFC3339 or YYYY-MM-DD).", 40),
			"notes":          mcp.OptionalText("Tracker notes.", 4000),
			"description":    mcp.OptionalText("Optional posting excerpt or description.", 8000),
			"employmentType": mcp.Choice(empTypes...),
			"contractType":   mcp.Choice(contractTypes...),
			"workMode":       mcp.Choice(workModes...),
			"compMin":        mcp.Integer(0, maxSalaryValue),
			"compMax":        mcp.Integer(0, maxSalaryValue),
			"compCurrency":   mcp.OptionalText("3-letter currency code (e.g. USD).", 3),
			"compUnit":       mcp.Choice(compUnits...),
			"priority":       mcp.Choice(priorities...),
			"leadSource":     mcp.Choice(leadSources...),
			"tags":           mcp.Array("Optional short tags.", mcp.Text("Tag text.", maxLeadTagLen), 0, maxLeadTags),
			"nextFollowUpAt": mcp.OptionalText("Optional follow-up date (RFC3339 or YYYY-MM-DD).", 40),
			"nextAction":     mcp.OptionalText("Next action summary.", maxNextActionLen),
			"separate":       mcp.Bool("Set true only to add a separate opening when the same company+title already exists."),
		}, "title", "company"),
	}, mcpCreateApplication)

	add(mcp.Tool{
		Name: "update_application", Title: "Update a tracked application", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: true, OpenWorld: false},
		Description: "Update an application's stage/status, notes, priority, compensation, tags, next action, follow-up date, or snooze. Pass empty string to clear nextFollowUpAt or snoozedUntil. Confirm details before calling.",
		InputSchema: mcp.Input(mcp.Fields{
			"applicationId":     appID,
			"status":            mcp.Choice(statuses...),
			"notes":             mcp.OptionalText("Replacement notes (max 4000 chars).", 4000),
			"employmentType":    mcp.Choice(empTypes...),
			"contractType":      mcp.Choice(contractTypes...),
			"workMode":          mcp.Choice(workModes...),
			"compMin":           mcp.Integer(0, maxSalaryValue),
			"compMax":           mcp.Integer(0, maxSalaryValue),
			"compCurrency":      mcp.OptionalText("3-letter currency code (e.g. USD) or empty string to clear.", 3),
			"compUnit":          mcp.Choice(compUnits...),
			"priority":          mcp.Choice(priorities...),
			"leadSource":        mcp.Choice(leadSources...),
			"tags":              mcp.Array("Replacement tags.", mcp.Text("Tag text.", maxLeadTagLen), 0, maxLeadTags),
			"nextFollowUpAt":    mcp.OptionalText("RFC3339 or YYYY-MM-DD, or empty string to clear.", 40),
			"nextAction":        mcp.OptionalText("Next action summary.", maxNextActionLen),
			"snoozedUntil":      mcp.OptionalText("RFC3339 or YYYY-MM-DD, or empty string to clear.", 40),
			"expectedUpdatedAt": mcp.OptionalText("Optional RFC3339 updatedAt token for optimistic concurrency.", 40),
		}, "applicationId"),
	}, mcpUpdateApplication)

	add(mcp.Tool{
		Name: "log_follow_up", Title: "Log external follow-up or update cadence", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: false, OpenWorld: false},
		Description: "Record an outside follow-up you already sent (email, LinkedIn, call, meeting, other), mark a follow-up done, or snooze it. Never sends emails. When both applicationId and contactId are passed, targetType chooses which cadence updates (default: application) and the other ID links the touch. Confirm before calling.",
		InputSchema: mcp.Input(mcp.Fields{
			"action":        mcp.Choice("log_outreach", "done", "snooze"),
			"targetType":    mcp.Choice("application", "contact"),
			"applicationId": appID,
			"contactId":     contactID,
			"channel":       mcp.Choice(channels...),
			"note":          mcp.OptionalText("Summary of the outreach or follow-up.", 1000),
			"followUpDays":  mcp.Integer(0, 90),
			"snoozeDays":    mcp.Integer(1, 60),
		}, "action"),
	}, mcpLogFollowUp)

	add(mcp.Tool{
		Name: "create_contact", Title: "Add a job-search contact", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: false, OpenWorld: false},
		Description: "Add a recruiter, hiring manager, referral, or networking contact (dedupes by email or LinkedIn URL). Confirm before calling.",
		InputSchema: mcp.Input(mcp.Fields{
			"fullName":       mcp.Text("Contact's full name.", maxTitleLen),
			"companyId":      mcp.OptionalText("Optional company UUID.", 36),
			"companyName":    mcp.OptionalText("Company name.", maxTitleLen),
			"role":           mcp.OptionalText("Job title or role.", maxTitleLen),
			"email":          mcp.OptionalText("Email address.", maxShortFieldLen),
			"linkedinUrl":    mcp.OptionalText("LinkedIn profile URL (http/https).", maxShortFieldLen),
			"relationship":   mcp.Choice(relationships...),
			"notes":          mcp.OptionalText("Notes.", 4000),
			"leadStatus":     mcp.Choice(leadStatuses...),
			"nextFollowUpAt": mcp.OptionalText("RFC3339 or YYYY-MM-DD.", 40),
			"tags":           mcp.Array("Optional short tags.", mcp.Text("Tag text.", maxLeadTagLen), 0, maxLeadTags),
		}, "fullName"),
	}, mcpCreateContact)

	add(mcp.Tool{
		Name: "update_contact", Title: "Update a job-search contact", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: true, OpenWorld: false},
		Description: "Update an existing contact in your Jobs tracker. Omitted fields remain unchanged; empty strings clear optional text/date fields.",
		InputSchema: mcp.Input(mcp.Fields{
			"contactId":      contactID,
			"fullName":       mcp.Text("Updated full name.", maxTitleLen),
			"companyId":      mcp.OptionalText("Company UUID or empty string to clear.", 36),
			"companyName":    mcp.OptionalText("Company name.", maxTitleLen),
			"role":           mcp.OptionalText("Role title.", maxTitleLen),
			"email":          mcp.OptionalText("Email address.", maxShortFieldLen),
			"linkedinUrl":    mcp.OptionalText("LinkedIn URL (http/https) or empty string.", maxShortFieldLen),
			"relationship":   mcp.Choice(relationships...),
			"notes":          mcp.OptionalText("Notes.", 4000),
			"leadStatus":     mcp.Choice(leadStatuses...),
			"nextFollowUpAt": mcp.OptionalText("RFC3339 or YYYY-MM-DD, or empty string to clear.", 40),
			"tags":           mcp.Array("Replacement tags.", mcp.Text("Tag text.", maxLeadTagLen), 0, maxLeadTags),
		}, "contactId"),
	}, mcpUpdateContact)

	add(mcp.Tool{
		Name: "log_contact_touch", Title: "Log a contact interaction", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: false, OpenWorld: false},
		Description: "Log an inbound or outbound touch with a contact (email, LinkedIn, call, meeting, other). Never sends messages.",
		InputSchema: mcp.Input(mcp.Fields{
			"contactId":     contactID,
			"applicationId": appID,
			"channel":       mcp.Choice(channels...),
			"direction":     mcp.Choice("outbound", "inbound"),
			"summary":       mcp.OptionalText("Summary of the interaction.", 2000),
			"followUpAt":    mcp.OptionalText("Optional next follow-up date (RFC3339 or YYYY-MM-DD).", 40),
		}, "contactId"),
	}, mcpLogContactTouch)

	add(mcp.Tool{
		Name: "create_application_timeline_event", Title: "Add an application timeline entry", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: false, OpenWorld: false},
		Description: "Add a note, call, or outreach entry to an application's timeline. Stage changes happen through update_application.",
		InputSchema: mcp.Input(mcp.Fields{
			"applicationId": appID,
			"kind":          mcp.Choice("note", "call", "outreach"),
			"note":          mcp.Text("Entry text (1-2000 chars).", 2000),
		}, "applicationId", "note"),
	}, mcpCreateApplicationTimelineEvent)

	add(mcp.Tool{
		Name: "create_application_reminder", Title: "Schedule an application reminder", Scope: scopeWrite,
		Annotations: mcp.Hints{Destructive: false, Idempotent: false, OpenWorld: false},
		Description: "Create a follow-up reminder on a tracked application.",
		InputSchema: mcp.Input(mcp.Fields{
			"applicationId": appID,
			"note":          mcp.OptionalText("Reminder note (max 1000 chars).", 1000),
			"dueAt":         mcp.OptionalText("Optional due date (RFC3339 or YYYY-MM-DD).", 40),
		}, "applicationId"),
	}, mcpCreateApplicationReminder)
}

func parseMCPTimestamp(raw string) (*time.Time, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return nil, nil
	}
	if ts, err := time.Parse(time.RFC3339, s); err == nil {
		u := ts.UTC()
		return &u, nil
	}
	if ts, err := time.Parse(time.RFC3339Nano, s); err == nil {
		u := ts.UTC()
		return &u, nil
	}
	if ts, err := time.Parse(time.DateOnly, s); err == nil {
		u := time.Date(ts.Year(), ts.Month(), ts.Day(), 9, 0, 0, 0, time.UTC)
		return &u, nil
	}
	return nil, mcpUserError{"Invalid date format. Use RFC3339 or YYYY-MM-DD."}
}

func optStringSlice(args map[string]any, key string) (present bool, out []string) {
	raw, exists := args[key]
	if !exists {
		return false, nil
	}
	arr, ok := raw.([]any)
	if !ok {
		return false, nil
	}
	out = make([]string, 0, len(arr))
	for _, item := range arr {
		if s, ok := item.(string); ok {
			out = append(out, s)
		}
	}
	return true, out
}

func optIntArg(args map[string]any, key string) (present bool, val *int) {
	raw, exists := args[key]
	if !exists {
		return false, nil
	}
	n, ok := raw.(float64)
	if !ok {
		return false, nil
	}
	v := int(n)
	return true, &v
}

func mcpListApplicationTimeline(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.pipelineStore()
	if !ok {
		return nil, mcpUserError{"Application timeline is unavailable."}
	}
	appID := argString(args, "applicationId")
	if _, err := database.ParseUUID(appID); err != nil {
		return nil, mcpUserError{"Give an applicationId from list_applications."}
	}
	events, err := store.ListApplicationEvents(ctx, appID, p.ID)
	if err != nil {
		return nil, err
	}
	if events == nil {
		events = []ApplicationEventDTO{}
	}
	return map[string]any{"events": events}, nil
}

func mcpListApplicationReminders(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.pipelineStore()
	if !ok {
		return nil, mcpUserError{"Reminders are unavailable."}
	}
	appID := argString(args, "applicationId")
	if _, err := database.ParseUUID(appID); err != nil {
		return nil, mcpUserError{"Give an applicationId from list_applications."}
	}
	if lister, ok := store.(applicationReminderLister); ok {
		reminders, err := lister.ListApplicationReminders(ctx, appID, p.ID)
		if err != nil {
			return nil, err
		}
		return map[string]any{"reminders": reminders}, nil
	}
	all, err := store.ListApplicationEvents(ctx, appID, p.ID)
	if err != nil {
		return nil, err
	}
	reminders := make([]ApplicationEventDTO, 0)
	for _, ev := range all {
		if ev.Kind == "reminder" {
			reminders = append(reminders, ev)
		}
	}
	return map[string]any{"reminders": reminders}, nil
}

func mcpCreateApplicationTimelineEvent(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.pipelineStore()
	if !ok {
		return nil, mcpUserError{"Application timeline is unavailable."}
	}
	appID := argString(args, "applicationId")
	if _, err := database.ParseUUID(appID); err != nil {
		return nil, mcpUserError{"Give an applicationId from list_applications."}
	}
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		return nil, err
	}
	if app == nil {
		return nil, mcpUserError{"Application not found."}
	}
	kind := strings.ToLower(argString(args, "kind"))
	switch kind {
	case "", "note":
		kind = "note"
	case "call", "outreach":
	default:
		return nil, mcpUserError{"kind must be note, call, or outreach."}
	}
	note := argString(args, "note")
	if note == "" || utf8.RuneCountInString(note) > 2000 {
		return nil, mcpUserError{"note must be 1-2000 characters."}
	}
	ev, err := store.InsertApplicationEvent(ctx, appID, p.ID, kind, app.Status, app.Status, note, nil)
	if err != nil {
		return nil, err
	}
	return map[string]any{"event": ev}, nil
}

func mcpCreateApplicationReminder(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store, ok := h.pipelineStore()
	if !ok {
		return nil, mcpUserError{"Reminders are unavailable."}
	}
	appID := argString(args, "applicationId")
	if _, err := database.ParseUUID(appID); err != nil {
		return nil, mcpUserError{"Give an applicationId from list_applications."}
	}
	app, err := h.repo.GetApplication(ctx, appID, p.ID)
	if err != nil {
		return nil, err
	}
	if app == nil {
		return nil, mcpUserError{"Application not found."}
	}
	if terminalApplicationStatus(app.Status) {
		return nil, mcpUserError{"Closed applications cannot have new reminders."}
	}
	note := argString(args, "note")
	if note == "" {
		note = "Follow up on application"
	}
	if utf8.RuneCountInString(note) > 1000 {
		return nil, mcpUserError{"note too long."}
	}
	now := time.Now().UTC()
	defaultDue := now.Add(7 * 24 * time.Hour)
	duePtr := &defaultDue
	if raw := argString(args, "dueAt"); raw != "" {
		ts, err := parseMCPTimestamp(raw)
		if err != nil {
			return nil, err
		}
		if ts.After(now.Add(365 * 24 * time.Hour)) {
			return nil, mcpUserError{"dueAt must be within 365 days."}
		}
		duePtr = ts
	}
	ev, err := store.InsertApplicationEvent(ctx, appID, p.ID, "reminder", app.Status, app.Status, note, duePtr)
	if err != nil {
		return nil, err
	}
	return map[string]any{"reminder": ev}, nil
}
