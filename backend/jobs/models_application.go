package jobs

import (
	"encoding/json"
	"time"
)

// Stats is the snapshot count response.
type Stats struct {
	NewToday     int `json:"newToday"`
	UpdatedToday int `json:"updatedToday"`
	ActiveTotal  int `json:"activeTotal"`
	HighGhost    int `json:"highGhost"`
}

// Application is a per-profile pipeline entry for a tracked job.
// JobTitle/JobCompany are snapshots taken at create; Job is the live join.
type Application struct {
	// previousStatus is the stage an update moved the application from, read
	// under the row lock; empty when the update did not touch the stage.
	previousStatus      string
	CaptureSource       string          `json:"captureSource,omitempty"`
	ForwardedEmail      json.RawMessage `json:"forwardedEmail,omitempty"`
	PipelineActivityAt  *time.Time      `json:"pipelineActivityAt,omitempty"`
	HistoryReason       string          `json:"historyReason,omitempty"`
	ID                  string          `json:"id"`
	JobID               string          `json:"jobId"`
	Status              string          `json:"status"`
	Notes               string          `json:"notes"`
	ResumeID            *string         `json:"resumeId"`
	ResumeVariantID     *string         `json:"resumeVariantId"`
	SubmittedRunID      string          `json:"submittedRunId,omitempty"`
	CoverLetterID       *string         `json:"coverLetterId"`
	KitReady            bool            `json:"kitReady"`
	ApplyMethod         string          `json:"applyMethod"`
	AnswersSnapshot     json.RawMessage `json:"answersSnapshot,omitempty"`
	SourceURL           string          `json:"sourceUrl,omitempty"`
	CanonicalURL        string          `json:"canonicalUrl,omitempty"`
	ATSProvider         string          `json:"atsProvider,omitempty"`
	ExternalJobID       string          `json:"externalJobId,omitempty"`
	CapturedLocation    string          `json:"capturedLocation,omitempty"`
	CapturedDescription string          `json:"capturedDescription,omitempty"`
	JobTitle            string          `json:"jobTitle"`
	JobCompany          string          `json:"jobCompany"`
	Job                 *JobSummary     `json:"job"`
	EmploymentType      string          `json:"employmentType,omitempty"`
	ContractType        string          `json:"contractType,omitempty"`
	WorkMode            string          `json:"workMode,omitempty"`
	CompMin             *int            `json:"compMin,omitempty"`
	CompMax             *int            `json:"compMax,omitempty"`
	CompCurrency        string          `json:"compCurrency,omitempty"`
	CompUnit            string          `json:"compUnit,omitempty"`
	Priority            string          `json:"priority,omitempty"`
	LeadSource          string          `json:"leadSource,omitempty"`
	Tags                []string        `json:"tags,omitempty"`
	NextFollowUpAt      *time.Time      `json:"nextFollowUpAt,omitempty"`
	NextAction          string          `json:"nextAction,omitempty"`
	SnoozedUntil        *time.Time      `json:"snoozedUntil,omitempty"`
	AppliedAt           *time.Time      `json:"appliedAt"`
	CreatedAt           time.Time       `json:"createdAt"`
	UpdatedAt           time.Time       `json:"updatedAt"`

	// CompanyWebsite, ApplyURL and PostedAt come from the capture, or from the
	// live job when the capture has none. Fit is nil when there is no résumé or
	// job description to compare.
	CompanyWebsite string          `json:"companyWebsite,omitempty"`
	ApplyURL       string          `json:"applyUrl,omitempty"`
	PostedAt       *time.Time      `json:"postedAt,omitempty"`
	Fit            *ApplicationFit `json:"fit,omitempty"`
	// SeenOn lists the other websites this job was found on; SourceURL is the first.
	SeenOn         []JobSighting `json:"seenOn,omitempty"`
	jobDescription string

	// DetailOmitted marks a `view=summary` row whose captured posting or saved
	// answers were left out; read the single application for them.
	DetailOmitted bool `json:"detailOmitted,omitempty"`
}

// Notification is one inbox entry.
type Notification struct {
	ID            int64      `json:"id"`
	Kind          string     `json:"kind"`
	Title         string     `json:"title"`
	Body          string     `json:"body"`
	JobID         *string    `json:"jobId,omitempty"`
	ApplicationID *string    `json:"applicationId,omitempty"`
	ReadAt        *time.Time `json:"readAt,omitempty"`
	CreatedAt     time.Time  `json:"createdAt"`
}

type NotificationsPage struct {
	Notifications []Notification `json:"notifications"`
	Unread        int            `json:"unread"`
	UnreadUpdates int            `json:"unreadUpdates"`
	HasMore       bool           `json:"hasMore"`
	Limit         int            `json:"limit"`
	Offset        int            `json:"offset"`
}

type NotificationFilter struct {
	Limit       int
	Offset      int
	Search      string
	UpdatesOnly bool
}

// CreditLedgerEntry is one append-only credit balance adjustment.
type CreditLedgerEntry struct {
	ID        int64     `json:"id"`
	Delta     int       `json:"delta"`
	Reason    string    `json:"reason"`
	RefID     string    `json:"refId,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}
