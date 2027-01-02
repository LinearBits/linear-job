package jobs

// bindCap resolves an optional domain store capability implemented by repo once
// at binding time so request handlers never perform ad-hoc h.repo.(...) asserts.
func bindCap[T any](repo Store) T {
	var zero T
	if v, ok := repo.(T); ok {
		return v
	}
	return zero
}

// storeCapability resolves an elastic domain capability interface on h.repo.
// New feature modules define their own narrow store interface (plus a
// compile-time var _ iface = (*Repository)(nil) check in their own file) and
// call storeCapability without editing handlerStores.
func storeCapability[T any](h *Handler) (T, bool) {
	var zero T
	if h == nil || h.repo == nil {
		return zero, false
	}
	v, ok := h.repo.(T)
	return v, ok
}

// handlerStores caches typed store capabilities implemented by Handler.repo
// once at construction (or lazily on first access for struct-literal handlers
// in unit tests).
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
	emailApplyRepairStore          emailApplyRepairStore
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
	offerShareStore                offerShareStore
	onboardingDeviceStore          onboardingDeviceStore
	outboundMailCounter            outboundMailCounter
	pipelinePolicyStore            pipelinePolicyStore
	pipelineVelocityStore          pipelineVelocityStore
	preferenceEditStore            preferenceEditStore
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
	if repo == nil {
		return &handlerStores{}
	}
	return &handlerStores{
		activeEmailApplyOpStore:        bindCap[activeEmailApplyOpStore](repo),
		adminOpsStore:                  bindCap[adminOpsStore](repo),
		aiApplyAnalyticsStore:          bindCap[aiApplyAnalyticsStore](repo),
		aiApplyAnswerStore:             bindCap[aiApplyAnswerStore](repo),
		aiApplyClaimPriorStore:         bindCap[aiApplyClaimPriorStore](repo),
		aiApplyCredentialsStore:        bindCap[aiApplyCredentialsStore](repo),
		aiApplyEmailCancelStore:        bindCap[aiApplyEmailCancelStore](repo),
		aiApplyEmailPacingStore:        bindCap[aiApplyEmailPacingStore](repo),
		aiApplyInterruptedRequeueStore: bindCap[aiApplyInterruptedRequeueStore](repo),
		aiApplyLearningStore:           bindCap[aiApplyLearningStore](repo),
		aiApplyNeedsYouStore:           bindCap[aiApplyNeedsYouStore](repo),
		aiApplyPacingAdminStore:        bindCap[aiApplyPacingAdminStore](repo),
		aiApplyPacingStore:             bindCap[aiApplyPacingStore](repo),
		aiApplyPriorityStore:           bindCap[aiApplyPriorityStore](repo),
		aiApplyQueueHoldStore:          bindCap[aiApplyQueueHoldStore](repo),
		aiApplyRanStore:                bindCap[aiApplyRanStore](repo),
		aiApplyReadinessRequestsStore:  bindCap[aiApplyReadinessRequestsStore](repo),
		aiApplyReviewStore:             bindCap[aiApplyReviewStore](repo),
		aiApplyScreenshotStore:         bindCap[aiApplyScreenshotStore](repo),
		aiApplyStartsPruner:            bindCap[aiApplyStartsPruner](repo),
		aiApplyStore:                   bindCap[aiApplyStore](repo),
		aiApplyTrialReader:             bindCap[aiApplyTrialReader](repo),
		aiApplySweepStore:              bindCap[aiApplySweepStore](repo),
		applicantPhotoPurger:           bindCap[applicantPhotoPurger](repo),
		applicantPhotoStore:            bindCap[applicantPhotoStore](repo),
		applicationDatedCreator:        bindCap[applicationDatedCreator](repo),
		applicationFollowUpWriter:      bindCap[applicationFollowUpWriter](repo),
		applicationForJobReader:        bindCap[applicationForJobReader](repo),
		applicationLeadDefaultsStore:   bindCap[applicationLeadDefaultsStore](repo),
		applicationPageReader:          bindCap[applicationPageReader](repo),
		applyIdentityStore:             bindCap[applyIdentityStore](repo),
		atsTelemetryStore:              bindCap[atsTelemetryStore](repo),
		autoApplyAdminStatsStore:       bindCap[autoApplyAdminStatsStore](repo),
		batchApplicationEventsStore:    bindCap[batchApplicationEventsStore](repo),
		bounceSuppressionStore:         bindCap[bounceSuppressionStore](repo),
		captureUndoStore:               bindCap[captureUndoStore](repo),
		companyLogoStore:               bindCap[companyLogoStore](repo),
		companyOpeningsStore:           bindCap[companyOpeningsStore](repo),
		contactFollowUpWriter:          bindCap[contactFollowUpWriter](repo),
		contactLeadFieldsStore:         bindCap[contactLeadFieldsStore](repo),
		contactStore:                   bindCap[contactStore](repo),
		coverLetterAttacher:            bindCap[coverLetterAttacher](repo),
		creditSnapshotReader:           bindCap[creditSnapshotReader](repo),
		dailyPlanStatsStore:            bindCap[dailyPlanStatsStore](repo),
		deviceNotesStore:               bindCap[deviceNotesStore](repo),
		emailApplyRepairStore:          bindCap[emailApplyRepairStore](repo),
		emailApplySendGuardStore:       bindCap[emailApplySendGuardStore](repo),
		emailThreadLister:              bindCap[emailThreadLister](repo),
		expiredRecordsPruner:           bindCap[expiredRecordsPruner](repo),
		extensionAttributionStore:      bindCap[extensionAttributionStore](repo),
		extensionCatalogMatcher:        bindCap[extensionCatalogMatcher](repo),
		extensionCompanyContactsStore:  bindCap[extensionCompanyContactsStore](repo),
		extensionConnectionStore:       bindCap[extensionConnectionStore](repo),
		extensionDataStore:             bindCap[extensionDataStore](repo),
		extensionRelatedAppsStore:      bindCap[extensionRelatedAppsStore](repo),
		featureOffersPrepStore:         bindCap[featureOffersPrepStore](repo),
		featurePipelineStore:           bindCap[featurePipelineStore](repo),
		fileStoreSetter:                bindCap[fileStoreSetter](repo),
		followUpContactStore:           bindCap[followUpContactStore](repo),
		followUpCountStore:             bindCap[followUpCountStore](repo),
		followUpHistoryStore:           bindCap[followUpHistoryStore](repo),
		followUpQueueStore:             bindCap[followUpQueueStore](repo),
		inProgressReminderStore:        bindCap[inProgressReminderStore](repo),
		interviewDebriefStore:          bindCap[interviewDebriefStore](repo),
		interviewEventReopener:         bindCap[interviewEventReopener](repo),
		interviewLoopApplicationsStore: bindCap[interviewLoopApplicationsStore](repo),
		interviewPrepExtrasStore:       bindCap[interviewPrepExtrasStore](repo),
		interviewReminderDeliveryStore: bindCap[interviewReminderDeliveryStore](repo),
		jobTargetStore:                 bindCap[jobTargetStore](repo),
		jobTrackedStore:                bindCap[jobTrackedStore](repo),
		jobVisibilityStore:             bindCap[jobVisibilityStore](repo),
		jobsForMatchByOwnerStore:       bindCap[jobsForMatchByOwnerStore](repo),
		kitStore:                       bindCap[kitStore](repo),
		mailExportStore:                bindCap[mailExportStore](repo),
		mailFlagStore:                  bindCap[mailFlagStore](repo),
		mailReplyIDStore:               bindCap[mailReplyIDStore](repo),
		mailReplyTargetStore:           bindCap[mailReplyTargetStore](repo),
		mailSenderTrustStore:           bindCap[mailSenderTrustStore](repo),
		mailSignatureStore:             bindCap[mailSignatureStore](repo),
		mailSummaryStore:               bindCap[mailSummaryStore](repo),
		mailThreadStore:                bindCap[mailThreadStore](repo),
		mailThreadTagStore:             bindCap[mailThreadTagStore](repo),
		manualApplicationStore:         bindCap[manualApplicationStore](repo),
		mockInterviewStore:             bindCap[mockInterviewStore](repo),
		networkCrmStore:                bindCap[networkCrmStore](repo),
		notificationEmailEnqueuer:      bindCap[notificationEmailEnqueuer](repo),
		oauthStore:                     bindCap[oauthStore](repo),
		offerLifecycleStore:            bindCap[offerLifecycleStore](repo),
		offerShareStore:                bindCap[offerShareStore](repo),
		onboardingDeviceStore:          bindCap[onboardingDeviceStore](repo),
		outboundMailCounter:            bindCap[outboundMailCounter](repo),
		pipelinePolicyStore:            bindCap[pipelinePolicyStore](repo),
		pipelineVelocityStore:          bindCap[pipelineVelocityStore](repo),
		preferenceEditStore:            bindCap[preferenceEditStore](repo),
		profileFillStore:               bindCap[profileFillStore](repo),
		profilePatchStore:              bindCap[profilePatchStore](repo),
		reapplyHistoryStore:            bindCap[reapplyHistoryStore](repo),
		resumeSnapshotStore:            bindCap[resumeSnapshotStore](repo),
		roleStore:                      bindCap[roleStore](repo),
		savedSameJobStore:              bindCap[savedSameJobStore](repo),
		searchFunnelStore:              bindCap[searchFunnelStore](repo),
		sentDatesStore:                 bindCap[sentDatesStore](repo),
		telegramLinkReader:             bindCap[telegramLinkReader](repo),
		telegramStore:                  bindCap[telegramStore](repo),
		trackedApplicationAdvancer:     bindCap[trackedApplicationAdvancer](repo),
		trackedJobFinder:               bindCap[trackedJobFinder](repo),
		unansweredApplicationsCloser:   bindCap[unansweredApplicationsCloser](repo),
		usageReleaser:                  bindCap[usageReleaser](repo),
		usageStore:                     bindCap[usageStore](repo),
		waitingMatchesLister:           bindCap[waitingMatchesLister](repo),
		weeklyReportStore:              bindCap[weeklyReportStore](repo),
		withdrawalContactStore:         bindCap[withdrawalContactStore](repo),
		workSearchStore:                bindCap[workSearchStore](repo),
	}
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
	_ emailApplyRepairStore          = (*Repository)(nil)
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
	_ offerLifecycleStore            = (*Repository)(nil)
	_ offerShareStore                = (*Repository)(nil)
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
