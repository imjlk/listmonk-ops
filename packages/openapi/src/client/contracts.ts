import type { ListmonkReadiness, ReadinessResource } from "./readiness";
import type { GetCampaignsData } from "./campaign-query";
import type * as t from "../../generated/types.gen";
import type { ListmonkConfig } from "../config";
import type { CrudOperations } from "./crud";
import type { CrudResult, FlattenedResponse, ListResult } from "./response";

type GetData<T> = Omit<T, "url" | "body" | "path">;
type GetByIdData<T> = Omit<T, "url" | "body" | "query">;
type CreateData<T> = Omit<T, "url" | "path" | "query">;
type UpdateData<T> = Omit<T, "url" | "query">;
type DeleteData<T> = Omit<T, "url" | "body" | "query">;

type ResourceTypes<TCreate, TGet, TGetById, TUpdate, TDelete> = {
	create: CreateData<TCreate>;
	get: GetData<TGet>;
	getById: GetByIdData<TGetById>;
	update: UpdateData<TUpdate>;
	delete: DeleteData<TDelete>;
};

type ListTypes = ResourceTypes<
	t.CreateListData,
	t.GetListsData,
	t.GetListByIdData,
	t.UpdateListByIdData,
	t.DeleteListByIdData
>;

type CampaignTypes = ResourceTypes<
	t.CreateCampaignData,
	GetCampaignsData,
	t.GetCampaignByIdData,
	t.UpdateCampaignByIdData,
	t.DeleteCampaignByIdData
>;

type SubscriberTypes = ResourceTypes<
	t.CreateSubscriberData,
	t.GetSubscribersData,
	t.GetSubscriberByIdData,
	t.UpdateSubscriberByIdData,
	t.DeleteSubscriberByIdData
>;

type TemplateTypes = ResourceTypes<
	t.CreateTemplateData,
	t.GetTemplatesData,
	t.GetTemplateByIdData,
	t.UpdateTemplateByIdData,
	t.DeleteTemplateByIdData
>;

export interface TemplateOperations
	extends CrudOperations<
		t.Template,
		TemplateTypes["create"],
		TemplateTypes["update"],
		TemplateTypes["get"],
		TemplateTypes["getById"],
		TemplateTypes["delete"]
	> {
	setAsDefault(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<unknown>>;
	/**
	 * Renders the stored template to HTML. The endpoint answers with the
	 * rendered document rather than a JSON envelope.
	 */
	preview(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<string>>;
}

/** Listmonk user role, served by endpoints missing from the upstream OpenAPI document. */
export interface UserRole {
	id: number;
	created_at?: string;
	updated_at?: string;
	type?: string;
	name: string;
	permissions: string[];
}

/** Request body for the overlay-documented `/roles/users` routes. */
export type UserRoleInput = t.UserRoleInput;

export interface UserRoleOperations {
	list(): Promise<ListResult<UserRole>>;
	create(options: { body: UserRoleInput }): Promise<CrudResult<UserRole>>;
	update(options: {
		path: { id: number };
		body: UserRoleInput;
	}): Promise<CrudResult<UserRole>>;
}

export interface SubscriberOperations
	extends CrudOperations<
		Subscriber,
		SubscriberTypes["create"],
		SubscriberTypes["update"],
		SubscriberTypes["get"],
		SubscriberTypes["getById"],
		SubscriberTypes["delete"]
	> {
	/**
	 * Reads a subscriber page without the tolerant list-payload normalization
	 * used by `list`, for callers that must validate completeness themselves.
	 */
	listRaw?(
		options?: Omit<t.GetSubscribersData, "url" | "body" | "path">,
	): Promise<CrudResult<unknown>>;
	patch(options: Omit<t.PatchSubscriberByIdData, "url">): Promise<CrudResult<Subscriber>>;
	manageLists(options: {
		body: {
			action?: "add" | "remove" | "unsubscribe";
			target_list_ids?: number[];
			query?: string;
			ids?: number[];
		};
	}): Promise<FlattenedResponse<boolean>>;
	manageListById(options: {
		path: { id: number };
		body: {
			action?: "add" | "remove" | "unsubscribe";
			target_list_ids?: number[];
			query?: string;
			ids?: number[];
		};
	}): Promise<FlattenedResponse<boolean>>;
	manageBlocklist(options: {
		body: { action?: "add" | "remove"; query?: string; ids?: number[] };
	}): Promise<FlattenedResponse<boolean>>;
	manageBlocklistById(options: {
		path: { id: number };
		body: { action?: "add" | "remove" };
	}): Promise<FlattenedResponse<boolean>>;
	export(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<Record<string, unknown>>>;
	sendOptin(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<boolean>>;
	getBounces(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<Record<string, unknown>>>;
	deleteBounces(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<boolean>>;
	deleteByQuery(options: {
		body: { query?: string };
	}): Promise<FlattenedResponse<boolean>>;
	blocklistByQuery(options: {
		body: { query?: string };
	}): Promise<FlattenedResponse<boolean>>;
	manageListsByQuery(options: {
		body: {
			action?: "add" | "remove" | "unsubscribe";
			target_list_ids?: number[];
			query?: string;
		};
	}): Promise<FlattenedResponse<boolean>>;
}

export interface CampaignOperations
	extends CrudOperations<
		Campaign,
		CampaignTypes["create"],
		CampaignTypes["update"],
		CampaignTypes["get"],
		CampaignTypes["getById"],
		CampaignTypes["delete"]
	> {
	preview(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<string>>;
	/**
	 * Renders the campaign with the submitted fields instead of the stored
	 * ones and resolves to the rendered body. Nothing is saved.
	 */
	updatePreview(
		options: CampaignPreviewParams,
	): Promise<FlattenedResponse<string>>;
	/**
	 * Same Listmonk 6.2 handler as `updatePreview`; the body is plain text
	 * only when `content_type` is `plain`.
	 */
	previewText(
		options: CampaignPreviewParams,
	): Promise<FlattenedResponse<string>>;
	updateStatus(options: {
		path: { id: number };
		body: { status: CampaignStatusTransition };
	}): Promise<FlattenedResponse<Campaign | boolean>>;
	updateArchive(options: {
		path: { id: number };
		body: CampaignArchiveBody;
	}): Promise<FlattenedResponse<CampaignArchiveEcho | boolean>>;
	createContent(options: {
		path: { id: number };
		body: {
			content_type: "html" | "markdown" | "plain" | "richtext" | "visual";
			body: string;
		};
	}): Promise<FlattenedResponse<boolean>>;
	test(options: CampaignTestParams): Promise<FlattenedResponse<boolean>>;
	getRunningStats(options: {
		query: { campaign_id: number };
	}): Promise<FlattenedResponse<Record<string, unknown>>>;
	getAnalytics(options: {
		path: { type: "links" | "views" | "clicks" | "bounces" };
		/**
		 * The upstream document models `id` as a single string, but the
		 * observed Listmonk 6.2 endpoint only accepts repeated `id` query
		 * parameters (a comma-joined value is rejected), so the wrapper
		 * takes the array and lets the query serializer repeat it.
		 */
		query: { from: string; to: string; id: string[] };
	}): Promise<FlattenedResponse<Record<string, unknown>>>;
}

export interface MediaOperations {
	/**
	 * Listmonk 6.2 paginates media newest first (20 per page by default).
	 * `per_page` must be a positive integer: `all` returns no rows here.
	 */
	list(options?: GetData<t.GetMediaData>): Promise<ListResult<t.MediaFileObject>>;
	getById(options: {
		path: { id: number };
	}): Promise<CrudResult<t.MediaFileObject>>;
	deleteById(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<boolean>>;
	upload(options: {
		body: File | Blob;
	}): Promise<FlattenedResponse<t.MediaFileObject>>;
}

export interface BounceListOptions {
	campaign_id?: number;
	page?: number;
	per_page?: number | "all";
	source?: string;
	order_by?: "email" | "campaign_name" | "source" | "created_at";
	order?: "asc" | "desc";
}

export type ImportStartParams = {
	mode: "subscribe" | "blocklist";
	delim: string;
	/**
	 * Target list ids; only meaningful for subscribe-mode imports, so the
	 * boundary keeps the field optional and the shared operation enforces
	 * its presence per mode.
	 */
	lists?: number[];
	overwrite: boolean;
	subscription_status?: string;
	file: File | Blob;
};

export type TransactionalSendParams = NonNullable<
	t.TransactWithSubscriberData["body"]
>;

/**
 * `PUT /campaigns/{id}/archive` rewrites the slug (an empty slug becomes
 * NULL) and meta on every call, so callers resend all four archive fields;
 * use an empty slug, `0`, and `{}` to clear fields that have no stored value.
 */
export type CampaignArchiveBody = NonNullable<
	t.UpdateCampaignArchiveByIdData["body"]
> & {
	archive: boolean;
	archive_slug: string;
	archive_template_id: number;
	archive_meta: { [key: string]: unknown };
};

/** Statuses accepted by the Listmonk campaign transition endpoint. */
export type CampaignStatusTransition = NonNullable<
	NonNullable<t.UpdateCampaignStatusByIdData["body"]>["status"]
>;

/**
 * Listmonk 6.2 answers `PUT /campaigns/{id}/archive` with the applied
 * archive settings (the slug normalized), not a boolean.
 */
export type CampaignArchiveEcho = NonNullable<
	t.UpdateCampaignArchiveByIdResponses[200]["data"]
>;

/**
 * The generated CampaignRequest models `subscribers` as optional, but the
 * observed Listmonk 6.2 test endpoint refuses the request when it is
 * absent. Tighten just that field here instead of distorting the
 * generated types.
 */
export type CampaignTestParams = Omit<t.TestCampaignByIdData, "url"> & {
	body: Omit<t.TestCampaignByIdData["body"], "subscribers"> & {
		subscribers: string[];
	};
};

/**
 * Form fields that the Listmonk 6.2 preview handler reads with
 * `c.FormValue` on `POST /campaigns/{id}/preview` and `/text`. The
 * generated calls send them form-urlencoded; a JSON body would be ignored.
 * The render uses these in place of the stored body and content type even
 * when they are omitted; nothing is saved.
 */
export type CampaignPreviewParams = {
	path: { id: number };
	body: {
		/** Content to render; omitting it renders an empty body. */
		body?: string;
		/**
		 * Format of `body`. When omitted, markdown is not converted and
		 * plain text is served as HTML.
		 */
		content_type?: NonNullable<t.Campaign["content_type"]>;
		/**
		 * Template to render with. Omitted or below 1 uses the campaign's
		 * template; visual content ignores it.
		 */
		template_id?: number;
	};
};

export interface ImportOperations {
	get(): Promise<FlattenedResponse<t.ImportStatus>>;
	stop(): Promise<FlattenedResponse<t.ImportStatus>>;
	logs(): Promise<FlattenedResponse<string>>;
	start(params: ImportStartParams): Promise<FlattenedResponse<t.ImportStatus>>;
}

/**
 * Destructive maintenance garbage collection. Every endpoint deletes the
 * full matching set in one request; there is no server-side preview.
 */
export interface MaintenanceOperations {
	gcSubscribers(options: {
		path: { type: "orphan" | "blocklisted" };
	}): Promise<FlattenedResponse<{ count?: number }>>;
	gcUnconfirmedSubscriptions(options: {
		query: { before_date: string };
	}): Promise<FlattenedResponse<{ count?: number }>>;
	gcAnalytics(options: {
		path: { type: "all" | "views" | "clicks" };
		query: { before_date: string };
	}): Promise<FlattenedResponse<boolean>>;
}

export interface BounceOperations {
	list(options?: BounceListOptions): Promise<ListResult<t.Bounce>>;
	getById(options: { path: { id: number } }): Promise<CrudResult<t.Bounce>>;
	delete(options: {
		query: { all?: boolean; id?: string };
	}): Promise<FlattenedResponse<boolean>>;
	deleteById(options: {
		path: { id: number };
	}): Promise<FlattenedResponse<boolean>>;
}

interface TransactionalOperations {
	send(options: TransactionalSendParams): Promise<FlattenedResponse<boolean>>;
}

interface SettingsOperations {
	get(): Promise<FlattenedResponse<t.Settings>>;
	/**
	 * Save the whole settings document. Throws a
	 * `RedactedSettingsPlaceholderError` naming the offending keys, before
	 * any request, when a value still holds the "[redacted]" placeholder of
	 * a redacted settings read.
	 */
	update(options: {
		body: Record<string, unknown>;
	}): Promise<FlattenedResponse<boolean>>;
	/**
	 * Send a test message through one SMTP server. Rejects redaction
	 * placeholders before any request, like `update`.
	 */
	testSmtp(options: {
		body: Record<string, unknown>;
	}): Promise<FlattenedResponse<boolean>>;
}

interface DashboardOperations {
	getCharts(options?: {
		query?: { type?: string };
	}): Promise<FlattenedResponse<t.DashboardChart>>;
	getCounts(): Promise<FlattenedResponse<t.DashboardCount>>;
}

interface SystemOperations {
	getAbout(): Promise<FlattenedResponse<t.About>>;
	getConfig(): Promise<FlattenedResponse<t.ServerConfig>>;
	getLogs(): Promise<FlattenedResponse<string[]>>;
	/**
	 * Restart Listmonk so saved settings apply. Listmonk 6.2 re-executes its
	 * process shortly after acknowledging, interrupting running campaigns and
	 * dropping queued transactional messages, so it is not safe to repeat.
	 */
	reload(): Promise<FlattenedResponse<boolean>>;
}

export type List = t.List;
export type Subscriber = t.Subscriber;
export type Campaign = t.Campaign;
export type Template = t.Template;
export type About = t.About;

export interface EnhancedListmonkClient {
	getReadiness(resources?: readonly ReadinessResource[]): Promise<ListmonkReadiness>;
	getHealthCheck(): Promise<FlattenedResponse<boolean>>;

	list: CrudOperations<
		List,
		ListTypes["create"],
		ListTypes["update"],
		ListTypes["get"],
		ListTypes["getById"],
		ListTypes["delete"]
	>;
	subscriber: SubscriberOperations;
	campaign: CampaignOperations;
	template: TemplateOperations;
	userRole: UserRoleOperations;
	media: MediaOperations;

	import: ImportOperations;
	bounce: BounceOperations;
	transactional: TransactionalOperations;
	settings: SettingsOperations;
	dashboard: DashboardOperations;
	system: SystemOperations;
	maintenance: MaintenanceOperations;
}

export type ListmonkClient = EnhancedListmonkClient;

export interface DirectListmonkClientConfig {
	baseUrl?: string;
	headers?: Record<string, string>;
	timeout?: number;
	retries?: number;
}

export type ListmonkClientOptions =
	| DirectListmonkClientConfig
	| Partial<ListmonkConfig>;
