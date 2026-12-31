package jobs

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/pgtext"
)

var (
	errFollowUpTargetInvalid = errors.New("invalid follow-up target")
	errFollowUpTargetMissing = errors.New("applicationId or contactId required")
	errFollowUpClosed        = errors.New("reopen the application before snoozing a follow-up")
)

type followUpTarget struct {
	kind, applicationID, contactID string
}

func resolveFollowUpTarget(kind, applicationID, contactID string) (followUpTarget, error) {
	kind = strings.ToLower(strings.TrimSpace(kind))
	switch kind {
	case "":
		if applicationID != "" {
			kind = "application"
		} else if contactID != "" {
			kind = "contact"
		}
	case "application", "contact":
	default:
		return followUpTarget{}, errFollowUpTargetInvalid
	}
	return followUpTarget{kind: kind, applicationID: applicationID, contactID: contactID}, nil
}

func (t followUpTarget) application() bool { return t.kind == "application" && t.applicationID != "" }
func (t followUpTarget) contact() bool     { return t.kind == "contact" && t.contactID != "" }

func (h *Handler) snoozeQueuedFollowUp(ctx context.Context, writer applicationWriter, target followUpTarget, until time.Time, now time.Time) (*Application, error) {
	switch {
	case target.application():
		store := h.storesView().applicationFollowUpWriter
		if store == nil {
			return nil, errors.New("application follow-ups unavailable")
		}
		app, err := store.SnoozeApplicationFollowUp(ctx, writer.ProfileID, target.applicationID, until)
		if err != nil {
			return nil, err
		}
		if app == nil {
			return nil, errFollowUpApplicationMissing
		}
		h.publishApplication(writer.ProfileID, app, writer.Source)
		return app, nil
	case target.contact():
		return nil, h.updateContactFollowUp(ctx, ContactTouchInput{
			ProfileID: writer.ProfileID, ContactID: target.contactID, FollowUpAt: &until,
		}, now)
	default:
		return nil, errFollowUpTargetMissing
	}
}

type queuedFollowUpCompletion struct {
	note, channel string
	outreach      bool
	nextAt, dueAt *time.Time
}

func (h *Handler) completeQueuedFollowUp(ctx context.Context, writer applicationWriter, target followUpTarget, in queuedFollowUpCompletion, now time.Time) (string, error) {
	touch := ContactTouchInput{ProfileID: writer.ProfileID, ContactID: target.contactID, FollowUpAt: in.nextAt}
	note := strings.TrimSpace(pgtext.Text(in.note))
	if in.outreach {
		touch.ApplicationID = target.applicationID
		touch.Channel = strings.ToLower(strings.TrimSpace(in.channel))
		if !touchChannels[touch.Channel] {
			touch.Channel = "email"
		}
		touch.Direction = "outbound"
		touch.Summary = clampLen(firstNonBlank(note, "Sent follow-up outreach"), 1000)
		note = fmt.Sprintf("Outreach (%s): %s", touch.Channel, clampLen(touch.Summary, 200))
	} else {
		note = clampLen(firstNonBlank(note, "Marked follow-up complete"), 240)
	}
	switch {
	case target.application():
		if err := h.finishApplicationFollowUp(ctx, writer.ProfileID, target.applicationID, in.nextAt, note, in.outreach, in.dueAt); err != nil {
			return "", err
		}
		h.PublishApplicationChange(ctx, writer.ProfileID, target.applicationID, writer.Source)
	case target.contact():
		if err := h.updateContactFollowUp(ctx, touch, now); err != nil {
			return "", err
		}
	default:
		return "", errFollowUpTargetMissing
	}
	return touch.Channel, nil
}
