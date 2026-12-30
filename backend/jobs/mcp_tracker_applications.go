package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
	"github.com/LinearBits/linear-bits/shared/pgtext"
	"github.com/google/uuid"

	database "github.com/LinearBits/linear-job/internal/jobdb"
)

func mcpCreateApplication(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	store := h.storesView().manualApplicationStore
	ok := store != nil
	if !ok {
		return nil, mcpUserError{"Application tracker is unavailable."}
	}
	title := clampLen(strings.TrimSpace(pgtext.Text(argString(args, "title"))), maxTitleLen)
	company := clampLen(strings.TrimSpace(pgtext.Text(argString(args, "company"))), maxTitleLen)
	if title == "" || company == "" {
		return nil, mcpUserError{"title and company are required."}
	}
	status := strings.ToLower(argString(args, "status"))
	if status == "" {
		status = "saved"
	}
	if !applicationStatuses[status] || status == "tentative" {
		return nil, mcpUserError{"Invalid status."}
	}
	var appliedAt *time.Time
	if raw := argString(args, "appliedAt"); raw != "" {
		ts, err := parseMCPTimestamp(raw)
		if err != nil {
			return nil, err
		}
		if ts != nil && !plausiblePastDate(*ts) {
			return nil, mcpUserError{"appliedAt must be a past date."}
		}
		appliedAt = ts
	}
	var nextFollowUpAt *time.Time
	if raw := argString(args, "nextFollowUpAt"); raw != "" {
		ts, err := parseMCPTimestamp(raw)
		if err != nil {
			return nil, err
		}
		nextFollowUpAt = ts
	}
	cleanURL := ""
	if rawURL := argString(args, "url"); rawURL != "" {
		norm, uerr := canonicalizeExtensionURL(rawURL)
		if uerr != nil {
			return nil, mcpUserError{"Invalid url: provide a valid http or https URL."}
		}
		cleanURL = norm
	}
	_, compMin := optIntArg(args, "compMin")
	_, compMax := optIntArg(args, "compMax")
	if compMin != nil && compMax != nil && *compMin > *compMax {
		return nil, mcpUserError{"compMin cannot exceed compMax."}
	}
	compCurrency := strings.ToUpper(argString(args, "compCurrency"))
	if compCurrency != "" && !payCurrencies[compCurrency] {
		return nil, mcpUserError{"Invalid compCurrency."}
	}
	_, tags := optStringSlice(args, "tags")
	empType := normalizeLeadEnum(argString(args, "employmentType"))
	contractType := normalizeLeadEnum(argString(args, "contractType"))
	workMode := normalizeLeadEnum(argString(args, "workMode"))
	if empType == "" && contractType != "" {
		empType = "contract"
	}
	priority := normalizeLeadEnum(argString(args, "priority"))
	if !applicationPriorities[priority] {
		priority = "medium"
	}
	in := ManualApplicationInput{
		Title:          title,
		Company:        company,
		Location:       clampLen(strings.TrimSpace(pgtext.Text(argString(args, "location"))), maxShortFieldLen),
		URL:            cleanURL,
		Status:         status,
		Notes:          clampLen(strings.TrimSpace(pgtext.Text(argString(args, "notes"))), maxCoverLetterLen),
		Description:    clampLen(strings.TrimSpace(pgtext.Text(argString(args, "description"))), aiApplyDescriptionLimit),
		EmploymentType: empType,
		ContractType:   contractType,
		WorkMode:       workMode,
		CompMin:        compMin,
		CompMax:        compMax,
		CompCurrency:   compCurrency,
		CompUnit:       normalizeLeadEnum(argString(args, "compUnit")),
		Priority:       priority,
		LeadSource:     normalizeLeadEnum(argString(args, "leadSource")),
		Tags:           normalizeLeadTags(tags),
		NextFollowUpAt: nextFollowUpAt,
		NextAction:     clampLen(strings.TrimSpace(pgtext.Text(argString(args, "nextAction"))), maxNextActionLen),
		AppliedAt:      appliedAt,
	}
	separate, _ := args["separate"].(bool)
	if finder := h.storesView().trackedJobFinder; finder != nil {
		lookup := ExtensionCaptureLookup{SourceURL: in.URL, CanonicalURL: in.URL}
		lookup.describe(in.Title, in.Company, in.Location)
		record, err := finder.FindExtensionCapture(ctx, p.ID, lookup)
		if err != nil {
			return nil, err
		}
		if record != nil && !(separate && record.MatchedBy == matchedBySameJob) {
			existing, err := h.repo.GetApplication(ctx, record.ApplicationID, p.ID)
			if err != nil {
				return nil, err
			}
			if existing != nil {
				return map[string]any{
					"created":          false,
					"duplicate":        true,
					"canAddSeparately": record.MatchedBy == matchedBySameJob,
					"message":          "This job is already in your pipeline.",
					"application":      appBrief(*existing),
				}, nil
			}
		}
	}
	undoDailyJob, err := h.takeDailyJob(ctx, p, "job-add:"+uuid.NewString())
	if err != nil {
		var limit *dailyJobLimitError
		if errors.As(err, &limit) {
			return nil, mcpUserError{limit.msg}
		}
		return nil, err
	}
	app, err := store.CreateManualApplication(ctx, p.ID, in)
	if err != nil || app == nil {
		undoDailyJob()
	}
	if database.IsUniqueViolation(err) {
		return nil, mcpUserError{"This posting is already on your tracker."}
	}
	if err != nil {
		return nil, err
	}
	if app == nil {
		return nil, mcpUserError{"Application could not be created."}
	}
	h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
	h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", "", app.Status, trackedStageNote(app.Status))
	return map[string]any{"created": true, "application": appBrief(*app)}, nil
}

func mcpUpdateApplication(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	if h.repo == nil {
		return nil, mcpUserError{"Application tracker is unavailable."}
	}
	id := argString(args, "applicationId")
	if _, err := database.ParseUUID(id); err != nil {
		return nil, mcpUserError{"Give an applicationId from list_applications."}
	}
	upd := ApplicationUpdate{}
	if _, ok := args["status"]; ok {
		s := strings.ToLower(argString(args, "status"))
		if !applicationStatuses[s] || s == "tentative" {
			return nil, mcpUserError{"Invalid status."}
		}
		upd.Status = &s
	}
	if _, ok := args["notes"]; ok {
		raw, _ := args["notes"].(string)
		clamped := clampLen(raw, maxCoverLetterLen)
		upd.Notes = &clamped
	}
	setOptEnum := func(key string, allowed map[string]bool, dst **string) error {
		if _, ok := args[key]; !ok {
			return nil
		}
		v := normalizeLeadEnum(argString(args, key))
		if !allowed[v] {
			return mcpUserError{"Invalid " + key + "."}
		}
		*dst = &v
		return nil
	}
	if err := setOptEnum("employmentType", applicationEmploymentTypes, &upd.EmploymentType); err != nil {
		return nil, err
	}
	if err := setOptEnum("contractType", applicationContractTypes, &upd.ContractType); err != nil {
		return nil, err
	}
	if err := setOptEnum("workMode", applicationWorkModes, &upd.WorkMode); err != nil {
		return nil, err
	}
	if err := setOptEnum("compUnit", applicationCompUnits, &upd.CompUnit); err != nil {
		return nil, err
	}
	if err := setOptEnum("priority", applicationPriorities, &upd.Priority); err != nil {
		return nil, err
	}
	if err := setOptEnum("leadSource", applicationLeadSources, &upd.LeadSource); err != nil {
		return nil, err
	}
	if present, val := optIntArg(args, "compMin"); present {
		upd.SetCompMin, upd.CompMin = true, val
	}
	if present, val := optIntArg(args, "compMax"); present {
		upd.SetCompMax, upd.CompMax = true, val
	}
	if upd.CompMin != nil && upd.CompMax != nil && *upd.CompMin > *upd.CompMax {
		return nil, mcpUserError{"compMin cannot exceed compMax."}
	}
	if _, ok := args["compCurrency"]; ok {
		cur := strings.ToUpper(argString(args, "compCurrency"))
		if cur != "" && !payCurrencies[cur] {
			return nil, mcpUserError{"Invalid compCurrency."}
		}
		upd.CompCurrency = &cur
	}
	if present, tags := optStringSlice(args, "tags"); present {
		upd.SetTags = true
		upd.Tags = normalizeLeadTags(tags)
	}
	if _, ok := args["nextFollowUpAt"]; ok {
		ts, err := parseMCPTimestamp(argString(args, "nextFollowUpAt"))
		if err != nil {
			return nil, err
		}
		upd.SetNextFollowUpAt, upd.NextFollowUpAt = true, ts
	}
	if _, ok := args["nextAction"]; ok {
		v := clampLen(strings.TrimSpace(pgtext.Text(argString(args, "nextAction"))), maxNextActionLen)
		upd.NextAction = &v
	}
	if _, ok := args["snoozedUntil"]; ok {
		ts, err := parseMCPTimestamp(argString(args, "snoozedUntil"))
		if err != nil {
			return nil, err
		}
		upd.SetSnoozedUntil, upd.SnoozedUntil = true, ts
	}
	if raw := argString(args, "expectedUpdatedAt"); raw != "" {
		ts, err := parseMCPTimestamp(raw)
		if err != nil {
			return nil, err
		}
		upd.ExpectedUpdatedAt = ts
	}

	prevStatus := ""
	if upd.Status != nil {
		prev, err := h.repo.GetApplication(ctx, id, p.ID)
		if err != nil {
			return nil, err
		}
		if prev == nil {
			return nil, mcpUserError{"Application not found."}
		}
		if prev.Status == "tentative" {
			return nil, mcpUserError{"Review the forwarded application in the Jobs UI before changing its stage."}
		}
		if startsApplying(prev.Status, *upd.Status) {
			if err := h.takeDailyApplyFor(ctx, p.ID, prev); err != nil {
				var limit *dailyJobLimitError
				if errors.As(err, &limit) {
					return nil, mcpUserError{limit.msg}
				}
				return nil, err
			}
		}
		prevStatus = prev.Status
	}

	app, err := h.repo.UpdateApplication(ctx, id, p.ID, upd)
	if errors.Is(err, errApplicationVersionConflict) {
		return nil, mcpUserError{applicationConflictMessage}
	}
	if errors.Is(err, errApplicationResumeSelection) {
		return nil, mcpUserError{err.Error()}
	}
	if err != nil {
		return nil, err
	}
	if app == nil {
		return nil, mcpUserError{"Application not found."}
	}
	if from := lockedPreviousStatus(app, prevStatus); upd.Status != nil && from != app.Status {
		h.recordApplicationStageEvent(ctx, app.ID, p.ID, "stage_change", from, app.Status, movedStageNote(app.Status))
	}
	h.publishApplication(p.ID, app, ApplicationChangeSourceWeb)
	out := appBrief(*app)
	out["notes"] = app.Notes
	out["priority"] = app.Priority
	out["nextAction"] = app.NextAction
	out["updatedAt"] = app.UpdatedAt.Format(time.RFC3339)
	return map[string]any{"application": out}, nil
}

func mcpLogFollowUp(ctx context.Context, h *Handler, p *jobcontract.Profile, args map[string]any) (any, error) {
	action := strings.ToLower(argString(args, "action"))
	appID := argString(args, "applicationId")
	contactID := argString(args, "contactId")
	if appID != "" {
		if _, err := database.ParseUUID(appID); err != nil {
			return nil, mcpUserError{"Invalid applicationId."}
		}
	}
	if contactID != "" {
		if _, err := database.ParseUUID(contactID); err != nil {
			return nil, mcpUserError{"Invalid contactId."}
		}
	}
	targetType := strings.ToLower(argString(args, "targetType"))
	if targetType == "" {
		if appID != "" {
			targetType = "application"
		} else if contactID != "" {
			targetType = "contact"
		}
	}
	touchApp := appID != "" && targetType != "contact"
	touchContact := contactID != "" && targetType != "application"
	if !touchApp && !touchContact {
		return nil, mcpUserError{"Provide applicationId or contactId."}
	}
	now := time.Now().UTC()
	followUpDays := argInt(args, "followUpDays", 0, 0, 90)
	switch action {
	case "snooze":
		days := argInt(args, "snoozeDays", 3, 1, 60)
		until := now.Add(time.Duration(days) * 24 * time.Hour)
		if touchApp {
			updated, err := h.repo.UpdateApplication(ctx, appID, p.ID, ApplicationUpdate{SetSnoozedUntil: true, SnoozedUntil: &until})
			if err != nil {
				return nil, err
			}
			if updated == nil {
				return nil, mcpUserError{"Application not found."}
			}
			h.publishApplication(p.ID, updated, ApplicationChangeSourceWeb)
			return map[string]any{"ok": true, "snoozedUntil": until, "application": appBrief(*updated)}, nil
		}
		if err := h.updateContactFollowUp(ctx, ContactTouchInput{ProfileID: p.ID, ContactID: contactID, FollowUpAt: &until}, now); err != nil {
			if errors.Is(err, errContactMissing) {
				return nil, mcpUserError{"Contact not found."}
			}
			return nil, err
		}
		return map[string]any{"ok": true, "snoozedUntil": until}, nil

	case "done":
		nextAt := followUpAfter(now, followUpDays, 0)
		note := clampLen(strings.TrimSpace(pgtext.Text(argString(args, "note"))), 240)
		if note == "" {
			note = "Marked follow-up complete"
		}
		if touchApp {
			if err := h.finishApplicationFollowUp(ctx, p.ID, appID, nextAt, note, false, nil); err != nil {
				if errors.Is(err, errFollowUpApplicationMissing) {
					return nil, mcpUserError{"Application not found."}
				}
				return nil, err
			}
		}
		if touchContact {
			if err := h.updateContactFollowUp(ctx, ContactTouchInput{ProfileID: p.ID, ContactID: contactID, FollowUpAt: nextAt}, now); err != nil {
				if errors.Is(err, errContactMissing) {
					return nil, mcpUserError{"Contact not found."}
				}
				return nil, err
			}
		}
		return map[string]any{"ok": true, "nextFollowUpAt": nextAt}, nil

	case "log_outreach":
		ch := strings.ToLower(argString(args, "channel"))
		if !touchChannels[ch] {
			ch = "email"
		}
		summary := clampLen(strings.TrimSpace(pgtext.Text(argString(args, "note"))), 1000)
		if summary == "" {
			summary = "Sent follow-up outreach"
		}
		nextAt := followUpAfter(now, followUpDays, 0)
		if touchApp {
			note := fmt.Sprintf("Outreach (%s): %s", ch, clampLen(summary, 200))
			if err := h.finishApplicationFollowUp(ctx, p.ID, appID, nextAt, note, true, nil); err != nil {
				if errors.Is(err, errFollowUpApplicationMissing) {
					return nil, mcpUserError{"Application not found."}
				}
				return nil, err
			}
		}
		if touchContact {
			if err := h.updateContactFollowUp(ctx, ContactTouchInput{
				ProfileID: p.ID, ContactID: contactID, ApplicationID: appID,
				Channel: ch, Direction: "outbound", Summary: summary, FollowUpAt: nextAt,
			}, now); err != nil {
				if errors.Is(err, errContactMissing) {
					return nil, mcpUserError{"Contact not found."}
				}
				return nil, err
			}
		}
		return map[string]any{"ok": true, "channel": ch, "nextFollowUpAt": nextAt}, nil

	default:
		return nil, mcpUserError{"action must be log_outreach, done, or snooze."}
	}
}
