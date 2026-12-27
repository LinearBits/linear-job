package jobs

import (
	"errors"
	"time"
)

const (
	EmailApplyReady          = "ready"
	EmailApplyFinalize       = "finalize"
	EmailApplyBusy           = "busy"
	EmailApplyCompleted      = "completed"
	EmailApplyAlreadyApplied = "already_applied"
	EmailApplyOutOfCredits   = "out_of_credits"
	EmailApplyNeedsReview    = "needs_review"

	EmailApplyConfirmedSent    = "confirmed_sent"
	EmailApplyConfirmedNotSent = "confirmed_not_sent"
)

var (
	ErrEmailApplyResolutionNotFound  = errors.New("email apply operation not found")
	ErrEmailApplyResolutionForbidden = errors.New("email apply operation is not owned by this profile")
	ErrEmailApplyResolutionConflict  = errors.New("email apply operation is not awaiting review")
)

type EmailApplyPrepare struct {
	ApplicationID         string
	ProfileID             string
	JobID                 string
	FromAddress           string
	ToAddress             string
	Subject               string
	BodyText              string
	BodyHTML              string
	AttachmentFilename    string
	AttachmentContentType string
	AttachmentContent     []byte
	JobTitle              string
	JobCompany            string
	// RunID is the AI Apply run this email belongs to, when a queued one sends
	// it; the delivery starts only while that run is still running.
	RunID string
}

type EmailApplyOperation struct {
	ID                    string
	ApplicationID         string
	ProfileID             string
	JobID                 string
	State                 string
	IdempotencyKey        string
	FromAddress           string
	ToAddress             string
	Subject               string
	BodyText              string
	BodyHTML              string
	AttachmentFilename    string
	AttachmentContentType string
	AttachmentContent     []byte
	JobTitle              string
	JobCompany            string
	Attempts              int
	LeaseToken            string
	ProviderID            string
	LastError             string
	CreatedAt             time.Time
}

type EmailApplyPrepareResult struct {
	Disposition string
	Balance     int
	Operation   *EmailApplyOperation
}

type EmailApplyReview struct {
	ID            string    `json:"id"`
	ApplicationID string    `json:"applicationId"`
	JobTitle      string    `json:"jobTitle"`
	JobCompany    string    `json:"jobCompany"`
	ToAddress     string    `json:"toAddress"`
	Kind          string    `json:"kind"`
	CreatedAt     time.Time `json:"createdAt"`
}

type EmailApplyResolutionInput struct {
	OperationID  string
	ActorID      string
	ActorIsAdmin bool
	Resolution   string
	ProviderID   string
	Note         string
}

type EmailApplyResolutionResult struct {
	OperationID      string `json:"operationId"`
	ApplicationID    string `json:"applicationId"`
	ProfileID        string `json:"profileId,omitempty"`
	Resolution       string `json:"resolution"`
	ProviderID       string `json:"providerId,omitempty"`
	ApplicationState string `json:"applicationState"`
	Balance          int    `json:"creditsBalance"`
	AlreadyResolved  bool   `json:"alreadyResolved"`
}
