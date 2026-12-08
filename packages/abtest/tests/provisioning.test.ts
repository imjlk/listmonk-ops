import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import { AbTestService } from "../src/abtest-service";
import {
	ListmonkAbTestIntegration,
	type ProvisionedAbTestResources,
} from "../src/listmonk-integration";
import { DEFAULT_STRATIFICATION_POLICY } from "../src/stratification";
import { buildAssignmentManifest, groupChecksum } from "../src/assignment";
import type { AbTest, AbTestConfig } from "../src/types";

function createTestConfig(): AbTestConfig {
	return {
		name: "Provisioning Test",
		campaignId: "campaign-1",
		variants: [
			{
				name: "A",
				percentage: 50,
				contentOverrides: {
					subject: "A subject",
					body: "A body",
				},
			},
			{
				name: "B",
				percentage: 50,
				contentOverrides: {
					subject: "B subject",
					body: "B body",
				},
			},
		],
		metrics: [
			{ name: "Open Rate", type: "open_rate" },
			{ name: "Click Rate", type: "click_rate" },
		],
		baseConfig: {
			subject: "Base subject",
			body: "Base body",
			lists: [1],
		},
		testingMode: "holdout",
		testGroupPercentage: 10,
	};
}

function createAbTestFixture(): AbTest {
	const now = new Date();

	return {
		id: "test_fixture",
		name: "Fixture",
		campaignId: "campaign-1",
		variants: [
			{
				id: "variant-a",
				name: "A",
				percentage: 50,
				contentOverrides: {},
			},
			{
				id: "variant-b",
				name: "B",
				percentage: 50,
				contentOverrides: {},
			},
		],
		metrics: [],
		status: "draft",
		createdAt: now,
		updatedAt: now,
		baseConfig: {
			subject: "Base subject",
			body: "Base body",
			lists: [1],
		},
		testingMode: "holdout",
		testGroupPercentage: 10,
		testGroupSize: 0,
		holdoutGroupSize: 0,
		confidenceThreshold: 0.95,
		autoDeployWinner: false,
		campaignMappings: [],
		testListMappings: [],
	};
}

describe("A/B test provisioning", () => {
	beforeEach(() => {
		process.env.LISTMONK_OPS_ABTEST_SILENT = "1";
	});

	test("createTestCampaigns rolls back previously created campaigns on partial failure", async () => {
		const deletedCampaigns: number[] = [];
		let createCount = 0;

		const client = {
			campaign: {
				create: async () => {
					createCount += 1;
					if (createCount === 1) {
						return { data: { id: 101 } };
					}
					return { error: "second campaign failed" };
				},
				delete: async ({ path }: { path: { id: number } }) => {
					deletedCampaigns.push(path.id);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;

		const integration = new ListmonkAbTestIntegration(client);

		await expect(
			integration.createTestCampaigns(createAbTestFixture(), {
				subject: "Base subject",
				body: "Base body",
				lists: [1],
			}),
		).rejects.toThrow(
			"Failed to create campaign for variant B: second campaign failed",
		);
		expect(deletedCampaigns).toEqual([101]);
	});

	test("createTest rejects and does not keep failed provisioning in memory", async () => {
		let rollbackResources: ProvisionedAbTestResources | undefined;

		const integration = {
			getTotalSubscribers: async () => 1000,
			createTestCampaigns: async () => [
				{ variantId: "variant-a", campaignId: 201 },
				{ variantId: "variant-b", campaignId: 202 },
			],
			segmentSubscribersForHoldout: async () => {
				throw new Error("segmentation failed");
			},
			rollbackProvisioning: async (resources: ProvisionedAbTestResources) => {
				rollbackResources = resources;
			},
		} as unknown as ListmonkAbTestIntegration;

		const service = new AbTestService(integration);

		await expect(service.createTest(createTestConfig())).rejects.toThrow(
			"segmentation failed",
		);

		expect(rollbackResources).toBeDefined();
		expect(rollbackResources?.campaignIds).toEqual([201, 202]);
		expect(rollbackResources?.testListIds).toEqual([]);
		expect(rollbackResources?.holdoutListId).toBeUndefined();
		expect(rollbackResources?.testId).toContain("test_");
		// This unkeyed create has no replay path, so the failed provision
		// discards the draft instead of leaving an unreachable record.
		await expect(service.getAllTests()).resolves.toHaveLength(0);
	});

	test("createTest rejects a revenue_per_recipient hypothesis before any Listmonk call", async () => {
		const remoteCalls: string[] = [];
		const integration = new Proxy(
			{},
			{
				get: (_target, property) =>
					// Not a thenable: only integration methods are recorded.
					property === "then"
						? undefined
						: async () => {
								remoteCalls.push(String(property));
								throw new Error(
									`unexpected Listmonk call ${String(property)}`,
								);
							},
			},
		) as unknown as ListmonkAbTestIntegration;
		const service = new AbTestService(integration);

		await expect(
			service.createTest({
				...createTestConfig(),
				idempotencyKey: "revenue-create",
				hypothesis: {
					objective: "Grow revenue",
					hypothesis: "Variant B raises revenue per recipient",
					primaryMetric: {
						type: "revenue_per_recipient",
						direction: "maximize",
					},
					expectedLift: {
						kind: "absolute",
						value: 1,
						unit: "currency_per_recipient",
					},
					owner: { id: "operator" },
					experimentScope: {
						channel: "email",
						experimentFamilyKey: "revenue.test",
						attributionWindowHours: 24,
						exclusionWindowHours: 0,
					},
					createdAt: "2026-07-01T00:00:00Z",
				},
			}),
		).rejects.toThrow(
			"primaryMetric.type revenue_per_recipient is not supported as a primary metric yet",
		);

		expect(remoteCalls).toEqual([]);
		// Even a keyed create records no replayable draft for the refusal.
		await expect(service.getAllTests()).resolves.toHaveLength(0);
	});

	test("createTest still reports a missing primary metric structurally", async () => {
		const service = new AbTestService();
		const hypothesis = {
			objective: "Grow clicks",
			hypothesis: "Variant B raises clicks",
			expectedLift: { kind: "relative", value: 0.1 },
			owner: { id: "operator" },
			experimentScope: {
				channel: "email",
				experimentFamilyKey: "clicks.test",
				attributionWindowHours: 24,
				exclusionWindowHours: 0,
			},
			createdAt: "2026-07-01T00:00:00Z",
		} as unknown as NonNullable<AbTestConfig["hypothesis"]>;

		await expect(
			service.createTest({ ...createTestConfig(), hypothesis }),
		).rejects.toThrow("primaryMetric is required for launch");
		// An array is not a metric object either; the full validation names
		// the shape problem instead of a missing metric type.
		await expect(
			service.createTest({
				...createTestConfig(),
				hypothesis: {
					...hypothesis,
					primaryMetric: [] as unknown as typeof hypothesis.primaryMetric,
				},
			}),
		).rejects.toThrow("primaryMetric must be an object, received []");
	});
});

describe("provisionCampaignsPhase variant order", () => {
	test("records reconciled and created campaigns in declared variant order", async () => {
		const fixture: AbTest = {
			...createAbTestFixture(),
			variants: [
				{ id: "variant-a", name: "A", percentage: 34, contentOverrides: {} },
				{ id: "variant-b", name: "B", percentage: 33, contentOverrides: {} },
				{ id: "variant-c", name: "C", percentage: 33, contentOverrides: {} },
			],
			pendingCreate: { config: createTestConfig() },
		};
		const createdFor: string[][] = [];
		const integration = {
			// A crashed attempt already created B and C; only A is missing.
			findCampaignsByTestTag: async () => [
				{
					id: 302,
					tags: ["abtest:test_fixture", "variant:variant-b"],
					status: "draft",
				},
				{
					id: 303,
					tags: ["abtest:test_fixture", "variant:variant-c"],
					status: "draft",
				},
			],
			createTestCampaignsForVariants: async (
				_test: AbTest,
				_baseConfig: unknown,
				variantIds: readonly string[],
			) => {
				createdFor.push([...variantIds]);
				return [{ variantId: "variant-a", campaignId: 301 }];
			},
		} as unknown as ListmonkAbTestIntegration;
		const service = new AbTestService(integration);

		const phased = await service.provisionCampaignsPhase(fixture);

		expect(createdFor).toEqual([["variant-a"]]);
		expect(phased.campaignMappings).toEqual([
			{ variantId: "variant-a", campaignId: 301 },
			{ variantId: "variant-b", campaignId: 302 },
			{ variantId: "variant-c", campaignId: 303 },
		]);
	});
});

describe("deleteTestResources retry safety", () => {
	test("skips already-removed campaigns and lists and continues remaining cleanup", async () => {
		const deletedCampaigns: number[] = [];
		const deletedLists: number[] = [];
		const client = {
			campaign: {
				getById: async ({ path }: { path: { id: number } }) => {
					// Campaign 1 was already removed in the first attempt;
					// campaign 2 still needs cleanup.
					if (path.id === 1) {
						return {
							error: { message: "campaign not found" },
							response: { status: 404 },
						};
					}
					return { data: { id: path.id, status: "draft" } };
				},
				delete: async ({ path }: { path: { id: number } }) => {
					deletedCampaigns.push(path.id);
					return { data: true };
				},
			},
			list: {
				getById: async ({ path }: { path: { list_id: number } }) => ({
					data: { id: path.list_id },
				}),
				delete: async ({ path }: { path: { list_id: number } }) => {
					deletedLists.push(path.list_id);
					return { data: true };
				},
			},
			// No subscriber unsubscribed from either temporary list.
			subscriber: {
				list: async () => ({ data: { results: [], total: 0 } }),
				listRaw: async () => ({ data: { results: [], total: 0 } }),
			},
		} as unknown as ListmonkClient;

		const integration = new ListmonkAbTestIntegration(client);
		await integration.deleteTestResources({
			campaignIds: [1, 2],
			listIds: [10, 11],
		});

		expect(deletedCampaigns).toEqual([2]);
		expect(deletedLists).toEqual([11, 10]);
	});

	test("cancels paused campaigns before deleting their resources", async () => {
		const transitions: Array<{ id: number; status: string }> = [];
		const deletedCampaigns: number[] = [];
		const client = {
			campaign: {
				getById: async () => ({ data: { id: 3, status: "paused" } }),
				updateStatus: async ({
					path,
					body,
				}: {
					path: { id: number };
					body: { status: string };
				}) => {
					transitions.push({ id: path.id, status: body.status });
					return { data: true };
				},
				delete: async ({ path }: { path: { id: number } }) => {
					deletedCampaigns.push(path.id);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;

		const integration = new ListmonkAbTestIntegration(client);
		await integration.deleteTestResources({ campaignIds: [3], listIds: [] });

		expect(transitions).toEqual([{ id: 3, status: "cancelled" }]);
		expect(deletedCampaigns).toEqual([3]);
	});

	test("steps past campaigns Listmonk 6.2 reports as not found with HTTP 400", async () => {
		// A retry after an earlier attempt deleted the campaigns: Listmonk 6.2
		// answers the fetch with 400 "Campaign not found", not 404.
		const deletedLists: number[] = [];
		const client = {
			campaign: {
				getById: async () => ({
					error: { message: "Campaign not found" },
					response: { status: 400 },
				}),
				delete: async () => {
					throw new Error("an already-deleted campaign must not be deleted");
				},
			},
			list: {
				getById: async ({ path }: { path: { list_id: number } }) => ({
					data: { id: path.list_id },
				}),
				delete: async ({ path }: { path: { list_id: number } }) => {
					deletedLists.push(path.list_id);
					return { data: true };
				},
			},
			subscriber: {
				list: async () => ({ data: { results: [], total: 0 } }),
				listRaw: async () => ({ data: { results: [], total: 0 } }),
			},
		} as unknown as ListmonkClient;

		await new ListmonkAbTestIntegration(client).deleteTestResources({
			campaignIds: [1, 2],
			listIds: [10, 11],
		});

		expect(deletedLists).toEqual([11, 10]);
	});

	test("still fails on other HTTP 400 answers to the campaign fetch", async () => {
		const deleteList = mock(async () => ({ data: true }));
		const client = {
			campaign: {
				getById: async () => ({
					error: { message: "Invalid campaign ID" },
					response: { status: 400 },
				}),
			},
			list: { delete: deleteList },
			subscriber: {
				list: async () => ({ data: { results: [], total: 0 } }),
			},
		} as unknown as ListmonkClient;

		await expect(
			new ListmonkAbTestIntegration(client).deleteTestResources({
				campaignIds: [1],
				listIds: [10],
			}),
		).rejects.toThrow("Failed to fetch campaign 1");
		expect(deleteList).not.toHaveBeenCalled();
	});
});

describe("segmentSubscribersForHoldout stratification", () => {
	type SubscriberRecord = {
		id: number;
		uuid: string;
		email: string;
		name: string;
		status: string;
		lists: { id: number; subscription_status: string; name: string }[];
	};

	function makeAudience(): SubscriberRecord[] {
		const domains: Record<string, number> = {
			"gmail.com": 60,
			"naver.com": 30,
			"example.com": 30,
		};
		const subscribers: SubscriberRecord[] = [];
		let id = 1;
		for (const [domain, count] of Object.entries(domains)) {
			for (let i = 0; i < count; i += 1) {
				subscribers.push({
					id,
					uuid: `strat-uuid-${String(id).padStart(4, "0")}`,
					email: `strat${id}@${domain}`,
					name: `Strat ${id}`,
					status: "enabled",
					lists: [
						{
							id: 1,
							subscription_status: "unconfirmed",
							name: "Source",
						},
					],
				});
				id += 1;
			}
		}
		return subscribers;
	}

	// Source list 1 is single opt-in, so its unconfirmed members are
	// deliverable.
	const sourceListReader = async ({
		path,
	}: {
		path: { list_id: number };
	}) => ({ data: { id: path.list_id, optin: "single" } });

	test("warns and falls back when a member lacks an email", async () => {
		const audience = makeAudience();
		const [first] = audience;
		if (!first) throw new Error("makeAudience returned no subscribers");
		audience[0] = { ...first, email: "" };
		const createdLists: { id: number; tags: string[] }[] = [];
		const membershipByList = new Map<number, number[]>();
		let nextListId = 7001;
		const warnings: string[] = [];
		const originalWarn = console.warn;
		console.warn = (...args: unknown[]) => {
			warnings.push(args.map(String).join(" "));
		};

		const client = {
			subscriber: {
				list: async ({ query }: { query?: Record<string, unknown> }) => {
					const listId = Number(query?.list_id ?? 0);
					const page = Number(query?.page ?? 1);
					const perPage = Number(query?.per_page ?? 500);
					const scoped = audience.filter((subscriber) =>
						subscriber.lists.some((entry) => entry.id === listId),
					);
					const start = (page - 1) * perPage;
					return {
						data: {
							results: scoped.slice(start, start + perPage),
							total: scoped.length,
							per_page: perPage,
							page,
						},
					};
				},
				manageLists: async ({
					body,
				}: {
					body: { ids: number[]; target_list_ids: number[] };
				}) => {
					for (const listId of body.target_list_ids) {
						const existing = membershipByList.get(listId) ?? [];
						membershipByList.set(listId, [...existing, ...body.ids]);
					}
					return { data: true };
				},
			},
			list: {
				// The audience resolver reads the source list's opt-in mode.
				getById: sourceListReader,
				create: async ({ body }: { body: { name: string; tags?: string[] } }) => {
					const id = nextListId;
					nextListId += 1;
					createdLists.push({ id, tags: body.tags ?? [] });
					return { data: { id, name: body.name } };
				},
			},
		} as unknown as ListmonkClient;

		try {
			const integration = new ListmonkAbTestIntegration(client);
			const result = await integration.segmentSubscribersForHoldout(
				[1],
				[
					{ id: "variant-a", name: "A", percentage: 50, contentOverrides: {} },
					{ id: "variant-b", name: "B", percentage: 50, contentOverrides: {} },
				],
				50,
				{
					testId: "no-email-test",
					assignmentSeed: "no-email-seed",
					stratificationPolicy: {
						...DEFAULT_STRATIFICATION_POLICY,
						enabled: true,
					},
				},
			);

			expect(result.stratification).toBeUndefined();
			expect(
				result.assignmentManifest.checksumProvenance,
			).toBeUndefined();
			expect(warnings.some((line) => line.includes("lack an email"))).toBe(
				true,
			);
			// The fallback assignment is the unstratified ranked manifest:
			// re-deriving the manifest from the same seed reproduces the
			// persisted checksums exactly.
			const emailById = new Map(audience.map((s) => [s.id, s]));
			const uuidById = new Map(audience.map((s) => [s.id, s.uuid]));
			const eligible = audience
				.filter((s) => s.status === "enabled")
				.map((s) => ({
					subscriberId: s.id,
					subscriberUuid: s.uuid,
					email: emailById.get(s.id)?.email,
				}));
			const rederived = buildAssignmentManifest({
				testId: "no-email-test",
				seed: "no-email-seed",
				audience: {
					capturedAt: result.audienceSnapshot.capturedAt,
					sourceListIds: [1],
					subscriberCount: eligible.length,
					subscriberChecksum: result.audienceSnapshot.subscriberChecksum,
					eligibilityPolicyVersion: 2,
				},
				members: eligible,
				variants: [
					{ id: "variant-a", name: "A", percentage: 50, contentOverrides: {} },
					{ id: "variant-b", name: "B", percentage: 50, contentOverrides: {} },
				],
				testGroupPercentage: 50,
			});
			expect(
				result.assignmentManifest.groups.map((group) => [
					group.kind,
					group.subscriberChecksum,
				]),
			).toEqual(
				rederived.groups.map((group) => [
					group.kind,
					group.subscriberChecksum,
				]),
			);
			expect(uuidById.size).toBeGreaterThan(0);
		} finally {
			console.warn = originalWarn;
		}
	});

	test("applies the quota matrix to the actual recipient slices", async () => {
		const audience = makeAudience();
		const createdLists: { id: number; tags: string[] }[] = [];
		const membershipByList = new Map<number, number[]>();
		let nextListId = 5001;

		const client = {
			subscriber: {
				list: async ({ query }: { query?: Record<string, unknown> }) => {
					const listId = Number(query?.list_id ?? 0);
					const page = Number(query?.page ?? 1);
					const perPage = Number(query?.per_page ?? 500);
					const scoped = audience.filter((subscriber) =>
						subscriber.lists.some((entry) => entry.id === listId),
					);
					const start = (page - 1) * perPage;
					const slice = scoped.slice(start, start + perPage);
					return {
						data: {
							results: slice,
							total: scoped.length,
							per_page: perPage,
							page,
						},
					};
				},
				manageLists: async ({
					body,
				}: {
					body: { action: string; ids: number[]; target_list_ids: number[] };
				}) => {
					for (const listId of body.target_list_ids) {
						const existing = membershipByList.get(listId) ?? [];
						membershipByList.set(listId, [...existing, ...body.ids]);
					}
					return { data: true };
				},
			},
			list: {
				getById: sourceListReader,
				create: async ({ body }: { body: { name: string; tags?: string[] } }) => {
					const id = nextListId;
					nextListId += 1;
					createdLists.push({ id, tags: body.tags ?? [] });
					return { data: { id, name: body.name } };
				},
			},
		} as unknown as ListmonkClient;

		const integration = new ListmonkAbTestIntegration(client);
		const result = await integration.segmentSubscribersForHoldout(
			[1],
			[
				{
					id: "variant-a",
					name: "A",
					percentage: 50,
					contentOverrides: {},
				},
				{
					id: "variant-b",
					name: "B",
					percentage: 50,
					contentOverrides: {},
				},
			],
			50,
			{
				testId: "strat-test",
				assignmentSeed: "strat-seed",
				stratificationPolicy: {
					...DEFAULT_STRATIFICATION_POLICY,
					enabled: true,
					minimumStratumSize: 2,
				},
			},
		);

		expect(result.stratification).toBeDefined();
		expect(result.assignmentManifest.checksumProvenance).toBe(
			"stratified-v1",
		);
		expect(result.testGroupSize + result.holdoutGroupSize).toBe(
			audience.length,
		);

		const emailById = new Map(audience.map((s) => [s.id, s.email]));
		const stratumOf = (id: number): string => {
			const email = emailById.get(id) ?? "";
			const domain = email.slice(email.lastIndexOf("@") + 1);
			if (domain === "gmail.com" || domain === "googlemail.com") return "gmail";
			if (domain === "naver.com") return "naver";
			return "other";
		};
		const groupKeyOfList = (listId: number): string => {
			const list = createdLists.find((entry) => entry.id === listId);
			const tags = list?.tags ?? [];
			if (tags.includes("abtest-role:holdout")) return "holdout";
			const variantTag = tags.find((tag) => tag.startsWith("abtest-variant:"));
			return variantTag ? `variant:${variantTag.slice("abtest-variant:".length)}` : "?";
		};

		const quotas = result.stratification?.quotas ?? {};
		// The persisted manifest's per-group checksums must describe the
		// slices actually applied, not the unstratified ranked slices, so a
		// later drift check never reports false drift under stratification.
		const uuidById = new Map(audience.map((s) => [s.id, s.uuid]));
		const checksumByGroupKey = new Map(
			result.assignmentManifest.groups.map((group) => [
				group.kind === "variant" ? `variant:${group.variantId}` : "holdout",
				group.subscriberChecksum,
			]),
		);
		for (const [listId, memberIds] of membershipByList) {
			const groupKey = groupKeyOfList(listId);
			expect(checksumByGroupKey.get(groupKey)).toBe(
				groupChecksum(memberIds.map((id) => uuidById.get(id) ?? "")),
			);
			const counts: Record<string, number> = {};
			for (const id of memberIds) {
				const stratum = stratumOf(id);
				counts[stratum] = (counts[stratum] ?? 0) + 1;
			}
			for (const [stratum, count] of Object.entries(counts)) {
				expect(count).toBe<number | undefined>(quotas[stratum]?.[groupKey]);
			}
			const expectedTotal = Object.values(quotas).reduce(
				(sum, row) => sum + (row[groupKey] ?? 0),
				0,
			);
			expect(memberIds).toHaveLength(expectedTotal);
		}

		// Deterministic re-derivation under the same seed produces the same
		// membership, which is what crash-resume adoption relies on.
		const firstPassMemberships = [...membershipByList.entries()].map(
			([listId, memberIds]) => ({
				groupKey: groupKeyOfList(listId),
				memberIds: [...memberIds].sort((a, b) => a - b),
			}),
		);
		membershipByList.clear();
		createdLists.length = 0;
		nextListId = 6001;
		const rerun = await integration.segmentSubscribersForHoldout(
			[1],
			[
				{
					id: "variant-a",
					name: "A",
					percentage: 50,
					contentOverrides: {},
				},
				{
					id: "variant-b",
					name: "B",
					percentage: 50,
					contentOverrides: {},
				},
			],
			50,
			{
				testId: "strat-test",
				assignmentSeed: "strat-seed",
				stratificationPolicy: {
					...DEFAULT_STRATIFICATION_POLICY,
					enabled: true,
					minimumStratumSize: 2,
				},
			},
		);
		expect(rerun.stratification).toEqual(result.stratification);
		const rerunMemberships = [...membershipByList.entries()].map(
			([listId, memberIds]) => ({
				groupKey: groupKeyOfList(listId),
				memberIds: [...memberIds].sort((a, b) => a - b),
			}),
		);
		expect(rerunMemberships.sort((a, b) =>
			a.groupKey < b.groupKey ? -1 : a.groupKey > b.groupKey ? 1 : 0,
		)).toEqual(
			firstPassMemberships.sort((a, b) =>
				a.groupKey < b.groupKey ? -1 : a.groupKey > b.groupKey ? 1 : 0,
			),
		);
	});
});

describe("source-list consent across recipient-selection paths", () => {
	type MembershipStatus = "unconfirmed" | "confirmed" | "unsubscribed";

	// Shaped like Listmonk v6.2 `GET /subscribers?list_id=` rows: memberships
	// live in `lists[]`, never in the top-level subscriber status.
	function member(
		id: number,
		status: "enabled" | "disabled" | "blocklisted",
		memberships: Record<number, MembershipStatus>,
	) {
		return {
			id,
			uuid: `consent-uuid-${id}`,
			email: `consent${id}@example.com`,
			name: `Consent ${id}`,
			status,
			lists: Object.entries(memberships).map(([listId, subscription]) => ({
				id: Number(listId),
				subscription_status: subscription,
				status: "active",
			})),
		};
	}

	// List 1 is single opt-in; list 2 is double opt-in.
	const audience = [
		member(1, "enabled", { 1: "unconfirmed" }),
		member(2, "enabled", { 1: "unsubscribed" }),
		member(3, "enabled", { 2: "unconfirmed" }),
		member(4, "enabled", { 2: "confirmed" }),
		member(5, "blocklisted", { 1: "unsubscribed" }),
		member(6, "disabled", { 1: "confirmed" }),
		member(7, "enabled", { 1: "unsubscribed", 2: "confirmed" }),
	];
	const consentingIds = [1, 4, 7];
	const variants = [
		{ id: "variant-a", name: "A", percentage: 50, contentOverrides: {} },
		{ id: "variant-b", name: "B", percentage: 50, contentOverrides: {} },
	];

	function createConsentClient() {
		const addedIds: number[] = [];
		let nextListId = 9001;
		const client = {
			subscriber: {
				list: async ({ query }: { query?: { list_id?: number[] } }) => {
					const listId = query?.list_id?.[0];
					const results = audience.filter((subscriber) =>
						subscriber.lists.some((entry) => entry.id === listId),
					);
					return {
						data: { results, total: results.length, per_page: 500, page: 1 },
					};
				},
				manageLists: async ({ body }: { body: { ids: number[] } }) => {
					addedIds.push(...body.ids);
					return { data: true };
				},
			},
			list: {
				getById: async ({ path }: { path: { list_id: number } }) => ({
					data: {
						id: path.list_id,
						optin: path.list_id === 2 ? "double" : "single",
					},
				}),
				create: async ({ body }: { body: { name: string } }) => {
					const id = nextListId;
					nextListId += 1;
					return { data: { id, name: body.name } };
				},
			},
		} as unknown as ListmonkClient;
		return { client, addedIds };
	}

	test("holdout provisioning adds only consenting members to variant and holdout lists", async () => {
		const { client, addedIds } = createConsentClient();
		const integration = new ListmonkAbTestIntegration(client);
		const result = await integration.segmentSubscribersForHoldout(
			[1, 2],
			variants,
			50,
			{ testId: "consent-test", assignmentSeed: "consent-seed" },
		);

		expect([...addedIds].sort((a, b) => a - b)).toEqual(consentingIds);
		expect(result.testGroupSize + result.holdoutGroupSize).toBe(
			consentingIds.length,
		);
		expect(result.audienceSnapshot.subscriberCount).toBe(consentingIds.length);
		expect(result.audienceSnapshot.eligibilityPolicyVersion).toBe(2);
	});

	test("audience totals and the full-split path apply the same consent rule", async () => {
		const { client, addedIds } = createConsentClient();
		const integration = new ListmonkAbTestIntegration(client);

		// Create-time validation and sample-size recommendation size the
		// audience through getTotalSubscribers.
		expect(await integration.getTotalSubscribers([1, 2])).toBe(
			consentingIds.length,
		);
		expect(
			(await integration.getAllSubscribers([1, 2]))
				.map((subscriber) => subscriber.id)
				.sort((a, b) => a - b),
		).toEqual(consentingIds);

		await integration.segmentSubscribers([1, 2], variants, "consent-split");
		expect([...addedIds].sort((a, b) => a - b)).toEqual(consentingIds);
	});
});
