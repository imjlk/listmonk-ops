import { describe, expect, test } from "bun:test";
import type { ListmonkClient, Subscriber } from "@listmonk-ops/openapi";
import { runCampaignPreflight } from "../src/campaign";
import { generateDailyDigest } from "../src/digest";
import {
	classifyHygieneMutationResponse,
	membershipPermitsDelivery,
	runSubscriberHygiene,
} from "../src/hygiene";
import { runSegmentDriftSnapshot } from "../src/segment-drift";
import { syncTemplateRegistry } from "../src/template-registry";
import {
	listErrorResponse,
	listResponse,
	missingDataResponse,
	okResponse,
	undeclaredErrorResponse,
} from "./support/listmonk-responses";

// A subscriber whose profile updated_at is far past any inactivity cutoff.
function staleSubscriber(
	id: number,
	lists: Array<Record<string, unknown>>,
	overrides: Partial<Subscriber> = {},
): Subscriber {
	return {
		id,
		email: `s${id}@old.test`,
		status: "enabled",
		updated_at: "2020-01-01T00:00:00Z",
		// Memberships may carry malformed ids or fields the schema omits,
		// which hygiene must tolerate at runtime.
		lists: lists as Subscriber["lists"],
		...overrides,
	};
}

// Listmonk's acknowledgement for list and blocklist mutations.
const acknowledged = okResponse(true);

/** Facade methods a test stubs, typed by the facade's own signatures. */
type WorkflowClientStub = {
	[Group in keyof ListmonkClient]?: Partial<ListmonkClient[Group]>;
};

function workflowClient(stub: WorkflowClientStub): ListmonkClient {
	// The workflows accept the whole facade but call only stubbed methods;
	// a call to any other method fails the test with a TypeError.
	return stub as ListmonkClient;
}

function createWorkflowClient(overrides: WorkflowClientStub): ListmonkClient {
	return workflowClient({
		bounce: {
			list: async () => listResponse([]),
		},
		campaign: {
			getById: async () =>
				okResponse({
					id: 1,
					name: "Campaign",
					updated_at: "2026-01-01T00:00:00Z",
					status: "draft",
					subject: "Subject",
					body: "<p>Hello</p>",
					lists: [{ id: 1 }],
				}),
			list: async () => listResponse([]),
		},
		list: {
			getById: async () =>
				okResponse({ id: 1, name: "List", subscriber_count: 10 }),
			list: async () => listResponse([]),
		},
		subscriber: {
			list: async () => listResponse([]),
		},
		template: {
			getById: async () => okResponse({ id: 1, name: "Template" }),
			list: async () => listResponse([]),
		},
		...overrides,
	});
}

describe("automation workflows", () => {
	test("campaign preflight fails loudly when campaign data is missing", async () => {
		const client = createWorkflowClient({
			campaign: {
				getById: async () => missingDataResponse(),
			},
		});

		await expect(runCampaignPreflight(client, 123)).rejects.toThrow(
			"Failed to fetch campaign 123: received empty data",
		);
	});

	test("daily digest propagates list query failures", async () => {
		const client = createWorkflowClient({
			list: {
				list: async () => listErrorResponse("boom"),
			},
		});

		await expect(generateDailyDigest(client)).rejects.toThrow(
			"Failed to list lists for daily digest: boom",
		);
	});

	test("segment drift propagates list query failures", async () => {
		const client = createWorkflowClient({
			list: {
				list: async () => listErrorResponse("segment failure"),
			},
		});

		await expect(runSegmentDriftSnapshot(client)).rejects.toThrow(
			"Failed to list lists for segment drift: segment failure",
		);
	});

	test("processes exactly the echoed hygiene set and retries as no-ops", async () => {
		const blocklisted: number[] = [];
		const confirmed = [{ id: 1, subscription_status: "confirmed" }];
		const client = workflowClient({
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(101, confirmed),
						staleSubscriber(102, confirmed),
						staleSubscriber(103, confirmed, {
							updated_at: new Date().toISOString(),
						}),
					]),
				manageBlocklistById: async ({ path }: { path: { id: number } }) => {
					blocklisted.push(path.id);
					return acknowledged;
				},
			},
		});

		const { runSubscriberHygiene } = await import("../src/hygiene");
		const preview = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			dryRun: true,
		});
		expect(preview.subscriberIds).toEqual([101, 102]);

		const applied = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			subscriberIds: preview.subscriberIds,
			dryRun: false,
		});
		expect(applied.processedSubscribers).toBe(2);
		expect(blocklisted).toEqual([101, 102]);

		// The identical retry blocklists the same subscribers again — a
		// per-subscriber idempotent effect with no new outcome.
		const retried = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			subscriberIds: preview.subscriberIds,
			dryRun: false,
		});
		expect(retried.processedSubscribers).toBe(2);
		expect(blocklisted).toEqual([101, 102, 101, 102]);
	});

	test("guarded hygiene retries skip subscribers whose updated_at moved", async () => {
		const blocklisted: number[] = [];
		let subscriber101UpdatedAt = "2020-01-01T00:00:00Z";
		const confirmed = [{ id: 1, subscription_status: "confirmed" }];
		const client = workflowClient({
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(101, confirmed, {
							updated_at: subscriber101UpdatedAt,
						}),
						staleSubscriber(102, confirmed),
					]),
				manageBlocklistById: async ({ path }: { path: { id: number } }) => {
					blocklisted.push(path.id);
					// Listmonk advances updated_at when it blocklists. The new
					// timestamp stays before the inactivity cutoff so 101
					// remains eligible — only its generation moved.
					if (path.id === 101) {
						subscriber101UpdatedAt = "2020-02-01T00:00:00Z";
					}
					return acknowledged;
				},
			},
		});

		const { runSubscriberHygiene } = await import("../src/hygiene");
		const preview = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			dryRun: true,
		});
		// Parallel to subscriberIds, raw timestamps preserved.
		expect(preview.subscriberUpdatedAt).toEqual([
			"2020-01-01T00:00:00Z",
			"2020-01-01T00:00:00Z",
		]);

		const guards = new Map(
			preview.subscriberIds.map((id, index) => [
				id,
				preview.subscriberUpdatedAt[index]!,
			]),
		);
		const applied = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			subscriberIds: preview.subscriberIds,
			expectedUpdatedAt: guards,
			dryRun: false,
		});
		expect(applied.processedSubscribers).toBe(2);
		expect(blocklisted).toEqual([101, 102]);

		// The guarded retry re-reads the subscribers: 101's updated_at moved
		// (its own blocklist advanced it — an external change or eligibility
		// re-entry moves it the same way), so it is skipped; 102's unchanged
		// observation would run again only if it had never been touched.
		const retried = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			subscriberIds: preview.subscriberIds,
			expectedUpdatedAt: guards,
			dryRun: false,
		});
		expect(retried.processedSubscribers).toBe(1);
		expect(retried.skippedGuarded).toBe(1);
		expect(blocklisted).toEqual([101, 102, 102]);
	});

	test("a partially applied hygiene subscriber recovers its missing effect", async () => {
		const blocklisted: number[] = [];
		const listAdds: number[] = [];
		let subscriber101UpdatedAt = "2020-01-01T00:00:00Z";
		let subscriber101Lists: Array<Record<string, unknown>> = [
			{ id: 5, subscription_status: "confirmed" },
		];
		let failBlocklistOnce = true;
		const client = workflowClient({
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(101, subscriber101Lists, {
							updated_at: subscriber101UpdatedAt,
						}),
					]),
				manageLists: async ({ body }: { body: { ids: number[] } }) => {
					listAdds.push(body.ids[0]!);
					// Listmonk 6.2 adds the membership as unconfirmed and leaves
					// the subscriber's updated_at untouched.
					subscriber101Lists = [
						...subscriber101Lists,
						{ id: 77, subscription_status: "unconfirmed" },
					];
					return acknowledged;
				},
				manageBlocklistById: async ({ path }: { path: { id: number } }) => {
					if (failBlocklistOnce) {
						failBlocklistOnce = false;
						// The client resolves HTTP failures as error envelopes.
						return undeclaredErrorResponse(
							{ message: "blocklist endpoint failed" },
							500,
						);
					}
					blocklisted.push(path.id);
					subscriber101UpdatedAt = "2020-03-01T00:00:00Z";
					return acknowledged;
				},
			},
		});

		const { runSubscriberHygiene } = await import("../src/hygiene");
		const preview = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			targetListId: 77,
			dryRun: true,
		});
		expect(preview.subscriberIds).toEqual([101]);

		// First attempt: the list-add lands, the blocklist fails.
		const first = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			targetListId: 77,
			subscriberIds: preview.subscriberIds,
			expectedUpdatedAt: new Map(
				preview.subscriberIds.map((id, index) => [
					id,
					preview.subscriberUpdatedAt[index]!,
				]),
			),
			dryRun: false,
		});
		expect(first.errors).toEqual([
			"Subscriber mutation failed for 1 subscriber: blocklist http_500",
		]);
		expect(first.processedSubscribers).toBe(0);
		expect(first.failedSubscribers).toBe(1);
		expect(listAdds).toEqual([101]);
		expect(blocklisted).toEqual([]);

		// Recovery: a fresh dry run observes the same updated_at (a list add
		// does not move it) plus the already-present membership; the retried
		// destructive run skips the redundant list-add structurally and
		// applies the missing blocklist.
		const reobserved = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			targetListId: 77,
			dryRun: true,
		});
		expect(reobserved.subscriberUpdatedAt).toEqual(
			preview.subscriberUpdatedAt,
		);
		const recovered = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			targetListId: 77,
			subscriberIds: reobserved.subscriberIds,
			expectedUpdatedAt: new Map(
				reobserved.subscriberIds.map((id, index) => [
					id,
					reobserved.subscriberUpdatedAt[index]!,
				]),
			),
			dryRun: false,
		});
		expect(listAdds).toEqual([101]);
		expect(blocklisted).toEqual([101]);
		expect(recovered.errors).toEqual([]);
		expect(recovered.processedSubscribers).toBe(1);
		expect(recovered.failedSubscribers).toBe(0);
	});

	test("redacts subscriber identifiers and remote mutation errors from hygiene results", async () => {
		const client = createWorkflowClient({
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(
							999,
							[{ id: 3, subscription_status: "confirmed" }],
							{ email: "private@example.com" },
						),
					]),
				manageLists: async () => {
					throw new Error(
						"remote token=private-subscriber-token https://internal.example",
					);
				},
			},
		});

		const result = await runSubscriberHygiene(client, {
			mode: "winback",
			targetListId: 10,
			subscriberIds: [999],
			dryRun: false,
		});
		expect(result.errors).toEqual([
			"Subscriber mutation failed for 1 subscriber: list_add request_failed",
		]);
		expect(result.failedSubscribers).toBe(1);
		expect(result.processedSubscribers).toBe(0);
		expect(result.sample).toEqual([
			{
				emailMasked: "p***@example.com",
				updated_at: "2020-01-01T00:00:00Z",
			},
		]);
		const serialized = JSON.stringify(result);
		expect(serialized).not.toContain("private-subscriber-token");
		expect(serialized).not.toContain('"id":999');
	});

	test("applies Listmonk's per-membership delivery rule and fails closed", () => {
		expect(membershipPermitsDelivery("confirmed", "double")).toBe(true);
		expect(membershipPermitsDelivery("confirmed", undefined)).toBe(true);
		expect(membershipPermitsDelivery("unconfirmed", "single")).toBe(true);
		expect(membershipPermitsDelivery("unconfirmed", "double")).toBe(false);
		expect(membershipPermitsDelivery("unconfirmed", undefined)).toBe(false);
		expect(membershipPermitsDelivery("unsubscribed", "single")).toBe(false);
		expect(membershipPermitsDelivery(undefined, "single")).toBe(false);
		expect(membershipPermitsDelivery("blocklisted", "single")).toBe(false);
	});

	test("selects only hygiene candidates whose memberships permit delivery", async () => {
		const listAdds: Array<{ id: number; body: unknown }> = [];
		const listQueries: unknown[] = [];
		const client = createWorkflowClient({
			list: {
				list: async (options: unknown) => {
					listQueries.push(options);
					return listResponse([
						{ id: 10, optin: "single" },
						{ id: 20, optin: "double" },
						{ id: 30, optin: "single" },
						{ id: 50, optin: "double" },
					]);
				},
			},
			subscriber: {
				list: async () =>
					listResponse([
						// Unsubscribed from every list: the reviewed repro.
						staleSubscriber(201, [
							{ id: 10, subscription_status: "unsubscribed" },
						]),
						// Unconfirmed on a double opt-in list.
						staleSubscriber(202, [
							{ id: 20, subscription_status: "unconfirmed" },
						]),
						// Unconfirmed on a single opt-in list: deliverable.
						staleSubscriber(203, [
							{ id: 30, subscription_status: "unconfirmed" },
						]),
						// Confirmed on a double opt-in list: deliverable.
						staleSubscriber(204, [
							{ id: 20, subscription_status: "confirmed" },
						]),
						// No membership at all.
						staleSubscriber(205, []),
						// A list the token cannot read: opt-in undeterminable.
						staleSubscriber(206, [
							{ id: 40, subscription_status: "unconfirmed" },
						]),
						// The embedded list row is not the opt-in authority.
						staleSubscriber(207, [
							{ id: 50, subscription_status: "unconfirmed", optin: "single" },
						]),
						// An unknown subscription status.
						staleSubscriber(208, [
							{ id: 30, subscription_status: "pending" },
						]),
					]),
				manageLists: async (options: { body: unknown }) => {
					listAdds.push({
						id: (options.body as { ids: number[] }).ids[0]!,
						body: options.body,
					});
					return acknowledged;
				},
			},
		});

		const preview = await runSubscriberHygiene(client, {
			mode: "winback",
			dryRun: true,
		});
		expect(preview.subscriberIds).toEqual([203, 204]);
		expect(preview.candidateSubscribers).toBe(2);
		// One read of the full list rows, which carry the opt-in mode.
		expect(listQueries).toEqual([{ query: { per_page: "all" } }]);
		// The unreadable list fails closed, but visibly.
		expect(preview.errors).toEqual([
			"Warning: 1 subscriber skipped because an unconfirmed membership's list opt-in mode could not be read",
		]);

		// A library consumer echoing an ineligible id still cannot add the
		// unsubscribed subscriber to the winback list.
		const applied = await runSubscriberHygiene(client, {
			mode: "winback",
			targetListId: 99,
			subscriberIds: [201, 203],
			dryRun: false,
		});
		expect(applied.subscriberIds).toEqual([203]);
		expect(applied.processedSubscribers).toBe(1);
		expect(applied.failedSubscribers).toBe(0);
		expect(listAdds).toEqual([
			{
				id: 203,
				body: { action: "add", ids: [203], target_list_ids: [99] },
			},
		]);
	});

	test("counts subscribers whose requested effects were already present", async () => {
		const listAdds: number[] = [];
		const client = createWorkflowClient({
			list: {
				list: async () => listResponse([{ id: 10, optin: "single" }]),
			},
			subscriber: {
				list: async () =>
					listResponse([
						// Already holds the winback target membership.
						staleSubscriber(301, [
							{ id: 10, subscription_status: "confirmed" },
							{ id: 99, subscription_status: "unconfirmed" },
						]),
						staleSubscriber(302, [
							{ id: 10, subscription_status: "confirmed" },
						]),
						staleSubscriber(303, [
							{ id: 10, subscription_status: "confirmed" },
							{ id: 99, subscription_status: "pending" },
						]),
						staleSubscriber(304, [
							{ id: 10, subscription_status: "confirmed" },
							{ id: 99, subscription_status: "blocklisted" },
						]),
						staleSubscriber(305, [
							{ id: 10, subscription_status: "confirmed" },
							{ id: 99, subscription_status: "unsubscribed" },
						]),
					]),
				manageLists: async ({ body }: { body: { ids: number[] } }) => {
					listAdds.push(body.ids[0]!);
					return acknowledged;
				},
			},
		});

		const preview = await runSubscriberHygiene(client, {
			mode: "winback",
			dryRun: true,
		});
		expect(preview.subscriberIds).toEqual([301, 302, 303, 304, 305]);
		expect(preview.skippedAlreadyApplied).toBe(0);

		const applied = await runSubscriberHygiene(client, {
			mode: "winback",
			targetListId: 99,
			subscriberIds: preview.subscriberIds,
			dryRun: false,
		});
		// Only missing memberships are added. The existing opted-out target
		// membership stays unsubscribed, and every selected subscriber lands
		// in exactly one counter.
		expect(listAdds).toEqual([302, 303, 304]);
		expect(applied.processedSubscribers).toBe(3);
		expect(applied.failedSubscribers).toBe(0);
		expect(applied.skippedAlreadyApplied).toBe(2);
		expect(
			applied.processedSubscribers +
				applied.failedSubscribers +
				applied.skippedAlreadyApplied +
				applied.skippedGuarded,
		).toBe(applied.subscriberIds.length);
	});

	test("does not retry an add for an unsubscribed target membership", async () => {
		let listAdds = 0;
		const client = createWorkflowClient({
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(306, [
							{ id: 10, subscription_status: "confirmed" },
							{ id: 99, subscription_status: "unsubscribed" },
						]),
					]),
				manageLists: async () => {
					listAdds += 1;
					return acknowledged;
				},
			},
		});
		const options = {
			mode: "winback" as const,
			targetListId: 99,
			subscriberIds: [306],
			dryRun: false,
		};

		const firstRun = await runSubscriberHygiene(client, options);
		const retry = await runSubscriberHygiene(client, options);

		expect(listAdds).toBe(0);
		for (const result of [firstRun, retry]) {
			expect(result.processedSubscribers).toBe(0);
			expect(result.failedSubscribers).toBe(0);
			expect(result.skippedAlreadyApplied).toBe(1);
		}
	});

	test("scopes hygiene eligibility to deliverable source-list memberships", async () => {
		// No unconfirmed membership decides eligibility, so the list
		// endpoint is never read (this client has none).
		const client = workflowClient({
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(301, [
							{ id: 10, subscription_status: "unsubscribed" },
							{ id: 20, subscription_status: "confirmed" },
						]),
					]),
			},
		});

		const unsubscribedSource = await runSubscriberHygiene(client, {
			sourceListIds: [10],
		});
		expect(unsubscribedSource.subscriberIds).toEqual([]);
		const confirmedSource = await runSubscriberHygiene(client, {
			sourceListIds: [20],
		});
		expect(confirmedSource.subscriberIds).toEqual([301]);
		const anyList = await runSubscriberHygiene(client, {});
		expect(anyList.subscriberIds).toEqual([301]);
	});

	test("scopes opt-in reads and warnings to the echoed subscriber set", async () => {
		let listReads = 0;
		const listAdds: Array<{
			action: "add";
			ids: number[];
			target_list_ids: number[];
		}> = [];
		const client = createWorkflowClient({
			list: {
				list: async () => {
					listReads += 1;
					return listErrorResponse("list access is unavailable");
				},
			},
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(601, [
							{ id: 10, subscription_status: "confirmed" },
						]),
						// This unrelated subscriber must not force the echoed run
						// to read list metadata or report an opt-in warning.
						staleSubscriber(602, [
							{ id: 20, subscription_status: "unconfirmed" },
						]),
					]),
				manageLists: async ({ body }: { body: { action: "add"; ids: number[]; target_list_ids: number[] } }) => {
					listAdds.push(body);
					return acknowledged;
				},
			},
		});

		const result = await runSubscriberHygiene(client, {
			mode: "winback",
			targetListId: 99,
			subscriberIds: [601],
			dryRun: false,
		});

		expect(listReads).toBe(0);
		expect(listAdds).toEqual([
			{ action: "add", ids: [601], target_list_ids: [99] },
		]);
		expect(result.subscriberIds).toEqual([601]);
		expect(result.errors).toEqual([]);
		expect(result.processedSubscribers).toBe(1);
	});

	test("ignores confirmed memberships without a valid list ID", async () => {
		const client = createWorkflowClient({
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(701, [
							{ subscription_status: "confirmed" },
						]),
						staleSubscriber(702, [
							{ id: 0, subscription_status: "confirmed" },
							{ id: "invalid", subscription_status: "confirmed" },
						]),
						staleSubscriber(703, [
							{ id: 12, subscription_status: "confirmed" },
						]),
					]),
			},
		});

		const result = await runSubscriberHygiene(client);

		expect(result.subscriberIds).toEqual([703]);
		expect(result.candidateSubscribers).toBe(1);
	});

	test("fails closed when list opt-in modes cannot be read", async () => {
		let mutations = 0;
		const client = createWorkflowClient({
			list: {
				list: async () => listErrorResponse("lists unavailable"),
			},
			subscriber: {
				list: async () =>
					listResponse([
						staleSubscriber(401, [
							{ id: 30, subscription_status: "unconfirmed" },
						]),
					]),
				manageLists: async () => {
					mutations += 1;
					return acknowledged;
				},
			},
		});

		await expect(
			runSubscriberHygiene(client, { mode: "winback", dryRun: true }),
		).rejects.toThrow("Failed to list lists for the hygiene opt-in check");
		await expect(
			runSubscriberHygiene(client, {
				mode: "winback",
				targetListId: 99,
				subscriberIds: [401],
				dryRun: false,
			}),
		).rejects.toThrow("Failed to list lists for the hygiene opt-in check");
		expect(mutations).toBe(0);
	});

	test("classifies hygiene mutation responses without remote text", () => {
		expect(classifyHygieneMutationResponse({ data: true })).toBeUndefined();
		expect(classifyHygieneMutationResponse({ data: false })).toBe(
			"negative_acknowledgement",
		);
		expect(classifyHygieneMutationResponse({})).toBe(
			"negative_acknowledgement",
		);
		expect(classifyHygieneMutationResponse(undefined)).toBe(
			"negative_acknowledgement",
		);
		expect(
			classifyHygieneMutationResponse({
				error: { message: "Permission denied" },
				response: { status: 403 },
			}),
		).toBe("http_403");
		expect(
			classifyHygieneMutationResponse({
				error: new TypeError("fetch failed"),
				response: undefined,
			}),
		).toBe("request_failed");
		// A body parse failure on a 2xx response is not an HTTP error status.
		expect(
			classifyHygieneMutationResponse({
				error: new SyntaxError("Unexpected token"),
				response: { status: 200 },
			}),
		).toBe("request_failed");
	});

	test("counts error envelopes and unacknowledged mutations as hygiene failures", async () => {
		const blocklisted: number[] = [];
		const confirmed = [{ id: 1, subscription_status: "confirmed" }];
		const listAddResponses = new Map<number, typeof acknowledged>([
			[501, acknowledged],
			[
				502,
				undeclaredErrorResponse(
					{ message: "remote-secret permission denied" },
					403,
				),
			],
			[503, acknowledged],
			[504, okResponse(false)],
			[
				505,
				undeclaredErrorResponse(
					{ message: "remote-secret permission denied" },
					403,
				),
			],
			[
				506,
				undeclaredErrorResponse(new TypeError("fetch failed remote-secret")),
			],
		]);
		const client = createWorkflowClient({
			subscriber: {
				list: async () =>
					listResponse(
						[...listAddResponses.keys()].map((id) =>
							staleSubscriber(id, confirmed),
						),
					),
				manageLists: async ({ body }: { body: { ids: number[] } }) => {
					const response = listAddResponses.get(body.ids[0]!);
					if (response === undefined) throw new Error("Unexpected list add");
					return response;
				},
				manageBlocklistById: async ({ path }: { path: { id: number } }) => {
					if (path.id === 503) {
						return undeclaredErrorResponse(
							{ message: "remote-secret database error" },
							500,
						);
					}
					blocklisted.push(path.id);
					return acknowledged;
				},
			},
		});

		const result = await runSubscriberHygiene(client, {
			mode: "sunset",
			blocklist: true,
			targetListId: 77,
			subscriberIds: [...listAddResponses.keys()],
			dryRun: false,
		});
		expect(result.processedSubscribers).toBe(1);
		expect(result.failedSubscribers).toBe(5);
		// A failed list add stops that subscriber before its blocklist.
		expect(blocklisted).toEqual([501]);
		expect(result.errors).toEqual([
			"Subscriber mutation failed for 2 subscribers: list_add http_403",
			"Subscriber mutation failed for 1 subscriber: blocklist http_500",
			"Subscriber mutation failed for 1 subscriber: list_add negative_acknowledgement",
			"Subscriber mutation failed for 1 subscriber: list_add request_failed",
		]);
		expect(JSON.stringify(result)).not.toContain("remote-secret");
	});

	test("template registry sync propagates template query failures", async () => {
		const client = createWorkflowClient({
			template: {
				list: async () => listErrorResponse("template failure"),
			},
		});

		await expect(syncTemplateRegistry(client)).rejects.toThrow(
			"Failed to list templates for template registry sync: template failure",
		);
	});
});
