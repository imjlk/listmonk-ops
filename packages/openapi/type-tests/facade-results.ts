import type * as t from "../generated/types.gen";
import type { CampaignArchiveEcho } from "../src/client/contracts";
import type {
	Campaign,
	CrudResult,
	ErrorEnvelope,
	FlattenedResponse,
	List,
	ListmonkClient,
	ListPayload,
	ListResult,
	Subscriber,
	Template,
	UserRole,
} from "../index";

type Equal<A, B> =
	(<V>() => V extends A ? 1 : 2) extends <V>() => V extends B ? 1 : 2
		? true
		: false;
type Expect<T extends true> = T;
type Resolves<M> = M extends (...args: never[]) => Promise<infer R> ? R : never;

type C = ListmonkClient;

/**
 * Compile-time contract for the facade's results: every method that the
 * generated client backs declares the `{ error }` result it resolves on a
 * failure, with the payload Listmonk 6.2 answers on success. Only
 * `getHealthCheck` rejects instead. (`campaign.getAnalytics` is generic;
 * `facadeNarrowingContract` checks its rows.)
 */
export type FacadeResultContract = [
	Expect<Equal<CrudResult<string>, FlattenedResponse<string> | ErrorEnvelope>>,
	Expect<Equal<Resolves<C["getHealthCheck"]>, FlattenedResponse<boolean>>>,

	Expect<Equal<Resolves<C["list"]["create"]>, CrudResult<List>>>,
	Expect<Equal<Resolves<C["list"]["list"]>, ListResult<List>>>,
	Expect<Equal<Resolves<C["list"]["getById"]>, CrudResult<List>>>,
	Expect<Equal<Resolves<C["list"]["update"]>, CrudResult<List>>>,
	Expect<Equal<Resolves<C["list"]["delete"]>, CrudResult<boolean>>>,

	Expect<Equal<Resolves<C["subscriber"]["create"]>, CrudResult<Subscriber>>>,
	Expect<Equal<Resolves<C["subscriber"]["list"]>, ListResult<Subscriber>>>,
	Expect<
		Equal<Resolves<C["subscriber"]["getById"]>, CrudResult<Subscriber>>
	>,
	Expect<Equal<Resolves<C["subscriber"]["update"]>, CrudResult<Subscriber>>>,
	Expect<Equal<Resolves<C["subscriber"]["patch"]>, CrudResult<Subscriber>>>,
	Expect<
		Equal<
			Resolves<NonNullable<C["subscriber"]["listRaw"]>>,
			CrudResult<unknown>
		>
	>,
	Expect<Equal<Resolves<C["subscriber"]["delete"]>, CrudResult<boolean>>>,
	Expect<Equal<Resolves<C["subscriber"]["manageLists"]>, CrudResult<boolean>>>,
	Expect<
		Equal<Resolves<C["subscriber"]["manageListById"]>, CrudResult<boolean>>
	>,
	Expect<
		Equal<Resolves<C["subscriber"]["manageBlocklist"]>, CrudResult<boolean>>
	>,
	Expect<
		Equal<Resolves<C["subscriber"]["manageBlocklistById"]>, CrudResult<boolean>>
	>,
	Expect<
		Equal<
			Resolves<C["subscriber"]["export"]>,
			CrudResult<Record<string, unknown>>
		>
	>,
	Expect<Equal<Resolves<C["subscriber"]["sendOptin"]>, CrudResult<boolean>>>,
	Expect<
		Equal<
			Resolves<C["subscriber"]["getBounces"]>,
			CrudResult<Record<string, unknown>[]>
		>
	>,
	Expect<
		Equal<Resolves<C["subscriber"]["deleteBounces"]>, CrudResult<boolean>>
	>,
	Expect<
		Equal<Resolves<C["subscriber"]["deleteByQuery"]>, CrudResult<boolean>>
	>,
	Expect<
		Equal<Resolves<C["subscriber"]["blocklistByQuery"]>, CrudResult<boolean>>
	>,
	Expect<
		Equal<Resolves<C["subscriber"]["manageListsByQuery"]>, CrudResult<boolean>>
	>,

	Expect<Equal<Resolves<C["campaign"]["create"]>, CrudResult<Campaign>>>,
	Expect<Equal<Resolves<C["campaign"]["list"]>, ListResult<Campaign>>>,
	Expect<Equal<Resolves<C["campaign"]["getById"]>, CrudResult<Campaign>>>,
	Expect<Equal<Resolves<C["campaign"]["update"]>, CrudResult<Campaign>>>,
	Expect<Equal<Resolves<C["campaign"]["delete"]>, CrudResult<boolean>>>,
	Expect<Equal<Resolves<C["campaign"]["preview"]>, CrudResult<string>>>,
	Expect<Equal<Resolves<C["campaign"]["updatePreview"]>, CrudResult<string>>>,
	Expect<Equal<Resolves<C["campaign"]["previewText"]>, CrudResult<string>>>,
	Expect<
		Equal<
			Resolves<C["campaign"]["updateStatus"]>,
			CrudResult<Campaign | boolean>
		>
	>,
	Expect<
		Equal<
			Resolves<C["campaign"]["updateArchive"]>,
			CrudResult<CampaignArchiveEcho | boolean>
		>
	>,
	Expect<Equal<Resolves<C["campaign"]["createContent"]>, CrudResult<string>>>,
	Expect<Equal<Resolves<C["campaign"]["test"]>, CrudResult<boolean>>>,
	Expect<
		Equal<
			Resolves<C["campaign"]["getRunningStats"]>,
			CrudResult<t.CampaignStats[]>
		>
	>,

	Expect<Equal<Resolves<C["template"]["create"]>, CrudResult<Template>>>,
	Expect<Equal<Resolves<C["template"]["list"]>, ListResult<Template>>>,
	Expect<Equal<Resolves<C["template"]["getById"]>, CrudResult<Template>>>,
	Expect<Equal<Resolves<C["template"]["update"]>, CrudResult<Template>>>,
	Expect<Equal<Resolves<C["template"]["delete"]>, CrudResult<boolean>>>,
	Expect<
		Equal<Resolves<C["template"]["setAsDefault"]>, CrudResult<Template[]>>
	>,
	Expect<Equal<Resolves<C["template"]["preview"]>, CrudResult<string>>>,

	Expect<Equal<Resolves<C["userRole"]["list"]>, ListResult<UserRole>>>,
	Expect<Equal<Resolves<C["userRole"]["create"]>, CrudResult<UserRole>>>,
	Expect<Equal<Resolves<C["userRole"]["update"]>, CrudResult<UserRole>>>,

	Expect<Equal<Resolves<C["media"]["list"]>, ListResult<t.MediaFileObject>>>,
	Expect<
		Equal<Resolves<C["media"]["getById"]>, CrudResult<t.MediaFileObject>>
	>,
	Expect<Equal<Resolves<C["media"]["deleteById"]>, CrudResult<boolean>>>,
	Expect<
		Equal<Resolves<C["media"]["upload"]>, CrudResult<t.MediaFileObject>>
	>,

	Expect<Equal<Resolves<C["import"]["get"]>, CrudResult<t.ImportStatus>>>,
	Expect<Equal<Resolves<C["import"]["stop"]>, CrudResult<t.ImportStatus>>>,
	Expect<Equal<Resolves<C["import"]["logs"]>, CrudResult<string>>>,
	Expect<Equal<Resolves<C["import"]["start"]>, CrudResult<t.ImportStatus>>>,

	Expect<
		Equal<
			Resolves<C["maintenance"]["gcSubscribers"]>,
			CrudResult<{ count?: number }>
		>
	>,
	Expect<
		Equal<
			Resolves<C["maintenance"]["gcUnconfirmedSubscriptions"]>,
			CrudResult<{ count?: number }>
		>
	>,
	Expect<Equal<Resolves<C["maintenance"]["gcAnalytics"]>, CrudResult<boolean>>>,

	Expect<Equal<Resolves<C["bounce"]["list"]>, ListResult<t.Bounce>>>,
	Expect<Equal<Resolves<C["bounce"]["getById"]>, CrudResult<t.Bounce>>>,
	Expect<Equal<Resolves<C["bounce"]["delete"]>, CrudResult<boolean>>>,
	Expect<Equal<Resolves<C["bounce"]["deleteById"]>, CrudResult<boolean>>>,

	Expect<Equal<Resolves<C["transactional"]["send"]>, CrudResult<boolean>>>,

	Expect<Equal<Resolves<C["settings"]["get"]>, CrudResult<t.Settings>>>,
	Expect<
		Equal<
			Resolves<C["settings"]["update"]>,
			CrudResult<boolean | { needs_restart: boolean }>
		>
	>,
	Expect<Equal<Resolves<C["settings"]["testSmtp"]>, CrudResult<string[]>>>,

	Expect<
		Equal<Resolves<C["dashboard"]["getCharts"]>, CrudResult<t.DashboardChart>>
	>,
	Expect<
		Equal<Resolves<C["dashboard"]["getCounts"]>, CrudResult<t.DashboardCount>>
	>,

	Expect<Equal<Resolves<C["system"]["getAbout"]>, CrudResult<t.About>>>,
	Expect<Equal<Resolves<C["system"]["getConfig"]>, CrudResult<t.ServerConfig>>>,
	Expect<Equal<Resolves<C["system"]["getLogs"]>, CrudResult<string[]>>>,
	Expect<Equal<Resolves<C["system"]["reload"]>, CrudResult<boolean>>>,
];

/**
 * Consumers narrow a result before reading `data`, and each analytics series
 * resolves its own row shape.
 */
export async function facadeNarrowingContract(client: ListmonkClient) {
	const created = await client.list.create({
		body: { name: "Newsletter", type: "private", optin: "single" },
	});
	// @ts-expect-error a failed create resolves `{ error }`, so narrow first.
	const unchecked: List = created.data;
	if ("error" in created) {
		const status: number | undefined = created.response?.status;
		return { status, unchecked };
	}
	const list: List = created.data;

	const page = await client.list.list();
	// A failed list read still carries an empty page next to `error`.
	const payload: ListPayload<List> = page.data;

	const links = await client.campaign.getAnalytics({
		path: { type: "links" },
		query: { from: "2026-01-01", to: "2026-01-31", id: ["1"] },
	});
	const views = await client.campaign.getAnalytics({
		path: { type: "views" },
		query: { from: "2026-01-01", to: "2026-01-31", id: ["1"] },
	});
	if ("error" in links || "error" in views) {
		return { list, payload };
	}
	const urls: string[] = links.data.map((row) => row.url);
	const buckets: t.CampaignAnalyticsCount[] = views.data;
	// Listmonk 6.2 sends every bucket field, so no field is optional.
	const counts: number[] = views.data.map((row) => row.count);
	// @ts-expect-error views are daily buckets, not per-URL totals.
	const viewUrls: string[] = views.data.map((row) => row.url);

	return { list, payload, urls, buckets, counts, viewUrls };
}
