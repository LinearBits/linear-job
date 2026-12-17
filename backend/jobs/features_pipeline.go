package jobs

import (
	"context"
	"time"
)

// CompBenchmarkDTO holds compensation benchmark percentiles (used by the Offer
// & Comp Lab and negotiation plans; populated from static official benchmarks
// or user-supplied figures rather than crawled job postings).
type CompBenchmarkDTO struct {
	RoleCategory      string `json:"roleCategory,omitempty"`
	Country           string `json:"country,omitempty"`
	Seniority         string `json:"seniority,omitempty"`
	Currency          string `json:"currency"`
	SampleSize        int    `json:"sampleSize"`
	Min               int    `json:"min"`
	P25               int    `json:"p25"`
	P50               int    `json:"p50"`
	P75               int    `json:"p75"`
	P90               int    `json:"p90"`
	Max               int    `json:"max"`
	OfferedAnnual     int    `json:"offeredAnnual,omitempty"`
	OfferedPercentile *int   `json:"offeredPercentile,omitempty"`
}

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

type salaryBenchmarkStore interface {
	QuerySalaryBenchmarks(ctx context.Context, roleCategory, country, seniority, currency string, offered int) (CompBenchmarkDTO, error)
}

type featurePipelineStore interface {
	InsertApplicationEvent(ctx context.Context, applicationID, profileID, kind, fromStatus, toStatus, note string, dueAt *time.Time) (ApplicationEventDTO, error)
	ListApplicationEvents(ctx context.Context, applicationID, profileID string) ([]ApplicationEventDTO, error)
	CompleteApplicationReminder(ctx context.Context, id, profileID string) (bool, error)
	ListDueApplicationReminders(ctx context.Context, profileID string) ([]DueReminderDTO, error)
	ListStaleApplications(ctx context.Context, profileID string) ([]StaleApplicationNudgeDTO, error)
}

func (h *Handler) pipelineStore() (featurePipelineStore, bool) {
	if s, ok := h.repo.(featurePipelineStore); ok {
		return s, true
	}
	return nil, false
}

// QuerySalaryBenchmarks returns an empty benchmark struct now that crawled
// salary aggregations are retired in favor of static official CDN benchmarks.
func (r *Repository) QuerySalaryBenchmarks(_ context.Context, roleCategory, country, seniority, currency string, offered int) (CompBenchmarkDTO, error) {
	return CompBenchmarkDTO{
		RoleCategory:  roleCategory,
		Country:       country,
		Seniority:     seniority,
		Currency:      currency,
		OfferedAnnual: offered,
	}, nil
}
