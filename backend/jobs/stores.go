package jobs

import (
	"context"
	"time"

	"github.com/LinearBits/linear-bits/shared/jobcontract"
)

// Domain capability interfaces extracted from inline/local assertions so
// *Handler binds all typed stores once in stores_bind.go instead of performing
// runtime h.repo.(...) type assertions on request paths.

type fileStoreSetter interface {
	SetFileStore(jobcontract.FileStore)
}

type applicantPhotoPurger interface {
	PurgeApplicantPhotoObject(context.Context, string)
}

type unansweredApplicationsCloser interface {
	CloseUnansweredApplications(context.Context, time.Time) (int64, error)
}

type expiredRecordsPruner interface {
	PruneExpiredRecords(context.Context) error
}

type aiApplyStartsPruner interface {
	PruneAIApplyStarts(ctx context.Context, limit int) (int64, error)
}

type emailThreadLister interface {
	ListEmailThreads(ctx context.Context, profileID string, filter MailThreadFilter, limit, offset int32) ([]EmailThread, int, error)
}

type trackedApplicationAdvancer interface {
	AdvanceTrackedApplication(context.Context, string, string, string) (*Application, string, error)
}

type applicationForJobReader interface {
	ApplicationForJob(ctx context.Context, profileID, jobID string) (*Application, error)
}

type waitingMatchesLister interface {
	ListWaitingMatches(context.Context, string) ([]Application, error)
}

type interviewDebriefStore interface {
	CreateInterviewPrepNoteWithExtras(
		ctx context.Context,
		profileID, applicationID, roundName, roundType, interviewers, questionsAsked, notes, outcome string,
		scheduledAt *time.Time,
		rating *int,
		checklist []PrepChecklistItem,
		recommended []string,
	) (InterviewPrepNoteDTO, error)
}

// Narrow read-only capability interfaces resolved elastically via storeCapability[T].
type contactLister interface {
	ListContacts(ctx context.Context, profileID, companyID, applicationID string) ([]Contact, error)
}

type mockInterviewLister interface {
	ListMockInterviews(ctx context.Context, profileID string, limit int) ([]MockInterview, error)
}

type workSearchLister interface {
	ListWorkSearchActivities(ctx context.Context, profileID string, limit int) ([]WorkSearchActivity, error)
}
