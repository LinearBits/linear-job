// Package employer implements the company-scoped employer workspace and ATS.
package employer

import (
	"encoding/json"
	"time"
)

const (
	RoleOwner         = "owner"
	RoleAdmin         = "admin"
	RoleRecruiter     = "recruiter"
	RoleHiringManager = "hiring_manager"
)

var validRoles = map[string]bool{
	RoleOwner: true, RoleAdmin: true, RoleRecruiter: true, RoleHiringManager: true,
}

var validStages = map[string]bool{
	"new": true, "screening": true, "interview": true, "offer": true,
	"hired": true, "rejected": true, "withdrawn": true,
}

var validWorkModes = map[string]bool{
	"remote": true, "hybrid": true, "on_site": true,
}

var validEmploymentTypes = map[string]bool{
	"full_time": true, "part_time": true, "contract": true,
	"temporary": true, "internship": true,
}

var validApplicationRoutes = map[string]bool{
	"internal": true, "email": true, "external": true,
}

type ScreeningQuestion struct {
	ID       string   `json:"id"`
	Prompt   string   `json:"prompt"`
	Type     string   `json:"type"`
	Required bool     `json:"required"`
	Options  []string `json:"options"`
}

type Organization struct {
	ID                 string     `json:"id"`
	CatalogCompanyID   string     `json:"catalogCompanyId,omitempty"`
	Name               string     `json:"name"`
	Slug               string     `json:"slug"`
	WebsiteURL         string     `json:"websiteUrl"`
	ClaimedDomain      string     `json:"claimedDomain"`
	VerificationStatus string     `json:"verificationStatus"`
	VerificationMethod string     `json:"verificationMethod,omitempty"`
	Verified           bool       `json:"verified"`
	CreatedByProfileID string     `json:"createdByProfileId"`
	Membership         Membership `json:"membership"`
	CreatedAt          time.Time  `json:"createdAt"`
	UpdatedAt          time.Time  `json:"updatedAt"`
}

type Membership struct {
	ID             string     `json:"id"`
	OrganizationID string     `json:"organizationId"`
	ProfileID      string     `json:"profileId,omitempty"`
	InviteEmail    string     `json:"inviteEmail,omitempty"`
	DisplayName    string     `json:"displayName,omitempty"`
	Role           string     `json:"role"`
	Status         string     `json:"status"`
	InvitedAt      time.Time  `json:"invitedAt"`
	JoinedAt       *time.Time `json:"joinedAt,omitempty"`
	UpdatedAt      time.Time  `json:"updatedAt"`
}

type Access struct {
	OrganizationID     string
	ProfileID          string
	Role               string
	VerificationStatus string
}

func (a Access) Verified() bool {
	return a.VerificationStatus == "verified" || a.VerificationStatus == "manual_verified"
}

func (a Access) CanAdminister() bool { return a.Role == RoleOwner || a.Role == RoleAdmin }

func (a Access) CanPublish() bool {
	return a.Role == RoleOwner || a.Role == RoleAdmin || a.Role == RoleRecruiter
}

func (a Access) CanWorkWithApplicants() bool {
	return validRoles[a.Role]
}

// sanitizeInvitedMembership hides the invitee's linked account identity until
// they accept the invitation, preventing email-to-profile enumeration.
func sanitizeInvitedMembership(m Membership) Membership {
	if m.Status == "invited" {
		m.ProfileID = ""
		m.DisplayName = ""
	}
	return m
}

func canInviteByProfileID(profileID string, access Access) bool {
	return profileID == "" || access.Verified()
}

type OrganizationPatch struct {
	Name       *string `json:"name"`
	WebsiteURL *string `json:"websiteUrl"`
}

type ClaimChallenge struct {
	ClaimID   string    `json:"claimId"`
	Domain    string    `json:"domain"`
	Record    string    `json:"record"`
	Token     string    `json:"token"`
	ExpiresAt time.Time `json:"expiresAt"`
	Status    string    `json:"status"`
}

type Posting struct {
	ID                 string          `json:"id"`
	OrganizationID     string          `json:"organizationId"`
	CatalogJobID       string          `json:"catalogJobId,omitempty"`
	CreatedByProfileID string          `json:"createdByProfileId"`
	Title              string          `json:"title"`
	Department         string          `json:"department"`
	Location           string          `json:"location"`
	WorkMode           string          `json:"workMode"`
	EmploymentType     string          `json:"employmentType"`
	Seniority          string          `json:"seniority"`
	Industry           string          `json:"industry"`
	CompanySize        string          `json:"companySize"`
	SalaryMin          *int            `json:"salaryMin,omitempty"`
	SalaryMax          *int            `json:"salaryMax,omitempty"`
	SalaryCurrency     string          `json:"salaryCurrency"`
	Sponsorship        bool            `json:"sponsorship"`
	Skills             []string        `json:"skills"`
	Benefits           []string        `json:"benefits"`
	Description        string          `json:"description"`
	ScreeningQuestions json.RawMessage `json:"screeningQuestions"`
	ApplicationRoute   string          `json:"applicationRoute"`
	ApplyURL           string          `json:"applyUrl"`
	ApplyEmail         string          `json:"applyEmail"`
	Status             string          `json:"status"`
	Version            int             `json:"version"`
	ApplicantCount     *int            `json:"applicantCount,omitempty"`
	PublishedAt        *time.Time      `json:"publishedAt,omitempty"`
	ClosedAt           *time.Time      `json:"closedAt,omitempty"`
	CreatedAt          time.Time       `json:"createdAt"`
	UpdatedAt          time.Time       `json:"updatedAt"`
}

type PostingInput struct {
	Title              string          `json:"title"`
	Department         string          `json:"department"`
	Location           string          `json:"location"`
	WorkMode           string          `json:"workMode"`
	EmploymentType     string          `json:"employmentType"`
	Seniority          string          `json:"seniority"`
	Industry           string          `json:"industry"`
	CompanySize        string          `json:"companySize"`
	SalaryMin          *int            `json:"salaryMin"`
	SalaryMax          *int            `json:"salaryMax"`
	SalaryCurrency     string          `json:"salaryCurrency"`
	Sponsorship        bool            `json:"sponsorship"`
	Skills             []string        `json:"skills"`
	Benefits           []string        `json:"benefits"`
	Description        string          `json:"description"`
	ScreeningQuestions json.RawMessage `json:"screeningQuestions"`
	ApplicationRoute   string          `json:"applicationRoute"`
	ApplyURL           string          `json:"applyUrl"`
	ApplyEmail         string          `json:"applyEmail"`
	IdempotencyKey     string          `json:"idempotencyKey"`
}

type Applicant struct {
	ID                   string          `json:"id"`
	OrganizationID       string          `json:"organizationId"`
	PostingID            string          `json:"postingId"`
	CatalogJobID         string          `json:"catalogJobId,omitempty"`
	CandidateProfileID   string          `json:"candidateProfileId"`
	PrivateApplicationID string          `json:"privateApplicationId,omitempty"`
	JobTitle             string          `json:"jobTitle"`
	CandidateName        string          `json:"candidateName"`
	CandidateEmail       string          `json:"candidateEmail"`
	ResumeID             string          `json:"resumeId,omitempty"`
	ResumeVariantID      string          `json:"resumeVariantId,omitempty"`
	ResumeTitle          string          `json:"resumeTitle"`
	ResumeFilename       string          `json:"resumeFilename"`
	ResumeContentType    string          `json:"resumeContentType"`
	ContactSnapshot      json.RawMessage `json:"contactSnapshot,omitempty"`
	CoverLetter          string          `json:"coverLetter,omitempty"`
	AnswersSnapshot      json.RawMessage `json:"answersSnapshot,omitempty"`
	// AnswersQuestionsChanged: the posting's questions changed after this
	// application; the answers keep the wording the candidate saw.
	AnswersQuestionsChanged bool             `json:"answersQuestionsChanged,omitempty"`
	ConsentVersion          string           `json:"consentVersion,omitempty"`
	ConsentedAt             time.Time        `json:"consentedAt"`
	Stage                   string           `json:"stage"`
	AssigneeProfileID       string           `json:"assigneeProfileId,omitempty"`
	AssigneeDisplayName     string           `json:"assigneeDisplayName,omitempty"`
	SubmittedAt             time.Time        `json:"submittedAt"`
	UpdatedAt               time.Time        `json:"updatedAt"`
	Events                  []ApplicantEvent `json:"events,omitempty"`
	Notes                   []ApplicantNote  `json:"notes,omitempty"`
}

type ApplicantEvent struct {
	ID             int64           `json:"id"`
	ActorProfileID string          `json:"actorProfileId,omitempty"`
	Kind           string          `json:"kind"`
	FromStage      string          `json:"fromStage,omitempty"`
	ToStage        string          `json:"toStage,omitempty"`
	Payload        json.RawMessage `json:"payload,omitempty"`
	CreatedAt      time.Time       `json:"createdAt"`
}

type ApplicantNote struct {
	ID              string    `json:"id"`
	AuthorProfileID string    `json:"authorProfileId"`
	AuthorName      string    `json:"authorName"`
	Body            string    `json:"body"`
	CreatedAt       time.Time `json:"createdAt"`
	UpdatedAt       time.Time `json:"updatedAt"`
}

type EmployerInterview struct {
	ID                 string    `json:"id"`
	OrganizationID     string    `json:"organizationId"`
	SubmissionID       string    `json:"submissionId"`
	CreatedByProfileID string    `json:"createdByProfileId"`
	StartsAt           time.Time `json:"startsAt"`
	EndsAt             time.Time `json:"endsAt"`
	Timezone           string    `json:"timezone"`
	Location           string    `json:"location"`
	MeetingURL         string    `json:"meetingUrl"`
	Notes              string    `json:"notes"`
	Status             string    `json:"status"`
	CreatedAt          time.Time `json:"createdAt"`
	UpdatedAt          time.Time `json:"updatedAt"`
}

type ApplicantFilter struct {
	JobID      string
	Stage      string
	AssigneeID string
	Query      string
	Limit      int
	Offset     int
}

type ApplicantPage struct {
	Applicants []Applicant `json:"applicants"`
	Total      int         `json:"total"`
	Limit      int         `json:"limit"`
	Offset     int         `json:"offset"`
}

type ApplyTarget struct {
	OrganizationID     string
	OrganizationName   string
	PostingID          string
	CatalogJobID       string
	Title              string
	Status             string
	VerificationStatus string
	ScreeningQuestions json.RawMessage
	// Version is the posting version the application is checked against.
	Version int
}

type ApplyInput struct {
	ResumeID        string          `json:"resumeId"`
	ResumeVariantID string          `json:"resumeVariantId"`
	CoverLetter     string          `json:"coverLetter"`
	Answers         json.RawMessage `json:"answers"`
	Consent         bool            `json:"consent"`
	ConsentVersion  string          `json:"consentVersion"`
	IdempotencyKey  string          `json:"idempotencyKey"`
}

type CandidateSubmissionReceipt struct {
	ID          string    `json:"id"`
	SubmittedAt time.Time `json:"submittedAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

type ApplyResult struct {
	Submission CandidateSubmissionReceipt `json:"submission"`
	Created    bool                       `json:"created"`
}

type Analytics struct {
	OpenJobs          int            `json:"openJobs"`
	TotalApplications int            `json:"totalApplications"`
	Hired             int            `json:"hired"`
	StageCounts       map[string]int `json:"stageCounts"`
	ConversionRate    float64        `json:"conversionRate"`
	// Unassigned counts applicants still in an open stage with no owner.
	Unassigned int `json:"unassigned"`
}

type NotificationPreference struct {
	ID              string  `json:"id"`
	ProfileID       string  `json:"profileId"`
	OrganizationID  string  `json:"organizationId,omitempty"`
	Workspace       string  `json:"workspace"`
	Event           string  `json:"event"`
	Channel         string  `json:"channel"`
	Cadence         string  `json:"cadence"`
	Enabled         bool    `json:"enabled"`
	Timezone        string  `json:"timezone"`
	QuietHoursStart *string `json:"quietHoursStart,omitempty"`
	QuietHoursEnd   *string `json:"quietHoursEnd,omitempty"`
}

type MessageThread struct {
	ID             string    `json:"id"`
	OrganizationID string    `json:"organizationId"`
	SubmissionID   string    `json:"submissionId"`
	Subject        string    `json:"subject"`
	CandidateName  string    `json:"candidateName"`
	CandidateEmail string    `json:"candidateEmail"`
	JobTitle       string    `json:"jobTitle"`
	LastMessage    string    `json:"lastMessage"`
	LastMessageAt  time.Time `json:"lastMessageAt"`
	UnreadCount    int       `json:"unreadCount"`
}

type Message struct {
	ID              int64      `json:"id"`
	ThreadID        string     `json:"threadId"`
	SenderProfileID string     `json:"senderProfileId,omitempty"`
	Direction       string     `json:"direction"`
	Body            string     `json:"body"`
	DeliveryStatus  string     `json:"deliveryStatus"`
	ProviderID      string     `json:"providerId,omitempty"`
	ReadAt          *time.Time `json:"readAt,omitempty"`
	CreatedAt       time.Time  `json:"createdAt"`
}

type MessagePage struct {
	Threads     []MessageThread `json:"threads"`
	Total       int             `json:"total"`
	UnreadTotal int             `json:"unreadTotal"`
	Limit       int             `json:"limit"`
	Offset      int             `json:"offset"`
}

type ReplyTarget struct {
	Message              Message
	CandidateID          string
	CandidateEmail       string
	Subject              string
	JobTitle             string
	CatalogJobID         string
	PrivateApplicationID string
}

type CandidateMessage struct {
	ID             int64      `json:"id"`
	ThreadID       string     `json:"threadId"`
	Direction      string     `json:"direction"`
	Body           string     `json:"body"`
	DeliveryStatus string     `json:"deliveryStatus"`
	ReadAt         *time.Time `json:"readAt,omitempty"`
	CreatedAt      time.Time  `json:"createdAt"`
}

type CandidateReplyResult struct {
	Message CandidateMessage `json:"message"`
	Created bool             `json:"created"`
}

type CandidateMessageThread struct {
	ID               string             `json:"id"`
	ApplicationID    string             `json:"applicationId"`
	OrganizationID   string             `json:"organizationId"`
	OrganizationName string             `json:"organizationName"`
	CatalogJobID     string             `json:"catalogJobId"`
	JobTitle         string             `json:"jobTitle"`
	Subject          string             `json:"subject"`
	LastMessage      string             `json:"lastMessage"`
	LastMessageAt    time.Time          `json:"lastMessageAt"`
	UnreadCount      int                `json:"unreadCount"`
	Messages         []CandidateMessage `json:"messages,omitempty"`
}

type CandidateMessagePage struct {
	Threads []CandidateMessageThread `json:"threads"`
	Total   int                      `json:"total"`
	Unread  int                      `json:"unread"`
	Limit   int                      `json:"limit"`
	Offset  int                      `json:"offset"`
}

type NotificationEvent struct {
	ID             int64     `json:"id"`
	Scope          string    `json:"scope"`
	OrganizationID string    `json:"organizationId,omitempty"`
	Kind           string    `json:"kind"`
	Title          string    `json:"title"`
	Body           string    `json:"body"`
	CreatedAt      time.Time `json:"createdAt"`
}
