package jobs

import (
	"context"
	"time"
)

// ApplicationEventDTO represents a timeline stage change, note, or reminder.
type ApplicationEventDTO struct {
	ID            string     `json:"id"`
	ApplicationID string     `json:"applicationId"`
	Kind          string     `json:"kind"` // stage_change | note | call | reminder
	FromStatus    string     `json:"fromStatus,omitempty"`
	ToStatus      string     `json:"toStatus,omitempty"`
	Note          string     `json:"note"`
	DueAt         *time.Time `json:"dueAt,omitempty"`
	CompletedAt   *time.Time `json:"completedAt,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
}

// DueReminderDTO includes joined application context for pipeline nudges.
type DueReminderDTO struct {
	ID                string     `json:"id"`
	ApplicationID     string     `json:"applicationId"`
	Note              string     `json:"note"`
	DueAt             *time.Time `json:"dueAt,omitempty"`
	CreatedAt         time.Time  `json:"createdAt"`
	JobTitle          string     `json:"jobTitle"`
	JobCompany        string     `json:"jobCompany"`
	ApplicationStatus string     `json:"applicationStatus"`
}

// StaleApplicationNudgeDTO flags applications waiting on follow-up.
type StaleApplicationNudgeDTO struct {
	ApplicationID string    `json:"applicationId"`
	JobTitle      string    `json:"jobTitle"`
	JobCompany    string    `json:"jobCompany"`
	Status        string    `json:"status"`
	DaysInStage   int       `json:"daysInStage"`
	StageSince    time.Time `json:"stageSince"`
	UpdatedAt     time.Time `json:"updatedAt"`
	SuggestedNote string    `json:"suggestedNote"`
}

type featurePipelineStore interface {
	InsertApplicationEvent(ctx context.Context, applicationID, profileID, kind, fromStatus, toStatus, note string, dueAt *time.Time) (ApplicationEventDTO, error)
	ListApplicationEvents(ctx context.Context, applicationID, profileID string) ([]ApplicationEventDTO, error)
	CompleteApplicationReminder(ctx context.Context, id, profileID string) (bool, error)
	ListDueApplicationReminders(ctx context.Context, profileID string) ([]DueReminderDTO, error)
	ListStaleApplications(ctx context.Context, profileID string) ([]StaleApplicationNudgeDTO, error)
}

func (h *Handler) pipelineStore() (featurePipelineStore, bool) {
	if s := h.storesView().featurePipelineStore; s != nil {
		return s, true
	}
	return nil, false
}
