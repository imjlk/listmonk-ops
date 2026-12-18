import {
	deleteBounceById,
	deleteBounces,
	deleteCampaignAnalyticsByType,
	deleteGcSubscribers,
	deleteUnconfirmedSubscriptions,
	getAboutInfo,
	getBounceById,
	getBounces,
	getDashboardCharts,
	getDashboardCounts,
	getImportSubscribers,
	getImportSubscriberLogs,
	getLogs,
	getServerConfig,
	getSettings,
	importSubscribers,
	reloadApp,
	stopImportSubscribers,
	testSmtpSettings,
	transactWithSubscriber,
	updateSettings,
} from "../../generated/sdk.gen";
import type * as t from "../../generated/types.gen";
import type {
	BounceListOptions,
	EnhancedListmonkClient,
	ImportStartParams,
	TransactionalSendParams,
} from "./contracts";
import type { SdkOptions } from "./crud";
import type { CrudResult } from "./response";
import { normalizeListResult, transformResponse } from "./response";
import { assertNoRedactedSettingsPlaceholders } from "./settings-redaction";
import { explainSettingsUpdateError } from "./settings-update-errors";

export function createImportOperations(
	sdkOptions: SdkOptions,
): EnhancedListmonkClient["import"] {
	return {
		async get() {
			const result = await getImportSubscribers(sdkOptions);
			return (await transformResponse(
				result,
			)) as CrudResult<t.ImportStatus>;
		},
		async stop() {
			const result = await stopImportSubscribers(sdkOptions);
			return (await transformResponse(
				result,
			)) as CrudResult<t.ImportStatus>;
		},
		async logs() {
			const result = await getImportSubscriberLogs(sdkOptions);
			return (await transformResponse(result)) as CrudResult<string>;
		},
		async start(params: ImportStartParams) {
			const importParams = {
				mode: params.mode,
				delim: params.delim,
				lists: params.lists,
				overwrite: params.overwrite,
				...(params.subscription_status && {
					subscription_status: params.subscription_status,
				}),
			};
			const result = await importSubscribers({
				...sdkOptions,
				body: {
					params: JSON.stringify(importParams),
					file: params.file,
				},
			});
			return (await transformResponse(
				result,
			)) as CrudResult<t.ImportStatus>;
		},
	};
}

export function createBounceOperations(
	sdkOptions: SdkOptions,
): EnhancedListmonkClient["bounce"] {
	return {
		async list(options?: BounceListOptions) {
			const mergedOptions = options
				? { ...sdkOptions, query: options }
				: sdkOptions;
			const result = await getBounces(mergedOptions);
			return normalizeListResult<t.Bounce>(await transformResponse(result));
		},
		async getById(options: { path: { id: number } }) {
			const result = await getBounceById({ ...sdkOptions, ...options });
			return (await transformResponse(result)) as CrudResult<t.Bounce>;
		},
		async delete(options: { query: { all?: boolean; id?: string } }) {
			const result = await deleteBounces({ ...sdkOptions, ...options });
			return (await transformResponse(result)) as CrudResult<boolean>;
		},
		async deleteById(options: { path: { id: number } }) {
			const result = await deleteBounceById({ ...sdkOptions, ...options });
			return (await transformResponse(result)) as CrudResult<boolean>;
		},
	};
}

export function createMaintenanceOperations(
	sdkOptions: SdkOptions,
): EnhancedListmonkClient["maintenance"] {
	return {
		async gcSubscribers(options: { path: { type: "orphan" | "blocklisted" } }) {
			const result = await deleteGcSubscribers({
				...sdkOptions,
				path: options.path,
			});
			return (await transformResponse(result)) as CrudResult<{
				count?: number;
			}>;
		},
		async gcUnconfirmedSubscriptions(options: {
			query: { before_date: string };
		}) {
			const result = await deleteUnconfirmedSubscriptions({
				...sdkOptions,
				query: options.query,
			});
			return (await transformResponse(result)) as CrudResult<{
				count?: number;
			}>;
		},
		async gcAnalytics(options: {
			path: { type: "all" | "views" | "clicks" };
			query: { before_date: string };
		}) {
			const result = await deleteCampaignAnalyticsByType({
				...sdkOptions,
				path: options.path,
				query: options.query,
			});
			return (await transformResponse(result)) as CrudResult<boolean>;
		},
	};
}

export function createTransactionalOperations(
	sdkOptions: SdkOptions,
): EnhancedListmonkClient["transactional"] {
	return {
		async send(options: TransactionalSendParams) {
			const result = await transactWithSubscriber({
				...sdkOptions,
				body: options,
			});
			return (await transformResponse(result)) as CrudResult<boolean>;
		},
	};
}

export function createSettingsOperations(
	sdkOptions: SdkOptions,
): EnhancedListmonkClient["settings"] {
	return {
		async get() {
			const result = await getSettings(sdkOptions);
			return (await transformResponse(result)) as CrudResult<t.Settings>;
		},
		async update(options: { body: Record<string, unknown> }) {
			assertNoRedactedSettingsPlaceholders(options.body, "update");
			const result = await updateSettings({ ...sdkOptions, ...options });
			// `{ needs_restart: true }` when a running campaign defers the restart.
			return explainSettingsUpdateError(
				(await transformResponse(result)) as CrudResult<
					boolean | { needs_restart: boolean }
				>,
			);
		},
		async testSmtp(options: { body: Record<string, unknown> }) {
			assertNoRedactedSettingsPlaceholders(options.body, "test SMTP");
			const result = await testSmtpSettings({ ...sdkOptions, ...options });
			// The generated type says boolean; Listmonk 6.2 answers with log lines.
			return (await transformResponse(result)) as CrudResult<string[]>;
		},
	};
}

export function createDashboardOperations(
	sdkOptions: SdkOptions,
): EnhancedListmonkClient["dashboard"] {
	return {
		async getCharts(options?: { query?: { type?: string } }) {
			const mergedOptions = options ? { ...sdkOptions, ...options } : sdkOptions;
			const result = await getDashboardCharts(mergedOptions);
			return (await transformResponse(
				result,
			)) as CrudResult<t.DashboardChart>;
		},
		async getCounts() {
			const result = await getDashboardCounts(sdkOptions);
			return (await transformResponse(
				result,
			)) as CrudResult<t.DashboardCount>;
		},
	};
}

export function createSystemOperations(
	sdkOptions: SdkOptions,
): EnhancedListmonkClient["system"] {
	return {
		async getAbout() {
			const result = await getAboutInfo(sdkOptions);
			return (await transformResponse(result)) as CrudResult<t.About>;
		},
		async getConfig() {
			const result = await getServerConfig(sdkOptions);
			return (await transformResponse(
				result,
			)) as CrudResult<t.ServerConfig>;
		},
		async getLogs() {
			const result = await getLogs(sdkOptions);
			return (await transformResponse(result)) as CrudResult<string[]>;
		},
		async reload() {
			const result = await reloadApp(sdkOptions);
			return (await transformResponse(result)) as CrudResult<boolean>;
		},
	};
}
