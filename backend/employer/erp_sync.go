package employer

import (
	"context"
	"errors"
	"log/slog"
	"strings"
	"time"

	"github.com/LinearBits/linear-bits/shared/safe"
)

const (
	// erpSyncBatch bounds one organization's pass: the postings and the
	// applicants a pass mirrors, and the open applicants per hire lookup.
	erpSyncBatch = 500
	// erpSyncOverlap replays a little before the watermark, so a change that
	// committed while the previous pass read is not skipped.
	erpSyncOverlap = 5 * time.Minute
	// erpReconcileInterval is how often the reconcile worker passes over every
	// linked organization.
	erpReconcileInterval   = 10 * time.Minute
	erpReconcileFirstDelay = time.Minute
	// erpAfterCommitTimeout bounds the mirror of one applicant after a Jobs
	// request committed.
	erpAfterCommitTimeout = 30 * time.Second
	// erpReconcileLockKey is the advisory lock one reconcile pass holds
	// ("JobsERPs"), so replicas do not run the same pass at once.
	erpReconcileLockKey int64 = 0x4a6f627345525073
)

// ERPSyncReport counts what one sync mirrored.
type ERPSyncReport struct {
	Postings           int    `json:"postings"`
	Applications       int    `json:"applications"`
	Hired              int    `json:"hired"`
	Failed             int    `json:"failed"`
	DeadLettered       int    `json:"deadLettered,omitempty"`
	SkippedClosedHires int    `json:"skippedClosedHires,omitempty"`
	LastErrorSummary   string `json:"lastErrorSummary,omitempty"`
	MorePending        bool   `json:"morePending,omitempty"`
}

func recordSyncFailure(report *ERPSyncReport, err error) {
	if report == nil {
		return
	}
	report.Failed++
	if report.LastErrorSummary != "" || err == nil {
		return
	}
	msg := strings.Join(strings.Fields(strings.TrimSpace(err.Error())), " ")
	if runes := []rune(msg); len(runes) > 160 {
		msg = string(runes[:157]) + "..."
	}
	report.LastErrorSummary = msg
}

// ERPSync mirrors linked organizations' postings and applicants into their
// ERP company, and moves an applicant the ERP hired to hired in Jobs.
//
// Every write is an idempotent upsert keyed by the Jobs ID, so the three ways
// in — right after a Jobs change, the ERP's hire event, and the periodic
// reconcile that replays what changed since the link's watermark and asks the
// ERP which open applicants it hired — can overlap, repeat or arrive out of
// order without duplicating anything. Pad's event bus drops events when full;
// the reconcile is what makes a dropped one harmless.
type ERPSync struct {
	repo *Repository
	erp  ERPHiring
	now  func() time.Time
	// afterCommit runs fn once a Jobs request has committed, detached from the
	// request. Tests run it inline.
	afterCommit func(fn func(ctx context.Context))
}

type companyHireReadback interface {
	HiredApplicationsForCompany(ctx context.Context, tenantID, companyID string, submissionIDs []string) ([]string, error)
	CompanyApplicationForEvent(ctx context.Context, tenantID, entityID string) (submissionID, companyID string, hired bool, err error)
}

var errERPCompanyHireUnavailable = errors.New("company-scoped ERP hire readback is not available")

func newERPSync(repo *Repository) *ERPSync {
	return &ERPSync{
		repo: repo,
		now:  time.Now,
		afterCommit: func(fn func(ctx context.Context)) {
			safe.GoFunc("employer.erp_sync.after_commit", func() {
				ctx, cancel := context.WithTimeout(context.Background(), erpAfterCommitTimeout)
				defer cancel()
				fn(ctx)
			})
		},
	}
}

func (s *ERPSync) enabled(ctx context.Context) bool {
	return s != nil && s.erp != nil && s.repo != nil && s.erp.Available(ctx)
}

// submissionChanged mirrors one applicant after the request that changed it
// committed. A failure is logged; the reconcile retries it.
func (s *ERPSync) submissionChanged(submissionID string) {
	if s == nil || s.erp == nil || s.afterCommit == nil || submissionID == "" {
		return
	}
	s.afterCommit(func(ctx context.Context) {
		if !s.enabled(ctx) {
			return
		}
		if err := s.SyncSubmission(ctx, submissionID); err != nil {
			slog.WarnContext(ctx, "jobs: erp mirror of applicant failed; the reconcile will retry",
				"submission_id", submissionID, "error", err)
		}
	})
}

// SyncSubmission mirrors one applicant and its posting into its
// organization's linked company. An unlinked organization is left alone.
func (s *ERPSync) SyncSubmission(ctx context.Context, submissionID string) error {
	_, err := s.syncSubmissionReport(ctx, submissionID)
	return err
}

func (s *ERPSync) syncSubmissionReport(ctx context.Context, submissionID string) (applicantMirrorResult, error) {
	if !s.enabled(ctx) {
		return applicantMirrorResult{}, ErrERPUnavailable
	}
	sub, link, err := s.repo.erpSyncSubmissionByID(ctx, submissionID)
	if err != nil || link == nil {
		return applicantMirrorResult{}, err
	}
	posting, err := s.repo.erpSyncPostingByID(ctx, sub.OrganizationID, sub.PostingID)
	if err != nil {
		return applicantMirrorResult{}, err
	}
	if err := s.erp.UpsertPosting(ctx, postingMirror(*link, posting)); err != nil {
		return applicantMirrorResult{}, err
	}
	return s.mirrorApplicantReport(ctx, *link, sub)
}

type applicantMirrorResult struct {
	hired         bool
	skippedClosed bool
}

func (s *ERPSync) mirrorApplicantReport(ctx context.Context, link ERPLink, sub erpSyncSubmission) (applicantMirrorResult, error) {
	// A delayed replay can commit after a newer stage change. Check the source
	// after the ERP write so the last writer repairs any stale stage it published.
	for attempt := 0; attempt < 3; attempt++ {
		mirror := applicationMirror(link, sub)
		state, err := s.erp.UpsertApplication(ctx, mirror)
		if err != nil {
			return applicantMirrorResult{}, err
		}
		if state.Status == "hired" {
			hired, skipped, err := s.markHiredOutcome(ctx, link, sub.ID, sub.Stage)
			return applicantMirrorResult{hired: hired, skippedClosed: skipped}, err
		}
		stage, err := s.repo.linkedApplicantStage(ctx, link, sub.ID)
		if err != nil {
			return applicantMirrorResult{}, err
		}
		if erpApplicationStatus(stage) == mirror.Status {
			return applicantMirrorResult{}, nil
		}
		sub.Stage = stage
	}
	return applicantMirrorResult{}, errors.New("applicant stage changed during ERP sync")
}

// markHired moves an applicant the ERP hired to hired, as no team member.
// One already hired is left alone; one Jobs closed (rejected, withdrawn) is
// reported and kept.
func (s *ERPSync) markHired(ctx context.Context, link ERPLink, submissionID, stage string) (bool, error) {
	changed, _, err := s.markHiredOutcome(ctx, link, submissionID, stage)
	return changed, err
}

func (s *ERPSync) markHiredOutcome(ctx context.Context, link ERPLink, submissionID, stage string) (bool, bool, error) {
	if stage == "hired" {
		return false, false, nil
	}
	changed, err := s.repo.updateApplicantStage(ctx, link.OrganizationID, submissionID, "", "hired", &link)
	if errors.Is(err, ErrInvalidTransition) {
		slog.WarnContext(ctx, "jobs: the ERP hired an applicant Jobs has closed; left as is",
			"organization_id", link.OrganizationID, "submission_id", submissionID, "stage", stage)
		return false, true, nil
	}
	return changed, false, err
}

// SyncOrganization mirrors a linked organization. full replays its most
// recent postings and applicants whatever the watermark (Sync now, a new
// link); otherwise only what changed since the watermark is mirrored. Either
// way it then asks the ERP which open applicants it has hired. The watermark
// advances only past a pass that mirrored everything it read.
func (s *ERPSync) SyncOrganization(ctx context.Context, link ERPLink, full bool) (ERPSyncReport, error) {
	var report ERPSyncReport
	if !s.enabled(ctx) {
		return report, ErrERPUnavailable
	}
	started := s.now().UTC()
	var since *time.Time
	if !full && link.LastSyncedAt != nil {
		from := link.LastSyncedAt.Add(-erpSyncOverlap)
		since = &from
	}
	postings, err := s.repo.erpSyncPostings(ctx, link.OrganizationID, since, erpSyncBatch)
	if err != nil {
		return report, err
	}
	mirrored := map[string]bool{}
	isolatedFailures := 0
	recordFailure := func(entityType, entityID string, ferr error) {
		recordSyncFailure(&report, ferr)
		if rerr := s.repo.recordERPSyncFailure(ctx, link.OrganizationID, entityType, entityID, ferr); rerr == nil {
			isolatedFailures++
			report.DeadLettered++
		} else {
			slog.WarnContext(ctx, "jobs: could not persist erp sync failure", "organization_id", link.OrganizationID,
				"entity_type", entityType, "entity_id", entityID, "error", rerr)
		}
	}
	recordRetryFailure := func(entityType, entityID string, ferr error) {
		recordSyncFailure(&report, ferr)
		if rerr := s.repo.recordERPSyncFailure(ctx, link.OrganizationID, entityType, entityID, ferr); rerr == nil {
			isolatedFailures++
		} else {
			slog.WarnContext(ctx, "jobs: could not persist erp sync retry failure", "organization_id", link.OrganizationID,
				"entity_type", entityType, "entity_id", entityID, "error", rerr)
		}
	}
	failedPostings := map[string]error{}
	for _, posting := range postings {
		if err := s.erp.UpsertPosting(ctx, postingMirror(link, posting)); err != nil {
			failedPostings[posting.ID] = err
			recordFailure("posting", posting.ID, err)
			slog.WarnContext(ctx, "jobs: erp mirror of posting failed", "organization_id", link.OrganizationID,
				"posting_id", posting.ID, "error", err)
			continue
		}
		_ = s.repo.resolveERPSyncFailure(ctx, link.OrganizationID, "posting", posting.ID)
		mirrored[posting.ID] = true
		report.Postings++
	}
	submissions, err := s.repo.erpSyncSubmissions(ctx, link.OrganizationID, since, erpSyncBatch)
	if err != nil {
		return report, err
	}
	missingPostingIDs := make([]string, 0)
	seenMissing := map[string]bool{}
	for _, sub := range submissions {
		if !mirrored[sub.PostingID] && failedPostings[sub.PostingID] == nil && !seenMissing[sub.PostingID] {
			seenMissing[sub.PostingID] = true
			missingPostingIDs = append(missingPostingIDs, sub.PostingID)
		}
	}
	var missingPostings map[string]erpSyncPosting
	if len(missingPostingIDs) > 0 {
		missingPostings, err = s.repo.erpSyncPostingsByIDs(ctx, link.OrganizationID, missingPostingIDs)
		if err != nil {
			return report, err
		}
	}
	for _, sub := range submissions {
		if !mirrored[sub.PostingID] {
			if perr, failed := failedPostings[sub.PostingID]; failed {
				recordFailure("submission", sub.ID, perr)
				continue
			}
			posting, found := missingPostings[sub.PostingID]
			var perr error
			if !found {
				perr = ErrNotFound
			} else {
				perr = s.erp.UpsertPosting(ctx, postingMirror(link, posting))
			}
			if perr != nil {
				failedPostings[sub.PostingID] = perr
				recordFailure("posting", sub.PostingID, perr)
				recordFailure("submission", sub.ID, perr)
				slog.WarnContext(ctx, "jobs: erp mirror of posting failed", "organization_id", link.OrganizationID,
					"posting_id", sub.PostingID, "submission_id", sub.ID, "error", perr)
				continue
			}
			_ = s.repo.resolveERPSyncFailure(ctx, link.OrganizationID, "posting", sub.PostingID)
			mirrored[sub.PostingID] = true
			report.Postings++
		}
		mirroredSub, err := s.mirrorApplicantReport(ctx, link, sub)
		if err != nil {
			recordFailure("submission", sub.ID, err)
			slog.WarnContext(ctx, "jobs: erp mirror of applicant failed", "organization_id", link.OrganizationID,
				"submission_id", sub.ID, "error", err)
			continue
		}
		_ = s.repo.resolveERPSyncFailure(ctx, link.OrganizationID, "submission", sub.ID)
		report.Applications++
		if mirroredSub.hired {
			report.Hired++
		}
		if mirroredSub.skippedClosed {
			report.SkippedClosedHires++
		}
	}
	if due, derr := s.repo.dueERPSyncFailures(ctx, link.OrganizationID, 50); derr != nil {
		slog.WarnContext(ctx, "jobs: erp due dead-letter lookup failed", "organization_id", link.OrganizationID, "error", derr)
	} else {
		for _, item := range due {
			switch item.EntityType {
			case "posting":
				p, perr := s.repo.erpSyncPostingByID(ctx, link.OrganizationID, item.EntityID)
				if errors.Is(perr, ErrNotFound) {
					_ = s.repo.resolveERPSyncFailure(ctx, link.OrganizationID, "posting", item.EntityID)
					continue
				}
				if perr == nil {
					perr = s.erp.UpsertPosting(ctx, postingMirror(link, p))
				}
				if perr != nil {
					recordRetryFailure("posting", item.EntityID, perr)
				} else {
					_ = s.repo.resolveERPSyncFailure(ctx, link.OrganizationID, "posting", item.EntityID)
					report.Postings++
				}
			case "submission":
				mirroredSub, serr := s.syncSubmissionReport(ctx, item.EntityID)
				if serr != nil {
					if errors.Is(serr, ErrNotFound) {
						_ = s.repo.resolveERPSyncFailure(ctx, link.OrganizationID, "submission", item.EntityID)
					} else {
						recordRetryFailure("submission", item.EntityID, serr)
					}
				} else {
					_ = s.repo.resolveERPSyncFailure(ctx, link.OrganizationID, "submission", item.EntityID)
					report.Applications++
					if mirroredSub.hired {
						report.Hired++
					}
					if mirroredSub.skippedClosed {
						report.SkippedClosedHires++
					}
				}
			}
		}
	}
	hired, skippedClosed, err := s.reconcileHiresOutcome(ctx, link)
	report.Hired += hired
	report.SkippedClosedHires += skippedClosed
	if err != nil {
		recordSyncFailure(&report, err)
		slog.WarnContext(ctx, "jobs: erp hire reconcile failed", "organization_id", link.OrganizationID, "error", err)
	}
	report.MorePending = len(postings) >= erpSyncBatch || len(submissions) >= erpSyncBatch
	watermark := erpSyncWatermark(started, since, postings, submissions)
	// Advance watermark when every failure was safely isolated in the dead-letter
	// table so one permanently failing row cannot freeze the entire organization.
	if report.Failed == isolatedFailures {
		if err := s.repo.markERPSynced(ctx, link, watermark); err != nil {
			return report, err
		}
	}
	return report, nil
}

// erpSyncWatermark is where the next incremental pass starts. A list that
// reached the batch limit holds it back: the next pass resumes just after the
// last change that list read (the watermark minus the overlap). Both full
// (oldest-first) and incremental passes hold the watermark back when a batch
// fills, so rows past erpSyncBatch are never skipped.
func erpSyncWatermark(started time.Time, since *time.Time, postings []erpSyncPosting, submissions []erpSyncSubmission) time.Time {
	watermark := started
	resume := func(last time.Time) time.Time { return last.Add(erpSyncOverlap + time.Microsecond) }
	if len(postings) >= erpSyncBatch {
		watermark = minTime(watermark, resume(postings[len(postings)-1].UpdatedAt))
	}
	if len(submissions) >= erpSyncBatch {
		watermark = minTime(watermark, resume(submissions[len(submissions)-1].UpdatedAt))
	}
	return watermark
}

func minTime(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}

func (s *ERPSync) reconcileHiresOutcome(ctx context.Context, link ERPLink) (int, int, error) {
	hiring, ok := s.erp.(companyHireReadback)
	moved := 0
	skippedClosed := 0
	after := ""
	for {
		open, err := s.repo.openSubmissionIDs(ctx, link.OrganizationID, after, erpSyncBatch)
		if err != nil || len(open) == 0 {
			return moved, skippedClosed, err
		}
		if !ok || link.CompanyID == "" {
			return moved, skippedClosed, errERPCompanyHireUnavailable
		}
		hiredIDs, err := hiring.HiredApplicationsForCompany(ctx, link.TenantID, link.CompanyID, open)
		if err != nil {
			return moved, skippedClosed, err
		}
		for _, id := range hiredIDs {
			movedOne, skippedOne, err := s.markHiredOutcome(ctx, link, id, "")
			if err != nil {
				return moved, skippedClosed, err
			}
			if movedOne {
				moved++
			}
			if skippedOne {
				skippedClosed++
			}
		}
		if len(open) < erpSyncBatch {
			return moved, skippedClosed, nil
		}
		after = open[len(open)-1]
	}
}

// Reconcile syncs every linked organization from its watermark.
func (s *ERPSync) Reconcile(ctx context.Context) {
	if !s.enabled(ctx) {
		return
	}
	links, err := s.repo.ListERPLinks(ctx)
	if err != nil {
		slog.WarnContext(ctx, "jobs: erp reconcile could not list links", "error", err)
		return
	}
	for _, link := range links {
		if ctx.Err() != nil {
			return
		}
		if _, err := s.SyncOrganization(ctx, link, false); err != nil {
			slog.WarnContext(ctx, "jobs: erp reconcile of organization failed", "organization_id", link.OrganizationID, "error", err)
		}
	}
}

// RunReconcileWorker reconciles every linked organization every
// erpReconcileInterval while active, one replica at a time.
func (s *ERPSync) RunReconcileWorker(ctx context.Context, active func(context.Context) bool) {
	if s == nil || s.repo == nil || s.repo.db == nil {
		<-ctx.Done()
		return
	}
	timer := time.NewTimer(erpReconcileFirstDelay)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		if active == nil || active(ctx) {
			s.reconcileOnce(ctx)
		}
		timer.Reset(erpReconcileInterval)
	}
}

func (s *ERPSync) reconcileOnce(ctx context.Context) {
	if !s.enabled(ctx) {
		return
	}
	if _, err := s.repo.withERPReconcileLock(ctx, erpReconcileLockKey, s.Reconcile); err != nil {
		slog.WarnContext(ctx, "jobs: erp reconcile could not acquire a connection", "error", err)
	}
}

// HandleERPEvent brings an ERP hire of a mirrored application back to Jobs.
// Only workspaces some organization links into are asked about the record.
func (s *ERPSync) HandleERPEvent(ctx context.Context, eventType, tenantID, entityID string) {
	if !isERPStatusEvent(eventType) || tenantID == "" || entityID == "" || !s.enabled(ctx) {
		return
	}
	hiring, ok := s.erp.(companyHireReadback)
	if !ok {
		return
	}
	linked, err := s.repo.linksForTenant(ctx, tenantID)
	if err != nil || len(linked) == 0 {
		if err != nil {
			slog.WarnContext(ctx, "jobs: erp event link lookup failed", "error", err)
		}
		return
	}
	submissionID, companyID, hired, err := hiring.CompanyApplicationForEvent(ctx, tenantID, entityID)
	if err != nil {
		slog.WarnContext(ctx, "jobs: erp event lookup failed; the reconcile will retry", "error", err)
		return
	}
	if !hired || companyID == "" || !validUUID(submissionID) {
		return
	}
	sub, link, err := s.repo.erpSyncSubmissionByID(ctx, submissionID)
	if err != nil || link == nil || link.TenantID != tenantID || link.CompanyID != companyID {
		if err != nil && !errors.Is(err, ErrNotFound) {
			slog.WarnContext(ctx, "jobs: erp hire lookup failed; the reconcile will retry", "error", err)
		}
		return
	}
	if _, err := s.markHired(ctx, *link, sub.ID, sub.Stage); err != nil {
		slog.WarnContext(ctx, "jobs: erp hire could not move the applicant; the reconcile will retry",
			"submission_id", sub.ID, "error", err)
	}
}

func isERPStatusEvent(eventType string) bool {
	return eventType == "entity.status_changed" ||
		strings.HasSuffix(eventType, ".hired")
}

func postingMirror(link ERPLink, p erpSyncPosting) ERPPostingMirror {
	return ERPPostingMirror{
		TenantID:       link.TenantID,
		CompanyID:      link.CompanyID,
		ExternalID:     p.ID,
		Title:          strings.TrimSpace(p.Title),
		Description:    p.Description,
		Department:     p.Department,
		Location:       p.Location,
		EmploymentType: p.EmploymentType,
		Status:         erpPostingStatus(p.Status),
		Currency:       p.Currency,
		SalaryMin:      p.SalaryMin,
		SalaryMax:      p.SalaryMax,
		Posted:         p.PublishedAt,
	}
}

func applicationMirror(link ERPLink, sub erpSyncSubmission) ERPApplicationMirror {
	return ERPApplicationMirror{
		TenantID:          link.TenantID,
		CompanyID:         link.CompanyID,
		ExternalID:        sub.ID,
		PostingExternalID: sub.PostingID,
		CandidateName:     strings.TrimSpace(sub.CandidateName),
		CandidateEmail:    strings.TrimSpace(sub.CandidateEmail),
		ApplicantURL:      applicantPath(sub.OrganizationID, sub.ID),
		Status:            erpApplicationStatus(sub.Stage),
		AppliedOn:         sub.SubmittedAt,
	}
}
