// Package applymail defines the shared apply-inbox message types, label
// vocabulary, and pure mail-parsing helpers shared between jobs and mailinbound.
package applymail

import "time"

// MailLabels is the apply-inbox classifier's vocabulary, in display order.
var MailLabels = []string{
	"interview", "offer", "assessment_invite", "incomplete_application", "recruiter",
	"application_confirmation", "rejection", "eeo_form", "newsletter", "auto_reply", "other",
}

// InboxProfile identifies whether an applicant's apply inbox is enabled.
type InboxProfile struct {
	ProfileID         string
	ApplyInboxEnabled bool
}

// InboundApplication links an inbound email to an existing application/job.
type InboundApplication struct {
	ID    string
	JobID string
}

// EmailThread is one apply-mail conversation.
type EmailThread struct {
	ID            string `json:"id"`
	ApplicationID string `json:"applicationId,omitempty"`
	JobID         string `json:"jobId,omitempty"`
	Subject       string `json:"subject"`
	Counterpart   string `json:"counterpart"`
	// CounterpartName is the display name the counterpart's newest message
	// carried (thread list only); empty when the mail gave none.
	CounterpartName string    `json:"counterpartName,omitempty"`
	LastMessageAt   time.Time `json:"lastMessageAt"`
	CreatedAt       time.Time `json:"createdAt"`
	UnreadCount     int       `json:"unreadCount"`
	// Label is the candidate's tag when set, else the newest inbound
	// message's category; LabelSource says which ("user" or "auto").
	// Preview is the newest inbound message's opening text.
	Label       string `json:"label,omitempty"`
	LabelSource string `json:"labelSource,omitempty"`
	Preview     string `json:"preview,omitempty"`
	Archived    bool   `json:"archived,omitempty"`
	Starred     bool   `json:"starred"`
	// SnoozedUntil is set only while the snooze is still in the future.
	SnoozedUntil *time.Time `json:"snoozedUntil,omitempty"`
	Deleted      bool       `json:"deleted,omitempty"`
	// LastDirection is "inbound" or "outbound" for the newest message.
	LastDirection string `json:"lastDirection,omitempty"`
	MessageCount  int    `json:"messageCount"`
	// JobTitle, JobCompany and ApplicationStatus come from the linked application.
	JobTitle          string `json:"jobTitle,omitempty"`
	JobCompany        string `json:"jobCompany,omitempty"`
	ApplicationStatus string `json:"applicationStatus,omitempty"`
}

// EmailMessage is one inbound or outbound message in a thread.
type EmailMessage struct {
	ID          int64  `json:"id"`
	ThreadID    string `json:"threadId"`
	Direction   string `json:"direction"`
	ProviderID  string `json:"providerId,omitempty"`
	FromAddress string `json:"fromAddress"`
	// FromName is the display name from the inbound From header, if any.
	FromName    string     `json:"fromName,omitempty"`
	ToAddresses []string   `json:"toAddresses"`
	Subject     string     `json:"subject"`
	BodyText    string     `json:"bodyText"`
	BodyHTML    string     `json:"bodyHtml,omitempty"`
	Label       string     `json:"label,omitempty"`
	ReadAt      *time.Time `json:"readAt,omitempty"`
	ReceivedAt  time.Time  `json:"receivedAt"`
	// ForwardOf is the message this outbound row is the candidate's forwarded
	// copy of (sent to their own email, not to the employer); 0 otherwise.
	ForwardOf int64 `json:"forwardOf,omitempty"`
	// SenderVerified: the receiving server authenticated the inbound sender
	// (see SenderVerified); false for outbound rows.
	SenderVerified bool `json:"senderVerified"`
	// DeliveryStatus and DeliveryError carry outbound webhook delivery telemetry
	// (e.g. "bounced", "complained", "delayed") recorded on raw_payload.
	DeliveryStatus string `json:"deliveryStatus,omitempty"`
	DeliveryError  string `json:"deliveryError,omitempty"`
}

// EmailForward is one leased personal-email delivery. The message body is read
// from the durable inbound row rather than duplicated into the outbox.
type EmailForward struct {
	MessageID   int64
	ProfileID   string
	ToAddress   string
	Attempts    int
	LeaseToken  string
	ThreadID    string
	FromAddress string
	Subject     string
	BodyText    string
}

// InterviewEvent is a candidate-visible interview from apply mail or a
// first-party employer submission.
type InterviewEvent struct {
	ID              string     `json:"id"`
	ProfileID       string     `json:"-"`
	Source          string     `json:"source"`
	SourceMessageID int64      `json:"sourceMessageId,omitempty"`
	ThreadID        string     `json:"threadId"`
	ApplicationID   string     `json:"applicationId,omitempty"`
	JobID           string     `json:"jobId,omitempty"`
	Status          string     `json:"status"`
	Title           string     `json:"title"`
	Counterpart     string     `json:"counterpart"`
	Summary         string     `json:"summary"`
	Confidence      int        `json:"confidence"`
	StartsAt        *time.Time `json:"startsAt,omitempty"`
	EndsAt          *time.Time `json:"endsAt,omitempty"`
	Timezone        string     `json:"timezone,omitempty"`
	Location        string     `json:"location,omitempty"`
	ActionURL       string     `json:"actionUrl,omitempty"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

// InterviewEventInput is the classifier output plus the owning mail context.
type InterviewEventInput struct {
	ProfileID       string
	SourceMessageID int64
	ThreadID        string
	ApplicationID   string
	JobID           string
	Title           string
	Counterpart     string
	Summary         string
	Confidence      int
	StartsAt        *time.Time
	EndsAt          *time.Time
	Timezone        string
	Location        string
	ActionURL       string
}

type ForwardedApplication struct {
	Sender      string
	Subject     string
	Date        string
	Title       string
	Company     string
	URL         string
	Fingerprint string
}
