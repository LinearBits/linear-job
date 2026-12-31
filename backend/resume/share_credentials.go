package resume

import (
	"context"
	"time"
)

// VerifiedCredentialSummary is one active cryptographically signed credential
// surfaced on an owner's opted-in public résumé link (#15).
type VerifiedCredentialSummary struct {
	ID             string    `json:"id"`
	SubjectKind    string    `json:"subjectKind"`
	SubjectID      string    `json:"subjectId"`
	Title          string    `json:"title"`
	ContentVersion string    `json:"contentVersion"`
	PublicSlug     string    `json:"publicSlug"`
	VerifyPath     string    `json:"verifyPath"`
	IssuedAt       time.Time `json:"issuedAt"`
}

// VerifiedResumePortfolio holds LinearBits-verified proof beside a shared résumé.
type VerifiedResumePortfolio struct {
	SolvedCount    int                         `json:"solvedCount"`
	MasteredCount  int                         `json:"masteredCount"`
	BestStreakDays int                         `json:"bestStreakDays"`
	Credentials    []VerifiedCredentialSummary `json:"credentials"`
}

type resumeShareAtomicStore interface {
	SetResumeShareWithCredentialsPref(ctx context.Context, resumeID, ownerID string, enabled bool, newSlug string, rotate, includeCredentials bool) (ResumeShare, bool, error)
}

type verifiedPortfolioStore interface {
	GetResumeShareCredentialsPref(ctx context.Context, resumeID, ownerID string) (bool, error)
	SetResumeShareCredentialsPref(ctx context.Context, resumeID, ownerID string, include bool) (bool, error)
	GetVerifiedResumePortfolioBySlug(ctx context.Context, slug string) (*VerifiedResumePortfolio, error)
}
