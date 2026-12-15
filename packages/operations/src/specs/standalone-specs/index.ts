export * from "./list-specs";
export * from "./subscriber-specs";
export * from "./system-specs";
export * from "./settings-specs";
export * from "./campaign-specs";
export * from "./dashboard-specs";
export * from "./template-specs";
export * from "./maintenance-specs";
export * from "./media-specs";
export * from "./bounces-specs";
export * from "./ops-specs";
export * from "./abtest-specs";

import {
	listsCreateOperationSpec,
	listsUpdateOperationSpec,
	listsDeleteOperationSpec,
} from "./list-specs";
import {
	subscribersCreateOperationSpec,
	subscribersUpdateOperationSpec,
	subscribersDeleteOperationSpec,
	subscribersAddToListsOperationSpec,
	subscribersRemoveFromListsOperationSpec,
	subscribersUnsubscribeFromListsOperationSpec,
	subscribersUnblocklistOperationSpec,
	subscribersImportStartOperationSpec,
	subscribersImportStatusOperationSpec,
	subscribersImportStopOperationSpec,
	subscribersImportLogsOperationSpec,
	subscribersExportOperationSpec,
} from "./subscriber-specs";
import {
	systemAboutOperationSpec,
	systemLogsOperationSpec,
	systemReloadOperationSpec,
} from "./system-specs";
import { settingsGetOperationSpec } from "./settings-specs";
import {
	maintenanceGcSubscribersOperationSpec,
	maintenanceGcUnconfirmedOperationSpec,
	maintenanceGcAnalyticsOperationSpec,
} from "./maintenance-specs";
import { settingsTestSmtpOperationSpec } from "./settings-specs";
import { campaignsArchiveOperationSpec } from "./campaign-specs";
import { subscribersSendOptinOperationSpec } from "./subscriber-specs";
import {
	dashboardCountsOperationSpec,
	dashboardChartsOperationSpec,
} from "./dashboard-specs";
import {
	campaignsCreateOperationSpec,
	campaignsUpdateOperationSpec,
	campaignsDeleteOperationSpec,
	campaignsPauseOperationSpec,
	campaignsUnscheduleOperationSpec,
	campaignsCloneOperationSpec,
	campaignsPreviewOperationSpec,
	campaignsTestOperationSpec,
	campaignsAnalyticsOperationSpec,
} from "./campaign-specs";
import {
	templatesCreateOperationSpec,
	templatesUpdateOperationSpec,
	templatesDeleteOperationSpec,
	templatesSetDefaultOperationSpec,
	templatesReconcileOperationSpec,
	templatesPreviewOperationSpec,
	templatesCheckOperationSpec,
	templatesResolveOperationSpec,
} from "./template-specs";
import {
	mediaDeleteOperationSpec,
	mediaUploadOperationSpec,
} from "./media-specs";
import {
	bouncesListOperationSpec,
	bouncesGetOperationSpec,
	bouncesDeleteOperationSpec,
	bouncesPruneOperationSpec,
	subscribersBouncesGetOperationSpec,
	subscribersBouncesDeleteOperationSpec,
} from "./bounces-specs";
import {
	opsCampaignReviewOperationSpec,
	opsSegmentDriftOperationSpec,
	opsDailyDigestOperationSpec,
	opsHealthOperationSpec,
	opsDeliverabilityGuardOperationSpec,
	opsSubscriberHygieneOperationSpec,
	opsTemplateRegistrySyncOperationSpec,
	opsTemplateRegistryHistoryOperationSpec,
	opsTemplateRegistryPromoteOperationSpec,
	opsTemplateRegistryRollbackOperationSpec,
} from "./ops-specs";
import {
	abTestListOperationSpec,
	abTestGetOperationSpec,
	abTestConversionRecordOperationSpec,
	abTestCreateOperationSpec,
	abTestAnalyzeOperationSpec,
	abTestLaunchOperationSpec,
	abTestStopOperationSpec,
	abTestDeleteOperationSpec,
	abTestRecommendSampleSizeOperationSpec,
	abTestDeployWinnerOperationSpec,
	abTestRunOperationSpec,
	abTestTickOperationSpec,
	abTestReconcileOperationSpec,
	abTestExportAssignmentOperationSpec,
	abTestSyncOptOutsOperationSpec,
} from "./abtest-specs";

export const standaloneOperationSpecs = [
	templatesReconcileOperationSpec,
	templatesCreateOperationSpec,
	templatesUpdateOperationSpec,
	templatesDeleteOperationSpec,
	templatesSetDefaultOperationSpec,
	templatesPreviewOperationSpec,
	templatesCheckOperationSpec,
	templatesResolveOperationSpec,
	listsCreateOperationSpec,
	listsUpdateOperationSpec,
	listsDeleteOperationSpec,
	subscribersCreateOperationSpec,
	subscribersUpdateOperationSpec,
	subscribersDeleteOperationSpec,
	subscribersAddToListsOperationSpec,
	subscribersRemoveFromListsOperationSpec,
	subscribersUnsubscribeFromListsOperationSpec,
	subscribersUnblocklistOperationSpec,
	subscribersImportStartOperationSpec,
	subscribersImportStatusOperationSpec,
	subscribersImportStopOperationSpec,
	subscribersImportLogsOperationSpec,
	subscribersExportOperationSpec,
	campaignsCreateOperationSpec,
	campaignsUpdateOperationSpec,
	campaignsDeleteOperationSpec,
	campaignsPauseOperationSpec,
	campaignsUnscheduleOperationSpec,
	campaignsCloneOperationSpec,
	campaignsPreviewOperationSpec,
	campaignsTestOperationSpec,
	campaignsAnalyticsOperationSpec,
	dashboardCountsOperationSpec,
	dashboardChartsOperationSpec,
	mediaDeleteOperationSpec,
	mediaUploadOperationSpec,
	opsCampaignReviewOperationSpec,
	opsSegmentDriftOperationSpec,
	opsDailyDigestOperationSpec,
	opsHealthOperationSpec,
	opsDeliverabilityGuardOperationSpec,
	opsSubscriberHygieneOperationSpec,
	opsTemplateRegistrySyncOperationSpec,
	opsTemplateRegistryHistoryOperationSpec,
	opsTemplateRegistryPromoteOperationSpec,
	opsTemplateRegistryRollbackOperationSpec,
	abTestListOperationSpec,
	abTestGetOperationSpec,
	abTestConversionRecordOperationSpec,
	abTestCreateOperationSpec,
	abTestAnalyzeOperationSpec,
	abTestLaunchOperationSpec,
	abTestStopOperationSpec,
	abTestDeleteOperationSpec,
	abTestRecommendSampleSizeOperationSpec,
	abTestDeployWinnerOperationSpec,
	abTestRunOperationSpec,
	abTestTickOperationSpec,
	abTestReconcileOperationSpec,
	abTestExportAssignmentOperationSpec,
	abTestSyncOptOutsOperationSpec,
	bouncesListOperationSpec,
	bouncesGetOperationSpec,
	bouncesDeleteOperationSpec,
	bouncesPruneOperationSpec,
	systemAboutOperationSpec,
	systemLogsOperationSpec,
	systemReloadOperationSpec,
	campaignsArchiveOperationSpec,
	subscribersSendOptinOperationSpec,
	settingsGetOperationSpec,
	maintenanceGcSubscribersOperationSpec,
	maintenanceGcUnconfirmedOperationSpec,
	settingsTestSmtpOperationSpec,
	subscribersBouncesGetOperationSpec,
	subscribersBouncesDeleteOperationSpec,
	maintenanceGcAnalyticsOperationSpec,
] as const;

/** @deprecated Use `standaloneOperationSpecs`. */
export const experimentalStandaloneOperationSpecs = standaloneOperationSpecs;
