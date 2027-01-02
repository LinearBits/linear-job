package jobs

// handlerStores caches every typed store capability implemented by Handler.repo
// once at construction (or lazily on first access for struct-literal handlers
// in unit tests) so request handlers never perform runtime h.repo.(...) assertions.
type handlerStores struct {
	activeEmailApplyOpStore        activeEmailApplyOpStore
	adminOpsStore                  adminOpsStore
	aiApplyAnalyticsStore          aiApplyAnalyticsStore
	aiApplyAnswerStore             aiApplyAnswerStore
	aiApplyClaimPriorStore         aiApplyClaimPriorStore
	aiApplyCredentialsStore        aiApplyCredentialsStore
	aiApplyEmailCancelStore        aiApplyEmailCancelStore
	aiApplyEmailPacingStore        aiApplyEmailPacingStore
	aiApplyInterruptedRequeueStore aiApplyInterruptedRequeueStore
	aiApplyLearningStore           aiApplyLearningStore
	aiApplyNeedsYouStore           aiApplyNeedsYouStore
	aiApplyPacingAdminStore        aiApplyPacingAdminStore
	aiApplyPacingStore             aiApplyPacingStore
	aiApplyPriorityStore           aiApplyPriorityStore
	aiApplyQueueHoldStore          aiApplyQueueHoldStore
	aiApplyRanStore                aiApplyRanStore
	aiApplyReadinessRequestsStore  aiApplyReadinessRequestsStore
	aiApplyReviewStore             aiApplyReviewStore
	aiApplyScreenshotStore         aiApplyScreenshotStore
	aiApplyStartsPruner            aiApplyStartsPruner
	aiApplyStore                   aiApplyStore
	aiApplyTrialReader             aiApplyTrialReader
	aiApplySweepStore              aiApplySweepStore
	applicantPhotoPurger           applicantPhotoPurger
	applicantPhotoStore            applicantPhotoStore
	applicationDatedCreator        applicationDatedCreator
	applicationFollowUpWriter      applicationFollowUpWriter
	applicationForJobReader        applicationForJobReader
	applicationLeadDefaultsStore   applicationLeadDefaultsStore
	applicationPageReader          applicationPageReader
	applyIdentityStore             applyIdentityStore
	atsTelemetryStore              atsTelemetryStore
	autoApplyAdminStatsStore       autoApplyAdminStatsStore
	batchApplicationEventsStore    batchApplicationEventsStore
	bounceSuppressionStore         bounceSuppressionStore
	captureUndoStore               captureUndoStore
	companyLogoStore               companyLogoStore
	companyOpeningsStore           companyOpeningsStore
	contactFollowUpWriter          contactFollowUpWriter
	contactLeadFieldsStore         contactLeadFieldsStore
	contactStore                   contactStore
	coverLetterAttacher            coverLetterAttacher
	creditSnapshotReader           creditSnapshotReader
	dailyPlanStatsStore            dailyPlanStatsStore
	deviceNotesStore               deviceNotesStore
	emailApplySendGuardStore       emailApplySendGuardStore
	emailThreadLister              emailThreadLister
	expiredRecordsPruner           expiredRecordsPruner
	extensionAttributionStore      extensionAttributionStore
	extensionCatalogMatcher        extensionCatalogMatcher
	extensionCompanyContactsStore  extensionCompanyContactsStore
	extensionConnectionStore       extensionConnectionStore
	extensionDataStore             extensionDataStore
	extensionRelatedAppsStore      extensionRelatedAppsStore
	featureOffersPrepStore         featureOffersPrepStore
	featurePipelineStore           featurePipelineStore
	fileStoreSetter                fileStoreSetter
	followUpContactStore           followUpContactStore
	followUpCountStore             followUpCountStore
	followUpHistoryStore           followUpHistoryStore
	followUpQueueStore             followUpQueueStore
	inProgressReminderStore        inProgressReminderStore
	interviewDebriefStore          interviewDebriefStore
	interviewEventReopener         interviewEventReopener
	interviewLoopApplicationsStore interviewLoopApplicationsStore
	interviewPrepExtrasStore       interviewPrepExtrasStore
	interviewReminderDeliveryStore interviewReminderDeliveryStore
	jobTargetStore                 jobTargetStore
	jobTrackedStore                jobTrackedStore
	jobVisibilityStore             jobVisibilityStore
	jobsForMatchByOwnerStore       jobsForMatchByOwnerStore
	kitStore                       kitStore
	mailExportStore                mailExportStore
	mailFlagStore                  mailFlagStore
	mailReplyIDStore               mailReplyIDStore
	mailReplyTargetStore           mailReplyTargetStore
	mailSenderTrustStore           mailSenderTrustStore
	mailSignatureStore             mailSignatureStore
	mailSummaryStore               mailSummaryStore
	mailThreadStore                mailThreadStore
	mailThreadTagStore             mailThreadTagStore
	manualApplicationStore         manualApplicationStore
	mockInterviewStore             mockInterviewStore
	networkCrmStore                networkCrmStore
	notificationEmailEnqueuer      notificationEmailEnqueuer
	oauthStore                     oauthStore
	offerLifecycleStore            offerLifecycleStore
	onboardingDeviceStore          onboardingDeviceStore
	outboundMailCounter            outboundMailCounter
	pipelinePolicyStore            pipelinePolicyStore
	pipelineVelocityStore          pipelineVelocityStore
	preferenceEditStore            preferenceEditStore
	emailApplyRepairStore          emailApplyRepairStore
	offerShareStore                offerShareStore
	profileFillStore               profileFillStore
	profilePatchStore              profilePatchStore
	reapplyHistoryStore            reapplyHistoryStore
	resumeSnapshotStore            resumeSnapshotStore
	roleStore                      roleStore
	savedSameJobStore              savedSameJobStore
	searchFunnelStore              searchFunnelStore
	sentDatesStore                 sentDatesStore
	telegramLinkReader             telegramLinkReader
	telegramStore                  telegramStore
	trackedApplicationAdvancer     trackedApplicationAdvancer
	trackedJobFinder               trackedJobFinder
	unansweredApplicationsCloser   unansweredApplicationsCloser
	usageReleaser                  usageReleaser
	usageStore                     usageStore
	waitingMatchesLister           waitingMatchesLister
	weeklyReportStore              weeklyReportStore
	withdrawalContactStore         withdrawalContactStore
	workSearchStore                workSearchStore
}

func newHandlerStores(repo Store) *handlerStores {
	s := &handlerStores{}
	if repo == nil {
		return s
	}
	if v, ok := repo.(activeEmailApplyOpStore); ok {
		s.activeEmailApplyOpStore = v
	}
	if v, ok := repo.(adminOpsStore); ok {
		s.adminOpsStore = v
	}
	if v, ok := repo.(aiApplyAnalyticsStore); ok {
		s.aiApplyAnalyticsStore = v
	}
	if v, ok := repo.(aiApplyAnswerStore); ok {
		s.aiApplyAnswerStore = v
	}
	if v, ok := repo.(aiApplyClaimPriorStore); ok {
		s.aiApplyClaimPriorStore = v
	}
	if v, ok := repo.(aiApplyCredentialsStore); ok {
		s.aiApplyCredentialsStore = v
	}
	if v, ok := repo.(aiApplyEmailCancelStore); ok {
		s.aiApplyEmailCancelStore = v
	}
	if v, ok := repo.(aiApplyEmailPacingStore); ok {
		s.aiApplyEmailPacingStore = v
	}
	if v, ok := repo.(aiApplyInterruptedRequeueStore); ok {
		s.aiApplyInterruptedRequeueStore = v
	}
	if v, ok := repo.(aiApplyLearningStore); ok {
		s.aiApplyLearningStore = v
	}
	if v, ok := repo.(aiApplyNeedsYouStore); ok {
		s.aiApplyNeedsYouStore = v
	}
	if v, ok := repo.(aiApplyPacingAdminStore); ok {
		s.aiApplyPacingAdminStore = v
	}
	if v, ok := repo.(aiApplyPacingStore); ok {
		s.aiApplyPacingStore = v
	}
	if v, ok := repo.(aiApplyPriorityStore); ok {
		s.aiApplyPriorityStore = v
	}
	if v, ok := repo.(aiApplyQueueHoldStore); ok {
		s.aiApplyQueueHoldStore = v
	}
	if v, ok := repo.(aiApplyRanStore); ok {
		s.aiApplyRanStore = v
	}
	if v, ok := repo.(aiApplyReadinessRequestsStore); ok {
		s.aiApplyReadinessRequestsStore = v
	}
	if v, ok := repo.(aiApplyReviewStore); ok {
		s.aiApplyReviewStore = v
	}
	if v, ok := repo.(aiApplyScreenshotStore); ok {
		s.aiApplyScreenshotStore = v
	}
	if v, ok := repo.(aiApplyStartsPruner); ok {
		s.aiApplyStartsPruner = v
	}
	if v, ok := repo.(aiApplyStore); ok {
		s.aiApplyStore = v
	}
	if v, ok := repo.(aiApplyTrialReader); ok {
		s.aiApplyTrialReader = v
	}
	if v, ok := repo.(aiApplySweepStore); ok {
		s.aiApplySweepStore = v
	}
	if v, ok := repo.(applicantPhotoPurger); ok {
		s.applicantPhotoPurger = v
	}
	if v, ok := repo.(applicantPhotoStore); ok {
		s.applicantPhotoStore = v
	}
	if v, ok := repo.(applicationDatedCreator); ok {
		s.applicationDatedCreator = v
	}
	if v, ok := repo.(applicationFollowUpWriter); ok {
		s.applicationFollowUpWriter = v
	}
	if v, ok := repo.(applicationForJobReader); ok {
		s.applicationForJobReader = v
	}
	if v, ok := repo.(applicationLeadDefaultsStore); ok {
		s.applicationLeadDefaultsStore = v
	}
	if v, ok := repo.(applicationPageReader); ok {
		s.applicationPageReader = v
	}
	if v, ok := repo.(applyIdentityStore); ok {
		s.applyIdentityStore = v
	}
	if v, ok := repo.(atsTelemetryStore); ok {
		s.atsTelemetryStore = v
	}
	if v, ok := repo.(autoApplyAdminStatsStore); ok {
		s.autoApplyAdminStatsStore = v
	}
	if v, ok := repo.(batchApplicationEventsStore); ok {
		s.batchApplicationEventsStore = v
	}
	if v, ok := repo.(bounceSuppressionStore); ok {
		s.bounceSuppressionStore = v
	}
	if v, ok := repo.(captureUndoStore); ok {
		s.captureUndoStore = v
	}
	if v, ok := repo.(companyLogoStore); ok {
		s.companyLogoStore = v
	}
	if v, ok := repo.(companyOpeningsStore); ok {
		s.companyOpeningsStore = v
	}
	if v, ok := repo.(contactFollowUpWriter); ok {
		s.contactFollowUpWriter = v
	}
	if v, ok := repo.(contactLeadFieldsStore); ok {
		s.contactLeadFieldsStore = v
	}
	if v, ok := repo.(contactStore); ok {
		s.contactStore = v
	}
	if v, ok := repo.(coverLetterAttacher); ok {
		s.coverLetterAttacher = v
	}
	if v, ok := repo.(creditSnapshotReader); ok {
		s.creditSnapshotReader = v
	}
	if v, ok := repo.(dailyPlanStatsStore); ok {
		s.dailyPlanStatsStore = v
	}
	if v, ok := repo.(deviceNotesStore); ok {
		s.deviceNotesStore = v
	}
	if v, ok := repo.(emailApplySendGuardStore); ok {
		s.emailApplySendGuardStore = v
	}
	if v, ok := repo.(emailThreadLister); ok {
		s.emailThreadLister = v
	}
	if v, ok := repo.(expiredRecordsPruner); ok {
		s.expiredRecordsPruner = v
	}
	if v, ok := repo.(extensionAttributionStore); ok {
		s.extensionAttributionStore = v
	}
	if v, ok := repo.(extensionCatalogMatcher); ok {
		s.extensionCatalogMatcher = v
	}
	if v, ok := repo.(extensionCompanyContactsStore); ok {
		s.extensionCompanyContactsStore = v
	}
	if v, ok := repo.(extensionConnectionStore); ok {
		s.extensionConnectionStore = v
	}
	if v, ok := repo.(extensionDataStore); ok {
		s.extensionDataStore = v
	}
	if v, ok := repo.(extensionRelatedAppsStore); ok {
		s.extensionRelatedAppsStore = v
	}
	if v, ok := repo.(featureOffersPrepStore); ok {
		s.featureOffersPrepStore = v
	}
	if v, ok := repo.(featurePipelineStore); ok {
		s.featurePipelineStore = v
	}
	if v, ok := repo.(fileStoreSetter); ok {
		s.fileStoreSetter = v
	}
	if v, ok := repo.(followUpContactStore); ok {
		s.followUpContactStore = v
	}
	if v, ok := repo.(followUpCountStore); ok {
		s.followUpCountStore = v
	}
	if v, ok := repo.(followUpHistoryStore); ok {
		s.followUpHistoryStore = v
	}
	if v, ok := repo.(followUpQueueStore); ok {
		s.followUpQueueStore = v
	}
	if v, ok := repo.(inProgressReminderStore); ok {
		s.inProgressReminderStore = v
	}
	if v, ok := repo.(interviewDebriefStore); ok {
		s.interviewDebriefStore = v
	}
	if v, ok := repo.(interviewEventReopener); ok {
		s.interviewEventReopener = v
	}
	if v, ok := repo.(interviewLoopApplicationsStore); ok {
		s.interviewLoopApplicationsStore = v
	}
	if v, ok := repo.(interviewPrepExtrasStore); ok {
		s.interviewPrepExtrasStore = v
	}
	if v, ok := repo.(interviewReminderDeliveryStore); ok {
		s.interviewReminderDeliveryStore = v
	}
	if v, ok := repo.(jobTargetStore); ok {
		s.jobTargetStore = v
	}
	if v, ok := repo.(jobTrackedStore); ok {
		s.jobTrackedStore = v
	}
	if v, ok := repo.(jobVisibilityStore); ok {
		s.jobVisibilityStore = v
	}
	if v, ok := repo.(jobsForMatchByOwnerStore); ok {
		s.jobsForMatchByOwnerStore = v
	}
	if v, ok := repo.(kitStore); ok {
		s.kitStore = v
	}
	if v, ok := repo.(mailExportStore); ok {
		s.mailExportStore = v
	}
	if v, ok := repo.(mailFlagStore); ok {
		s.mailFlagStore = v
	}
	if v, ok := repo.(mailReplyIDStore); ok {
		s.mailReplyIDStore = v
	}
	if v, ok := repo.(mailReplyTargetStore); ok {
		s.mailReplyTargetStore = v
	}
	if v, ok := repo.(mailSenderTrustStore); ok {
		s.mailSenderTrustStore = v
	}
	if v, ok := repo.(mailSignatureStore); ok {
		s.mailSignatureStore = v
	}
	if v, ok := repo.(mailSummaryStore); ok {
		s.mailSummaryStore = v
	}
	if v, ok := repo.(mailThreadStore); ok {
		s.mailThreadStore = v
	}
	if v, ok := repo.(mailThreadTagStore); ok {
		s.mailThreadTagStore = v
	}
	if v, ok := repo.(manualApplicationStore); ok {
		s.manualApplicationStore = v
	}
	if v, ok := repo.(mockInterviewStore); ok {
		s.mockInterviewStore = v
	}
	if v, ok := repo.(networkCrmStore); ok {
		s.networkCrmStore = v
	}
	if v, ok := repo.(notificationEmailEnqueuer); ok {
		s.notificationEmailEnqueuer = v
	}
	if v, ok := repo.(oauthStore); ok {
		s.oauthStore = v
	}
	if v, ok := repo.(offerLifecycleStore); ok {
		s.offerLifecycleStore = v
	}
	if v, ok := repo.(onboardingDeviceStore); ok {
		s.onboardingDeviceStore = v
	}
	if v, ok := repo.(outboundMailCounter); ok {
		s.outboundMailCounter = v
	}
	if v, ok := repo.(pipelinePolicyStore); ok {
		s.pipelinePolicyStore = v
	}
	if v, ok := repo.(pipelineVelocityStore); ok {
		s.pipelineVelocityStore = v
	}
	if v, ok := repo.(preferenceEditStore); ok {
		s.preferenceEditStore = v
	}
	if v, ok := repo.(profileFillStore); ok {
		s.profileFillStore = v
	}
	if v, ok := repo.(profilePatchStore); ok {
		s.profilePatchStore = v
	}
	if v, ok := repo.(reapplyHistoryStore); ok {
		s.reapplyHistoryStore = v
	}
	if v, ok := repo.(resumeSnapshotStore); ok {
		s.resumeSnapshotStore = v
	}
	if v, ok := repo.(roleStore); ok {
		s.roleStore = v
	}
	if v, ok := repo.(savedSameJobStore); ok {
		s.savedSameJobStore = v
	}
	if v, ok := repo.(emailApplyRepairStore); ok {
		s.emailApplyRepairStore = v
	}
	if v, ok := repo.(offerShareStore); ok {
		s.offerShareStore = v
	}
	if v, ok := repo.(searchFunnelStore); ok {
		s.searchFunnelStore = v
	}
	if v, ok := repo.(sentDatesStore); ok {
		s.sentDatesStore = v
	}
	if v, ok := repo.(telegramLinkReader); ok {
		s.telegramLinkReader = v
	}
	if v, ok := repo.(telegramStore); ok {
		s.telegramStore = v
	}
	if v, ok := repo.(trackedApplicationAdvancer); ok {
		s.trackedApplicationAdvancer = v
	}
	if v, ok := repo.(trackedJobFinder); ok {
		s.trackedJobFinder = v
	}
	if v, ok := repo.(unansweredApplicationsCloser); ok {
		s.unansweredApplicationsCloser = v
	}
	if v, ok := repo.(usageReleaser); ok {
		s.usageReleaser = v
	}
	if v, ok := repo.(usageStore); ok {
		s.usageStore = v
	}
	if v, ok := repo.(waitingMatchesLister); ok {
		s.waitingMatchesLister = v
	}
	if v, ok := repo.(weeklyReportStore); ok {
		s.weeklyReportStore = v
	}
	if v, ok := repo.(withdrawalContactStore); ok {
		s.withdrawalContactStore = v
	}
	if v, ok := repo.(workSearchStore); ok {
		s.workSearchStore = v
	}
	return s
}

func (h *Handler) storesView() *handlerStores {
	if h == nil {
		return &handlerStores{}
	}
	if s := h.stores.Load(); s != nil {
		return s
	}
	s := newHandlerStores(h.repo)
	if h.stores.CompareAndSwap(nil, s) {
		return s
	}
	return h.stores.Load()
}

// Compile-time checks ensure *Repository satisfies every domain store capability.
var (
	_ adminOpsStore                  = (*Repository)(nil)
	_ aiApplyAnalyticsStore          = (*Repository)(nil)
	_ aiApplyAnswerStore             = (*Repository)(nil)
	_ aiApplyClaimPriorStore         = (*Repository)(nil)
	_ aiApplyCredentialsStore        = (*Repository)(nil)
	_ aiApplyEmailCancelStore        = (*Repository)(nil)
	_ aiApplyEmailPacingStore        = (*Repository)(nil)
	_ aiApplyInterruptedRequeueStore = (*Repository)(nil)
	_ aiApplyLearningStore           = (*Repository)(nil)
	_ aiApplyNeedsYouStore           = (*Repository)(nil)
	_ aiApplyPacingAdminStore        = (*Repository)(nil)
	_ aiApplyPacingStore             = (*Repository)(nil)
	_ aiApplyPriorityStore           = (*Repository)(nil)
	_ aiApplyQueueHoldStore          = (*Repository)(nil)
	_ aiApplyRanStore                = (*Repository)(nil)
	_ aiApplyReadinessRequestsStore  = (*Repository)(nil)
	_ aiApplyReviewStore             = (*Repository)(nil)
	_ aiApplyScreenshotStore         = (*Repository)(nil)
	_ aiApplyStartsPruner            = (*Repository)(nil)
	_ aiApplyStore                   = (*Repository)(nil)
	_ aiApplyTrialReader             = (*Repository)(nil)
	_ aiApplySweepStore              = (*Repository)(nil)
	_ applicantPhotoPurger           = (*Repository)(nil)
	_ applicantPhotoStore            = (*Repository)(nil)
	_ applicationDatedCreator        = (*Repository)(nil)
	_ applicationFollowUpWriter      = (*Repository)(nil)
	_ applicationForJobReader        = (*Repository)(nil)
	_ applicationLeadDefaultsStore   = (*Repository)(nil)
	_ applicationPageReader          = (*Repository)(nil)
	_ applyIdentityStore             = (*Repository)(nil)
	_ atsTelemetryStore              = (*Repository)(nil)
	_ autoApplyAdminStatsStore       = (*Repository)(nil)
	_ batchApplicationEventsStore    = (*Repository)(nil)
	_ bounceSuppressionStore         = (*Repository)(nil)
	_ captureUndoStore               = (*Repository)(nil)
	_ companyLogoStore               = (*Repository)(nil)
	_ companyOpeningsStore           = (*Repository)(nil)
	_ contactFollowUpWriter          = (*Repository)(nil)
	_ contactLeadFieldsStore         = (*Repository)(nil)
	_ contactStore                   = (*Repository)(nil)
	_ coverLetterAttacher            = (*Repository)(nil)
	_ creditSnapshotReader           = (*Repository)(nil)
	_ dailyPlanStatsStore            = (*Repository)(nil)
	_ deviceNotesStore               = (*Repository)(nil)
	_ emailApplySendGuardStore       = (*Repository)(nil)
	_ emailThreadLister              = (*Repository)(nil)
	_ expiredRecordsPruner           = (*Repository)(nil)
	_ extensionAttributionStore      = (*Repository)(nil)
	_ extensionCatalogMatcher        = (*Repository)(nil)
	_ extensionCompanyContactsStore  = (*Repository)(nil)
	_ extensionConnectionStore       = (*Repository)(nil)
	_ extensionDataStore             = (*Repository)(nil)
	_ extensionRelatedAppsStore      = (*Repository)(nil)
	_ featureOffersPrepStore         = (*Repository)(nil)
	_ featurePipelineStore           = (*Repository)(nil)
	_ fileStoreSetter                = (*Repository)(nil)
	_ followUpContactStore           = (*Repository)(nil)
	_ followUpCountStore             = (*Repository)(nil)
	_ followUpHistoryStore           = (*Repository)(nil)
	_ followUpQueueStore             = (*Repository)(nil)
	_ inProgressReminderStore        = (*Repository)(nil)
	_ interviewDebriefStore          = (*Repository)(nil)
	_ interviewEventReopener         = (*Repository)(nil)
	_ interviewLoopApplicationsStore = (*Repository)(nil)
	_ interviewPrepExtrasStore       = (*Repository)(nil)
	_ interviewReminderDeliveryStore = (*Repository)(nil)
	_ jobTargetStore                 = (*Repository)(nil)
	_ jobTrackedStore                = (*Repository)(nil)
	_ jobVisibilityStore             = (*Repository)(nil)
	_ jobsForMatchByOwnerStore       = (*Repository)(nil)
	_ kitStore                       = (*Repository)(nil)
	_ mailExportStore                = (*Repository)(nil)
	_ mailFlagStore                  = (*Repository)(nil)
	_ mailReplyIDStore               = (*Repository)(nil)
	_ mailReplyTargetStore           = (*Repository)(nil)
	_ mailSenderTrustStore           = (*Repository)(nil)
	_ mailSignatureStore             = (*Repository)(nil)
	_ mailSummaryStore               = (*Repository)(nil)
	_ mailThreadStore                = (*Repository)(nil)
	_ mailThreadTagStore             = (*Repository)(nil)
	_ manualApplicationStore         = (*Repository)(nil)
	_ mockInterviewStore             = (*Repository)(nil)
	_ networkCrmStore                = (*Repository)(nil)
	_ notificationEmailEnqueuer      = (*Repository)(nil)
	_ oauthStore                     = (*Repository)(nil)
	_ emailApplyRepairStore          = (*Repository)(nil)
	_ offerShareStore                = (*Repository)(nil)
	_ offerLifecycleStore            = (*Repository)(nil)
	_ onboardingDeviceStore          = (*Repository)(nil)
	_ outboundMailCounter            = (*Repository)(nil)
	_ pipelinePolicyStore            = (*Repository)(nil)
	_ pipelineVelocityStore          = (*Repository)(nil)
	_ preferenceEditStore            = (*Repository)(nil)
	_ profileFillStore               = (*Repository)(nil)
	_ profilePatchStore              = (*Repository)(nil)
	_ reapplyHistoryStore            = (*Repository)(nil)
	_ resumeSnapshotStore            = (*Repository)(nil)
	_ roleStore                      = (*Repository)(nil)
	_ savedSameJobStore              = (*Repository)(nil)
	_ searchFunnelStore              = (*Repository)(nil)
	_ sentDatesStore                 = (*Repository)(nil)
	_ telegramLinkReader             = (*Repository)(nil)
	_ telegramStore                  = (*Repository)(nil)
	_ trackedApplicationAdvancer     = (*Repository)(nil)
	_ trackedJobFinder               = (*Repository)(nil)
	_ unansweredApplicationsCloser   = (*Repository)(nil)
	_ usageReleaser                  = (*Repository)(nil)
	_ usageStore                     = (*Repository)(nil)
	_ waitingMatchesLister           = (*Repository)(nil)
	_ weeklyReportStore              = (*Repository)(nil)
	_ withdrawalContactStore         = (*Repository)(nil)
	_ workSearchStore                = (*Repository)(nil)
)
