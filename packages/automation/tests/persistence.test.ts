import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import {
	invokeTemplateRegistryHistoryOperation,
	invokeTemplateRegistryRollbackOperation,
	invokeTemplateRegistrySyncOperation,
} from "../src/ops-operations";
import { runSegmentDriftSnapshot } from "../src/segment-drift";
import {
	getTemplateRegistryHistory,
	promoteTemplateVersion,
	rollbackTemplateVersion,
	selectTemplateRollbackTarget,
	syncTemplateRegistry,
	TemplateRegistryWriteTransactionError,
} from "../src/template-registry";

let temporaryDirectory: string | undefined;
let previousSegmentStore: string | undefined;
let previousTemplateStore: string | undefined;

async function useTemporaryStores() {
	temporaryDirectory = await mkdtemp(
		join(tmpdir(), "listmonk-ops-automation-"),
	);
	previousSegmentStore = process.env.LISTMONK_OPS_SEGMENT_STORE;
	previousTemplateStore = process.env.LISTMONK_OPS_TEMPLATE_REGISTRY;
	const segmentStorePath = join(temporaryDirectory, "segment-drift.json");
	const templateStorePath = join(temporaryDirectory, "template-registry.json");
	process.env.LISTMONK_OPS_SEGMENT_STORE = segmentStorePath;
	process.env.LISTMONK_OPS_TEMPLATE_REGISTRY = templateStorePath;
	return { segmentStorePath, templateStorePath };
}

/**
 * An in-memory Listmonk template that applies writes like the real remote,
 * so registry flows observe the content they promote or roll back.
 */
function createTemplateRemote(templateId: number, body: string) {
	const remote = { body, writes: [] as string[] };
	const client = {
		template: {
			getById: async () => ({
				data: {
					id: templateId,
					name: "Registry",
					type: "campaign",
					subject: "Subject",
					body: remote.body,
				},
			}),
			update: async ({ body: update }: { body: { body: string } }) => {
				remote.writes.push(update.body);
				remote.body = update.body;
				return { data: true };
			},
		},
	} as unknown as ListmonkClient;
	return { remote, client };
}

/**
 * Mimics Listmonk 6.2 campaign-template updates as observed on a local 6.2
 * instance: the name is stored as the subject, and a body_source sent
 * omitted, empty, or null keeps the stored one. A freshly created template
 * still has an empty subject.
 */
function createListmonkTemplateRemote(templateId: number, body: string) {
	const remote = {
		name: "Registry",
		subject: "",
		body,
		bodySource: null as string | null,
		writes: [] as string[],
	};
	const stored = () => ({
		id: templateId,
		name: remote.name,
		type: "campaign",
		subject: remote.subject,
		body: remote.body,
		body_source: remote.bodySource,
	});
	const client = {
		template: {
			getById: async () => ({ data: stored() }),
			update: async ({
				body: update,
			}: {
				body: { name: string; body: string; body_source?: string | null };
			}) => {
				remote.writes.push(update.body);
				remote.name = update.name;
				remote.subject = update.name;
				remote.body = update.body;
				if (update.body_source) {
					remote.bodySource = update.body_source;
				}
				return { data: stored() };
			},
		},
	} as unknown as ListmonkClient;
	return { remote, client };
}

/** Edit the template outside the registry, then capture it. */
async function editAndSync(
	remote: { body: string },
	client: ListmonkClient,
	templateId: number,
	body: string,
) {
	remote.body = body;
	// Distinct capture timestamps keep the version order stable.
	await Bun.sleep(2);
	return syncTemplateRegistry(client, { templateIds: [templateId] });
}

function versionIdFor(
	history: { versions: { versionId: string; snapshot: { body: string } }[] },
	body: string,
): string {
	const version = history.versions.find(
		(candidate) => candidate.snapshot.body === body,
	);
	if (!version) {
		throw new Error(`Expected a stored version with body ${body}`);
	}
	return version.versionId;
}

afterEach(async () => {
	if (previousSegmentStore === undefined) {
		delete process.env.LISTMONK_OPS_SEGMENT_STORE;
	} else {
		process.env.LISTMONK_OPS_SEGMENT_STORE = previousSegmentStore;
	}
	if (previousTemplateStore === undefined) {
		delete process.env.LISTMONK_OPS_TEMPLATE_REGISTRY;
	} else {
		process.env.LISTMONK_OPS_TEMPLATE_REGISTRY = previousTemplateStore;
	}
	previousSegmentStore = undefined;
	previousTemplateStore = undefined;

	if (temporaryDirectory) {
		await rm(temporaryDirectory, { recursive: true, force: true });
		temporaryDirectory = undefined;
	}
});

describe("automation persistence", () => {
	test("orders same-millisecond template versions by reserved capture order", () => {
		const capturedAt = "2026-09-27T03:00:00.000Z";
		const makeVersion = (
			versionId: string,
			captureOrder: number,
			body: string,
			hash: string,
		) => ({
			versionId,
			capturedAt,
			captureOrder,
			hash,
			snapshot: {
				id: 77,
				name: "Same millisecond",
				type: "campaign",
				subject: "",
				body,
			},
		});
		const previous = makeVersion("v_z_previous", 1, "<p>v1</p>", "hash-v1");
		const latest = makeVersion("v_a_latest", 2, "<p>v2</p>", "hash-v2");

		expect(
			selectTemplateRollbackTarget(
				{
					templateId: 77,
					activeVersionId: latest.versionId,
					versions: [latest, previous],
				},
				latest.hash,
			),
		).toMatchObject({ versionId: previous.versionId });
	});

	test("orders template history by capture order when the system clock moves backward", () => {
		const previous = {
			versionId: "v_first",
			capturedAt: "2026-09-27T03:00:00.000Z",
			captureOrder: 1,
			hash: "hash-v1",
			snapshot: {
				id: 78,
				name: "Clock rollback",
				type: "campaign",
				subject: "",
				body: "<p>v1</p>",
			},
		};
		const latest = {
			...previous,
			versionId: "v_second",
			capturedAt: "2026-09-27T02:59:59.000Z",
			captureOrder: 2,
			hash: "hash-v2",
			snapshot: { ...previous.snapshot, body: "<p>v2</p>" },
		};

		expect(
			selectTemplateRollbackTarget(
				{
					templateId: 78,
					activeVersionId: latest.versionId,
					versions: [previous, latest],
				},
				latest.hash,
			),
		).toMatchObject({ versionId: previous.versionId });
	});

	test("preserves every concurrent segment snapshot", async () => {
		const { segmentStorePath } = await useTemporaryStores();
		let requestCount = 0;
		// Force the later capture to commit first without relying on competing timers.
		let releaseFirstRequest = (): void => {};
		const firstRequestGate = new Promise<void>((resolve) => {
			releaseFirstRequest = resolve;
		});
		const client = {
			list: {
				list: async () => {
					requestCount += 1;
					const currentRequest = requestCount;
					if (currentRequest === 1) {
						await firstRequestGate;
					}
					return {
						data: {
							results: [
								{
									id: 1,
									name: "Audience",
									subscriber_count: currentRequest * 10,
								},
							],
						},
					};
				},
			},
		} as unknown as ListmonkClient;

		const firstSnapshot = runSegmentDriftSnapshot(client);
		// Keep the captures on distinct clock ticks so chronological ordering is testable.
		const firstCaptureUpperBound = Date.now();
		while (requestCount < 1 || Date.now() <= firstCaptureUpperBound) {
			await Bun.sleep(1);
		}
		const secondResult = await runSegmentDriftSnapshot(client).finally(
			releaseFirstRequest,
		);
		const firstResult = await firstSnapshot;
		const results = [firstResult, secondResult];
		const persisted = JSON.parse(await readFile(segmentStorePath, "utf8")) as {
			version: number;
			snapshots: Array<{ subscriberCount: number }>;
		};

		expect(results.map((result) => result.storePath)).toEqual([
			segmentStorePath,
			segmentStorePath,
		]);
		expect(persisted.version).toBe(1);
		expect(
			persisted.snapshots.map((snapshot) => snapshot.subscriberCount),
		).toEqual([10, 20]);
		expect(
			results.map((result) => result.comparisons[0]?.previousCount),
		).toEqual([undefined, undefined]);
	});

	test("bounds retained segment snapshots per list", async () => {
		const { segmentStorePath } = await useTemporaryStores();
		const snapshots = Array.from({ length: 1_000 }, (_, index) => ({
			capturedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
			listId: 1,
			listName: "Audience",
			subscriberCount: index,
		}));
		await writeFile(
			segmentStorePath,
			`${JSON.stringify({ version: 1, snapshots })}\n`,
			"utf8",
		);
		const client = {
			list: {
				list: async () => ({
					data: {
						results: [
							{
								id: 1,
								name: "Audience",
								subscriber_count: 1_001,
							},
						],
					},
				}),
			},
		} as unknown as ListmonkClient;

		await runSegmentDriftSnapshot(client);
		const persisted = JSON.parse(await readFile(segmentStorePath, "utf8")) as {
			snapshots: Array<{ subscriberCount: number }>;
		};

		expect(persisted.snapshots).toHaveLength(1_000);
		expect(persisted.snapshots.at(-1)?.subscriberCount).toBe(1_001);
		expect(persisted.snapshots[0]?.subscriberCount).toBe(1);
	});

	test("replaces same-key drift snapshots instead of double-weighting", async () => {
		const { segmentStorePath } = await useTemporaryStores();
		const client = {
			list: {
				list: async () => ({
					data: {
						results: [
							{
								id: 1,
								name: "Audience",
								subscriber_count: 100,
							},
						],
					},
				}),
			},
		} as unknown as ListmonkClient;

		const unkeyed = await runSegmentDriftSnapshot(client);
		expect(unkeyed.replaced).toBe(0);
		expect(unkeyed.comparisons[0]?.previousCount).toBeUndefined();

		// Comparison history uses a strict capturedAt < current. Capture
		// timestamps are Date.toISOString() (millisecond precision), so a
		// same-tick keyed sample would not see the unkeyed predecessor.
		const unkeyedTick = Date.now();
		while (Date.now() <= unkeyedTick) {
			await Bun.sleep(1);
		}

		const firstKeyed = await runSegmentDriftSnapshot(client, {
			sampleKey: "2026-08-19",
		});
		expect(firstKeyed.replaced).toBe(0);
		// The keyed sample compares against the prior unkeyed snapshot, not itself.
		expect(firstKeyed.comparisons[0]?.previousCount).toBe(100);

		const retriedKeyed = await runSegmentDriftSnapshot(client, {
			sampleKey: "2026-08-19",
		});
		// A completed keyed sample replays from the store: the retry returns
		// the originally committed measurement without fetching live counts
		// or overwriting the period's sample.
		expect(retriedKeyed.replaced).toBe(0);
		expect(retriedKeyed.capturedAt).toBe(firstKeyed.capturedAt);
		// The replay returns the ORIGINAL measurement — including its
		// comparison fields — not a recomputation.
		expect(retriedKeyed.comparisons).toEqual(firstKeyed.comparisons);
		expect(retriedKeyed.alerts).toEqual(firstKeyed.alerts);

		const persisted = JSON.parse(await readFile(segmentStorePath, "utf8")) as {
			version: number;
			snapshots: Array<{ sampleKey?: string }>;
		};
		expect(persisted.snapshots.map((snapshot) => snapshot.sampleKey)).toEqual([
			undefined,
			"2026-08-19",
		]);

		await expect(
			runSegmentDriftSnapshot(client, { sampleKey: "   " }),
		).rejects.toThrow("sample key must be a non-empty");
		await expect(
			runSegmentDriftSnapshot(client, {
				sampleKey: `k-${"x".repeat(200)}`,
			}),
		).rejects.toThrow("at most 200 trimmed characters");
		const duplicatedIds = await runSegmentDriftSnapshot(
			{
				list: {
					getById: async () => ({
						data: { id: 7, name: "Repeated", subscriber_count: 5 },
					}),
				},
			} as unknown as ListmonkClient,
			{ listIds: [7, 7], sampleKey: "dup-check" },
		);
		expect(duplicatedIds.replaced).toBe(0);
		expect(duplicatedIds.comparisons).toHaveLength(1);

		// A persisted overlength key is rejected when the store is read, so
		// store state the supported transports could never create cannot
		// silently flow back through a later run.
		const reread = JSON.parse(await readFile(segmentStorePath, "utf8")) as {
			snapshots: Array<{ sampleKey?: string }>;
		};
		reread.snapshots[0]!.sampleKey = `bad-${"y".repeat(200)}`;
		await writeFile(
			segmentStorePath,
			`${JSON.stringify(reread)}\n`,
			"utf8",
		);
		await expect(
			runSegmentDriftSnapshot(client, { sampleKey: "after-bad-read" }),
		).rejects.toThrow("failed schema validation");

		// Whitespace-only persisted keys are also rejected on read.
		const whitespaceRead = JSON.parse(
			await readFile(segmentStorePath, "utf8"),
		) as { snapshots: Array<{ sampleKey?: string }> };
		for (const snapshot of whitespaceRead.snapshots) {
			if (snapshot.sampleKey !== undefined) {
				snapshot.sampleKey = "   ";
			}
		}
		await writeFile(
			segmentStorePath,
			`${JSON.stringify(whitespaceRead)}\n`,
			"utf8",
		);
		await expect(
			runSegmentDriftSnapshot(client, {}),
		).rejects.toThrow("failed schema validation");
	});

	test("keeps the newest same-key snapshot when runs overlap", async () => {
		const { segmentStorePath } = await useTemporaryStores();
		const client = {
			list: {
				list: async () => ({
					data: {
						results: [
							{ id: 1, name: "Audience", subscriber_count: 100 },
						],
					},
				}),
			},
		} as unknown as ListmonkClient;

		// Simulate the winning run of a same-key race: its snapshot is already
		// committed with a capture timestamp newer than any later retry can have.
		await writeFile(
			segmentStorePath,
			`${JSON.stringify({
				version: 1,
				snapshots: [
					{
						capturedAt: "2999-01-01T00:00:00.000Z",
						listId: 1,
						listName: "Audience",
						subscriberCount: 100,
						sampleKey: "race",
					},
				],
			})}\n`,
			"utf8",
		);

		const staleRun = await runSegmentDriftSnapshot(client, {
			sampleKey: "race",
		});
		// The stale run neither replaces the newer snapshot nor appends a
		// duplicate: the newest same-key capture wins.
		expect(staleRun.replaced).toBe(0);
		const persisted = JSON.parse(await readFile(segmentStorePath, "utf8")) as {
			snapshots: Array<{
				capturedAt: string;
				listId: number;
				listName: string;
				subscriberCount: number;
				sampleKey?: string;
			}>;
		};
		expect(
			persisted.snapshots.filter((s) => s.sampleKey === "race"),
		).toEqual([
			{
				capturedAt: "2999-01-01T00:00:00.000Z",
				listId: 1,
				listName: "Audience",
				subscriberCount: 100,
				sampleKey: "race",
			},
		]);
	});

	test("serializes template versions, promotion, and rollback", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let requestCount = 0;
		const remote = { subjectOverride: undefined as string | undefined };
		const updatedSubjects: string[] = [];
		const client = {
			template: {
				getById: async () => {
					requestCount += 1;
					const currentRequest = requestCount;
					if (currentRequest === 1) {
						await Bun.sleep(10);
					}
					return {
						data: {
							id: 1,
							name: "Transactional template",
							type: "campaign",
							subject:
								remote.subjectOverride ??
								(currentRequest === 1 ? "Subject 1" : "Subject 2"),
							body: "<p>Body</p>",
						},
					};
				},
				// Apply writes like the real remote: an unpinned rollback
				// resolves its target from the live template content.
				update: async ({ body }: { body: { subject: string } }) => {
					updatedSubjects.push(body.subject);
					remote.subjectOverride = body.subject;
					return { data: {} };
				},
			},
		} as unknown as ListmonkClient;

		const firstSync = syncTemplateRegistry(client, { templateIds: [1] });
		while (requestCount < 1) {
			await Bun.sleep(1);
		}
		await Bun.sleep(2);
		const secondSync = syncTemplateRegistry(client, { templateIds: [1] });
		await Promise.all([firstSync, secondSync]);
		const initialHistory = await getTemplateRegistryHistory(1);
		expect(initialHistory.storePath).toBe(templateStorePath);
		expect(
			initialHistory.versions
				.map((version) => version.snapshot.subject)
				.sort(),
		).toEqual(["Subject 1", "Subject 2"]);
		expect(initialHistory.versions.at(-1)?.snapshot.subject).toBe("Subject 2");
		// The older capture may commit last, but it never becomes active:
		// only the newest observation describes what is live.
		expect(initialHistory.activeVersionId).toBe(
			initialHistory.versions.at(-1)?.versionId,
		);

		const unchanged = await syncTemplateRegistry(client, { templateIds: [1] });
		expect(unchanged.createdVersions).toBe(0);
		expect((await getTemplateRegistryHistory(1)).versions).toHaveLength(2);

		const firstVersion = initialHistory.versions[0];
		const lastVersion = initialHistory.versions.at(-1);
		if (!firstVersion || !lastVersion) {
			throw new Error("Expected a second persisted template version");
		}
		// Drift the remote off the captured content so promoting the latest
		// version is a genuine write: with the remote already matching, the
		// promote short-circuits as already-current.
		remote.subjectOverride = "Subject 2 externally touched";
		await promoteTemplateVersion(client, 1, lastVersion.versionId);
		const rolledBack = await rollbackTemplateVersion(client, 1);

		expect(updatedSubjects).toEqual([
			lastVersion.snapshot.subject,
			firstVersion.snapshot.subject,
		]);
		expect(rolledBack.versionId).toBe(firstVersion.versionId);
		const finalHistory = await getTemplateRegistryHistory(1);
		expect(finalHistory.activeVersionId).toBe(firstVersion.versionId);
	});

	test("redacts remote template errors from registry sync results", async () => {
		await useTemporaryStores();
		const client = {
			template: {
				getById: async () => {
					throw new Error(
						"remote token=private-template-token https://internal.example",
					);
				},
			},
		} as unknown as ListmonkClient;

		let capturedFailure:
			| Readonly<{ templateId: number; error: unknown }>
			| undefined;
		const result = await syncTemplateRegistry(client, {
			templateIds: [42],
			onCaptureError: async (failure) => {
				capturedFailure = failure;
				throw new Error("diagnostic sink failed");
			},
		});
		expect(result.errors).toEqual(["Template 42: capture failed"]);
		expect(capturedFailure).toMatchObject({
			templateId: 42,
			error: expect.any(Error),
		});
		const serialized = JSON.stringify(result);
		expect(serialized).not.toContain("private-template-token");
		expect(serialized).not.toContain("internal.example");
	});

	test("pins registry rollbacks to an explicit target version", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let body = "<p>v1</p>";
		const client = {
			template: {
				getById: async () => ({
					data: { id: 10, name: "Pinned", type: "campaign", body },
				}),
				// Apply writes like the real remote so the rollback's
				// already-applied verification observes them.
				update: async ({ body: updateBody }: { body: { body: string } }) => {
					body = updateBody.body;
					return { data: true };
				},
			},
		} as unknown as import("@listmonk-ops/openapi").ListmonkClient;
		const { syncTemplateRegistry, rollbackTemplateVersion } =
			await import("../src/template-registry");
		await syncTemplateRegistry(client, { templateIds: [10] });
		// A changed body creates the second version rollback targets; keep
		// the captures on distinct timestamps so version ordering is stable.
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [10] });

		const record = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<
				string,
				{ versions: { versionId: string }[]; activeVersionId?: string }
			>;
		};
		// The second sync recorded the live v2 content and made it active, so
		// the v1 capture is the pinned rollback's genuine previous version.
		const [older, newer] = record.templates["10"]!.versions;
		expect(record.templates["10"]!.activeVersionId).toBe(newer!.versionId);
		const target = older!.versionId;

		const rolled = await rollbackTemplateVersion(client, 10, {
			toVersionId: target,
		});
		expect(rolled.rolledBack).toBe(true);
		expect(rolled.activeVersionId).toBe(target);
		expect(body).toBe("<p>v1</p>");

		// An identical pinned retry is a documented no-op.
		const retried = await rollbackTemplateVersion(client, 10, {
			toVersionId: target,
		});
		expect(retried.rolledBack).toBe(false);
		expect(retried.activeVersionId).toBe(target);
	});

	test("conflicts ABA rollbacks through the source pin", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let body = "<p>v1</p>";
		const client = {
			template: {
				getById: async () => ({
					data: { id: 11, name: "ABA", type: "campaign", body },
				}),
				// Apply writes like the real remote so the rollback's
				// already-applied verification observes them.
				update: async ({ body: updateBody }: { body: { body: string } }) => {
					body = updateBody.body;
					return { data: true };
				},
			},
		} as unknown as import("@listmonk-ops/openapi").ListmonkClient;
		const { syncTemplateRegistry, rollbackTemplateVersion } =
			await import("../src/template-registry");
		await syncTemplateRegistry(client, { templateIds: [11] });
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [11] });

		const record = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<
				string,
				{ versions: { versionId: string }[]; activeVersionId?: string }
			>;
		};
		// The second sync recorded the live v2 content and made it active,
		// so the v1 capture is the rollback's genuine previous target.
		const { promoteTemplateVersion } = await import("../src/template-registry");
		const active = record.templates["11"]!.activeVersionId!;
		const previous = record.templates["11"]!.versions.find(
			(version) => version.versionId !== active,
		)!;

		// Pin the observed source (active) and target (previous): the
		// rollback fires once...
		const rolled = await rollbackTemplateVersion(client, 11, {
			toVersionId: previous.versionId,
			fromVersionId: active,
		});
		expect(rolled.rolledBack).toBe(true);

		// ...promoting the original back (the ABA transition) restores the
		// expected previous-version relationship, so a to-only repeat would
		// silently roll again — the source pin conflicts instead.
		await promoteTemplateVersion(client, 11, active);
		await expect(
			rollbackTemplateVersion(client, 11, {
				toVersionId: previous.versionId,
				fromVersionId: previous.versionId,
			}),
		).rejects.toThrow(/source pin .* no longer matches/);

		// A matching source pin on the current head stays a no-op retry.
		const noop = await rollbackTemplateVersion(client, 11, {
			toVersionId: active,
			fromVersionId: active,
		});
		expect(noop.rolledBack).toBe(false);
	});

	test("conflicts registry head cycles through the head revision pin", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let body = "<p>v1</p>";
		const client = {
			template: {
				getById: async () => ({
					data: { id: 12, name: "Head", type: "campaign", body },
				}),
				// Apply writes like the real remote so the rollback's
				// already-applied verification observes them.
				update: async ({ body: updateBody }: { body: { body: string } }) => {
					body = updateBody.body;
					return { data: true };
				},
			},
		} as unknown as import("@listmonk-ops/openapi").ListmonkClient;
		const { syncTemplateRegistry, rollbackTemplateVersion } =
			await import("../src/template-registry");
		await syncTemplateRegistry(client, { templateIds: [12] });
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [12] });

		const record = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<string, { versions: { versionId: string }[] }>;
		};
		const { promoteTemplateVersion, getTemplateRegistryHistory } =
			await import("../src/template-registry");
		const versions = record.templates["12"]!.versions;
		// The second sync made the live v2 capture active without a
		// registry-managed write, so the head revision is still 0.
		const observed = await getTemplateRegistryHistory(12);
		expect(observed.headRevision).toBe(0);
		const newer = versions.find(
			(version) => version.versionId === observed.activeVersionId,
		)!;
		const olderVersionId = versions.find(
			(version) => version.versionId !== newer.versionId,
		)!.versionId;

		// v2 → v1 → v2: a full cycle that restores both the active version
		// id and the remote content. Every registry-managed transition
		// advances the monotonic head revision, which is what a pinned retry
		// echoes.
		const rolled = await rollbackTemplateVersion(client, 12, {
			toVersionId: olderVersionId,
			fromVersionId: newer.versionId,
		});
		expect(rolled.headRevision).toBe(1);
		const cyclePromote = await promoteTemplateVersion(
			client,
			12,
			newer.versionId,
		);
		expect(cyclePromote.headRevision).toBe(2);
		expect((await getTemplateRegistryHistory(12)).headRevision).toBe(2);

		// After the cycle the registry is indistinguishable from the original
		// observation — same active version, same remote hash — so a retry
		// echoing the original pins AND the echoed head revision conflicts
		// instead of silently rolling back over the re-promotion.
		await expect(
			rollbackTemplateVersion(client, 12, {
				toVersionId: olderVersionId,
				fromVersionId: newer.versionId,
				expectedHeadRevision: rolled.headRevision,
			}),
		).rejects.toThrow(/head revision pin .* no longer matches/);

		// A same-version re-promotion — the registry-managed way to restore
		// drifted remote content — is still a write: it advances the head,
		// so a stale pinned rollback from before it conflicts even though
		// the active version never changed. (Drift the remote first: with
		// the remote still matching, the promote short-circuits as
		// already-current instead of writing.)
		body = "<p>drifted</p>";
		const rePromote = await promoteTemplateVersion(
			client,
			12,
			newer.versionId,
		);
		expect(rePromote.headRevision).toBe(3);
		expect(rePromote.activeVersionId).toBe(newer.versionId);
		await expect(
			rollbackTemplateVersion(client, 12, {
				toVersionId: olderVersionId,
				fromVersionId: newer.versionId,
				expectedHeadRevision: 2,
			}),
		).rejects.toThrow(/head revision pin .* no longer matches/);

		// Without the head pin this cycle is indistinguishable from the
		// original observation and an echoed retry would roll again; a fresh
		// observation via history pins the current head, and that retry is
		// the already-applied no-op.
		const currentHead = (await getTemplateRegistryHistory(12)).headRevision;
		const noop = await rollbackTemplateVersion(client, 12, {
			toVersionId: newer.versionId,
			fromVersionId: newer.versionId,
			expectedHeadRevision: currentHead,
		});
		expect(noop.rolledBack).toBe(false);
	});

	test("reapplies a rollback whose target drifted while marked active", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let body = "<p>v1</p>";
		const writtenBodies: string[] = [];
		const client = {
			template: {
				getById: async () => ({
					data: { id: 15, name: "Drifted", type: "campaign", body },
				}),
				update: async ({ body: updateBody }: { body: { body: string } }) => {
					writtenBodies.push(updateBody.body);
					body = updateBody.body;
					return { data: true };
				},
			},
		} as unknown as import("@listmonk-ops/openapi").ListmonkClient;
		const { syncTemplateRegistry, rollbackTemplateVersion } =
			await import("../src/template-registry");
		await syncTemplateRegistry(client, { templateIds: [15] });
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [15] });
		const { getTemplateRegistryHistory } = await import(
			"../src/template-registry"
		);
		const history = await getTemplateRegistryHistory(15);
		// The second sync made the live v2 capture active, so the v1 capture
		// is the rollback target.
		const target = history.versions.find(
			(version) => version.versionId !== history.activeVersionId,
		)!.versionId;
		// Make the target (v1) the active version through the normal
		// rollback path, so the remote genuinely carries it.
		const rolled = await rollbackTemplateVersion(client, 15, {
			toVersionId: target,
		});
		expect(rolled.rolledBack).toBe(true);

		// The remote drifts away from the target while the registry still
		// marks it active: a pinned retry must repair the drift, not report
		// an already-applied no-op over the wrong content.
		body = "<p>externally drifted</p>";
		const repaired = await rollbackTemplateVersion(client, 15, {
			toVersionId: target,
		});
		expect(repaired.rolledBack).toBe(true);
		expect(writtenBodies.at(-1)).toBe("<p>v1</p>");
		expect(body).toBe("<p>v1</p>");

		// With the remote matching again, the same pinned retry is the
		// documented no-op.
		const noop = await rollbackTemplateVersion(client, 15, {
			toVersionId: target,
		});
		expect(noop.rolledBack).toBe(false);
	});

	test("short-circuits an already-current promotion without writing", async () => {		await useTemporaryStores();
		let body = "<p>v1</p>";
		let updates = 0;
		const client = {
			template: {
				getById: async () => ({
					data: { id: 13, name: "Current", type: "campaign", body },
				}),
				// Apply writes like the real remote so the repeated promotion
				// observes the content the first one wrote.
				update: async ({ body: updateBody }: { body: { body: string } }) => {
					updates += 1;
					body = updateBody.body;
					return { data: true };
				},
			},
		} as unknown as import("@listmonk-ops/openapi").ListmonkClient;
		const { syncTemplateRegistry, promoteTemplateVersion } =
			await import("../src/template-registry");
		await syncTemplateRegistry(client, { templateIds: [13] });
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [13] });

		const history = await (
			await import("../src/template-registry")
		).getTemplateRegistryHistory(13);
		// The sync made the live v2 capture active; promoting the older v1
		// capture is a genuine write.
		const older = history.versions.find(
			(version) => version.versionId !== history.activeVersionId,
		)!;

		const promoted = await promoteTemplateVersion(client, 13, older.versionId);
		expect(promoted.promoted).toBe(true);
		expect(promoted.headRevision).toBe(1);
		expect(updates).toBe(1);

		// The remote still carries the promoted content, so repeating the
		// same promotion is an already-current no-op: no PUT, no head
		// advance, and other callers' head pins stay valid.
		const repeated = await promoteTemplateVersion(client, 13, older.versionId);
		expect(repeated.promoted).toBe(false);
		expect(repeated.headRevision).toBe(1);
		expect(updates).toBe(1);
	});

	test("does not report an unconfirmed remote commit for an already-current promotion", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let remoteUpdates = 0;
		let sabotageLocalCommit = false;
		const client = {
			template: {
				getById: async () => {
					if (sabotageLocalCommit) {
						await rm(templateStorePath, { force: true });
						await mkdir(templateStorePath);
					}
					return {
						data: {
							id: 14,
							name: "Current no-op",
							type: "campaign",
							subject: "Subject",
							body: "<p>Body</p>",
						},
					};
				},
				update: async () => {
					remoteUpdates += 1;
					return { data: {} };
				},
			},
		} as unknown as import("@listmonk-ops/openapi").ListmonkClient;
		const {
			syncTemplateRegistry,
			promoteTemplateVersion,
			getTemplateRegistryHistory,
			TemplateRegistryWriteTransactionError,
		} = await import("../src/template-registry");
		await syncTemplateRegistry(client, { templateIds: [14] });
		const history = await getTemplateRegistryHistory(14);
		const version = history.versions[0];
		if (!version) {
			throw new Error("Expected a persisted template version");
		}
		sabotageLocalCommit = true;

		let storeError: unknown;
		try {
			await promoteTemplateVersion(client, 14, version.versionId);
		} catch (error) {
			storeError = error;
		}
		// The no-op never touched Listmonk, so the failing local commit is
		// a plain store error — not the unconfirmed-remote-commit wrapper
		// that demands remote reconciliation.
		expect(storeError).toBeInstanceOf(Error);
		expect(storeError).not.toBeInstanceOf(
			TemplateRegistryWriteTransactionError,
		);
		expect(remoteUpdates).toBe(0);
	});

	test("conflicts rollbacks over remote drift through the hash pin", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let body = "<p>v1</p>";
		const client = {
			template: {
				getById: async () => ({
					data: { id: 12, name: "Drift", type: "campaign", body },
				}),
				update: async () => ({ data: true }),
			},
		} as unknown as import("@listmonk-ops/openapi").ListmonkClient;
		const { syncTemplateRegistry, rollbackTemplateVersion } =
			await import("../src/template-registry");
		await syncTemplateRegistry(client, { templateIds: [12] });
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [12] });

		const record = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<
				string,
				{ versions: { versionId: string }[]; activeVersionId?: string }
			>;
		};
		const active = record.templates["12"]!.activeVersionId!;
		const previous = record.templates["12"]!.versions.find(
			(version) => version.versionId !== active,
		)!;

		// The remote template mutates outside the registry before the retry:
		// the observed-hash pin conflicts instead of rolling back over it.
		body = "<p>externally mutated</p>";
		await expect(
			rollbackTemplateVersion(client, 12, {
				toVersionId: previous.versionId,
				fromVersionId: active,
				expectedRemoteHash: "sha256:0123456789abcdef0123456789abcdef",
			}),
		).rejects.toThrow(/remote hash mismatch/);
	});

	test("reports an unconfirmed registry commit after a remote promotion", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let remoteUpdates = 0;
		let failLocalCommit = false;
		let remoteSubject = "Subject A";
		const client = {
			template: {
				getById: async () => ({
					data: {
						id: 1,
						name: "Transactional template",
						type: "campaign",
						subject: remoteSubject,
						body: "<p>Body</p>",
					},
				}),
				update: async () => {
					remoteUpdates += 1;
					if (failLocalCommit) {
						await rm(templateStorePath, { force: true });
						await mkdir(templateStorePath);
					}
					return { data: {} };
				},
			},
		} as unknown as ListmonkClient;

		await syncTemplateRegistry(client, { templateIds: [1] });
		const history = await getTemplateRegistryHistory(1);
		const version = history.versions[0];
		if (!version) {
			throw new Error("Expected a persisted template version");
		}
		// Drift the remote off the captured content: with the remote already
		// matching, promoting the same version short-circuits as
		// already-current and never issues the remote update this test
		// needs to leave uncommitted.
		remoteSubject = "Subject B";
		failLocalCommit = true;

		let transactionError: unknown;
		try {
			await promoteTemplateVersion(client, 1, version.versionId);
		} catch (error) {
			transactionError = error;
		}

		expect(transactionError).toBeInstanceOf(
			TemplateRegistryWriteTransactionError,
		);
		expect((transactionError as Error).message).toContain(
			"was updated in Listmonk",
		);
		expect((transactionError as Error).message).toContain(templateStorePath);
		expect(remoteUpdates).toBe(1);
	});

	test("rejects an unsupported segment store version without overwriting it", async () => {
		const { segmentStorePath } = await useTemporaryStores();
		const unsupportedStore = '{"version":2,"snapshots":[]}\n';
		await writeFile(segmentStorePath, unsupportedStore, "utf8");
		const client = {
			list: {
				list: async () => ({ data: { results: [] } }),
			},
		} as unknown as ListmonkClient;

		await expect(runSegmentDriftSnapshot(client)).rejects.toThrow(
			"Invalid segment drift store: expected schema version 1",
		);
		expect(await readFile(segmentStorePath, "utf8")).toBe(unsupportedStore);
	});

	test("fails a template sync on an unreadable registry before reading Listmonk", async () => {
		const { templateStorePath } = await useTemporaryStores();
		await writeFile(templateStorePath, '{"version":2,"templates":{}}\n');
		let reads = 0;
		const captureFailures: unknown[] = [];
		const client = {
			template: {
				list: async () => {
					reads += 1;
					return { data: { results: [{ id: 1 }] } };
				},
				getById: async () => {
					reads += 1;
					return { data: { id: 1, name: "Unread", type: "campaign" } };
				},
			},
		} as unknown as ListmonkClient;

		for (const templateIds of [[1], undefined]) {
			await expect(
				syncTemplateRegistry(client, {
					templateIds,
					onCaptureError: (failure) => {
						captureFailures.push(failure);
					},
				}),
			).rejects.toThrow("expected schema version 1");
		}
		expect(reads).toBe(0);
		expect(captureFailures).toEqual([]);
	});

	test("rejects a malformed persisted snapshot timestamp", async () => {
		const { segmentStorePath } = await useTemporaryStores();
		await writeFile(
			segmentStorePath,
			`${JSON.stringify({
				version: 1,
				snapshots: [
					{
						capturedAt: "not-a-timestamp",
						listId: 1,
						listName: "Audience",
						subscriberCount: 10,
					},
				],
			})}\n`,
			"utf8",
		);
		const client = {
			list: {
				list: async () => ({ data: { results: [] } }),
			},
		} as unknown as ListmonkClient;

		await expect(runSegmentDriftSnapshot(client)).rejects.toThrow(
			"snapshot 0 failed schema validation",
		);
	});
});

describe("segment drift alert thresholds", () => {
	test("never alerts on an unchanged count, even with zero thresholds", async () => {
		await useTemporaryStores();
		let count = 100;
		const client = {
			list: {
				list: async () => ({
					data: {
						results: [{ id: 7, name: "Stable", subscriber_count: count }],
					},
				}),
			},
		} as unknown as ListmonkClient;
		const options = { threshold: 0, minAbsoluteChange: 0 };

		try {
			// History excludes equal capture times; give each observation its own
			// fixed millisecond instead of depending on filesystem timing.
			setSystemTime(new Date("2026-09-27T03:00:00.000Z"));
			const initial = await runSegmentDriftSnapshot(client, options);
			setSystemTime(new Date("2026-09-27T03:00:00.001Z"));
			const unchanged = await runSegmentDriftSnapshot(client, options);
			expect(unchanged.comparisons[0]).toMatchObject({
				previousCount: 100,
				delta: 0,
				alert: false,
			});

			count = 101;
			setSystemTime(new Date("2026-09-27T03:00:00.002Z"));
			const changed = await runSegmentDriftSnapshot(client, options);
			expect(changed.comparisons[0]).toMatchObject({
				previousCount: 100,
				delta: 1,
				alert: true,
			});
			expect([initial.capturedAt, unchanged.capturedAt, changed.capturedAt]).toEqual([
				"2026-09-27T03:00:00.000Z",
				"2026-09-27T03:00:00.001Z",
				"2026-09-27T03:00:00.002Z",
			]);
		} finally {
			setSystemTime();
		}
	});
});

describe("template registry active version", () => {
	test("rolls a synced edit back to the version captured before it", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(21, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [21] });
		// Edited outside the registry (a manifest apply, say), then synced.
		await editAndSync(remote, client, 21, "<p>v2</p>");
		const v1 = versionIdFor(await getTemplateRegistryHistory(21), "<p>v1</p>");

		const rolled = await rollbackTemplateVersion(client, 21);
		expect(rolled).toMatchObject({
			versionId: v1,
			activeVersionId: v1,
			rolledBack: true,
		});
		expect(remote.body).toBe("<p>v1</p>");
		expect(remote.writes).toEqual(["<p>v1</p>"]);
	});

	test("rolls back to a promoted version after a later synced edit", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(22, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [22] });
		await editAndSync(remote, client, 22, "<p>v2</p>");
		const v2 = versionIdFor(await getTemplateRegistryHistory(22), "<p>v2</p>");
		await promoteTemplateVersion(client, 22, v2);
		await editAndSync(remote, client, 22, "<p>v3</p>");

		// The version immediately preceding the live v3 capture is v2; v1
		// must not be skipped to.
		const rolled = await rollbackTemplateVersion(client, 22);
		expect(rolled.versionId).toBe(v2);
		expect(remote.body).toBe("<p>v2</p>");
		expect((await getTemplateRegistryHistory(22)).activeVersionId).toBe(v2);
	});

	test("fails closed when the live template changed after the last sync", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(23, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [23] });
		await editAndSync(remote, client, 23, "<p>v2</p>");
		const observed = await getTemplateRegistryHistory(23);
		// Edited outside the registry and never synced.
		remote.body = "<p>v3 unrecorded</p>";

		await expect(rollbackTemplateVersion(client, 23)).rejects.toMatchObject({
			name: "TemplateRegistryDriftError",
			activeVersionId: observed.activeVersionId,
			matchingVersionIds: [],
			message: expect.stringMatching(
				/matches no stored registry version.*registry-sync.*to_version_id/,
			),
		});
		// Nothing was guessed: no remote write and no registry change.
		expect(remote.writes).toEqual([]);
		expect(await getTemplateRegistryHistory(23)).toEqual(observed);

		// Syncing first records the edit as the active version, and the
		// rollback then reverts exactly that edit.
		await editAndSync(remote, client, 23, "<p>v3 unrecorded</p>");
		const rolled = await rollbackTemplateVersion(client, 23);
		expect(rolled.versionId).toBe(versionIdFor(observed, "<p>v2</p>"));
		expect(remote.body).toBe("<p>v2</p>");
	});

	test("does not guess when live content equals an older stored version", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(24, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [24] });
		await editAndSync(remote, client, 24, "<p>v2</p>");
		await editAndSync(remote, client, 24, "<p>v3</p>");
		const history = await getTemplateRegistryHistory(24);
		// Restored to v1's content outside the registry: where that state
		// sits in history is unknown, so any rollback target would be a guess.
		remote.body = "<p>v1</p>";

		await expect(rollbackTemplateVersion(client, 24)).rejects.toMatchObject({
			name: "TemplateRegistryDriftError",
			matchingVersionIds: [versionIdFor(history, "<p>v1</p>")],
		});
		expect(remote.writes).toEqual([]);
	});

	test("does not trust a history tail after a newer unchanged observation", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const { remote, client } = createTemplateRemote(51, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [51] });
		await editAndSync(remote, client, 51, "<p>v2</p>");
		await editAndSync(remote, client, 51, "<p>v3</p>");
		const history = await getTemplateRegistryHistory(51);
		const v1 = versionIdFor(history, "<p>v1</p>");
		const v3 = versionIdFor(history, "<p>v3</p>");

		await promoteTemplateVersion(client, 51, v1);
		remote.writes.length = 0;
		await syncTemplateRegistry(client, { templateIds: [51] });

		// The observation pointer is persisted with schema-v1 registry state,
		// so a later operation's fresh file-store read uses v1, not the older
		// history tail v3, to classify live content.
		const persisted = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<
				string,
				{ latestObservedVersionId?: string; versions: { versionId: string }[] }
			>;
		};
		expect(persisted.templates["51"]?.latestObservedVersionId).toBe(v1);
		expect(persisted.templates["51"]?.versions.at(-1)?.versionId).toBe(v3);

		remote.body = "<p>v3</p>";
		await expect(rollbackTemplateVersion(client, 51)).rejects.toMatchObject({
			name: "TemplateRegistryDriftError",
			matchingVersionIds: [v3],
		});
		expect(remote.writes).toEqual([]);
	});

	test("serializes an already-current promotion before a later sync read", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let body = "<p>v1</p>";
		let heldCapture:
			| { observed: () => void; release: Promise<void> }
			| undefined;
		let monitorSyncRead = false;
		let syncReadStarted = (): void => {};
		const syncRead = new Promise<void>((resolve) => {
			syncReadStarted = resolve;
		});
		let observationSequenceAtRead: number | undefined;
		const remoteWrites: string[] = [];
		const client = {
			template: {
				getById: async () => {
					const data = { id: 53, name: "Current", type: "campaign", body };
					const hold = heldCapture;
					heldCapture = undefined;
					if (hold) {
						const sequenceStore = JSON.parse(
							await readFile(
								`${templateStorePath}.capture-sequence.json`,
								"utf8",
							),
						) as { captureSequence: number };
						observationSequenceAtRead = sequenceStore.captureSequence;
						hold.observed();
						await hold.release;
					} else if (monitorSyncRead) {
						syncReadStarted();
					}
					return { data };
				},
				update: async ({ body: update }: { body: { body: string } }) => {
					body = update.body;
					remoteWrites.push(body);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [53] });
		body = "<p>v2</p>";
		await syncTemplateRegistry(client, { templateIds: [53] });
		const history = await getTemplateRegistryHistory(53);
		const v1 = versionIdFor(history, "<p>v1</p>");
		await promoteTemplateVersion(client, 53, v1);
		remoteWrites.length = 0;
		const v1Hash = history.versions.find((version) => version.versionId === v1)!
			.hash;

		let captureObserved = (): void => {};
		let releaseCapture = (): void => {};
		const observed = new Promise<void>((resolve) => {
			captureObserved = resolve;
		});
		heldCapture = {
			observed: () => captureObserved(),
			release: new Promise<void>((resolve) => {
				releaseCapture = resolve;
			}),
		};
		body = "<p>v1</p>";
		let promotionCompleted = false;
		const pendingPromotion = promoteTemplateVersion(client, 53, v1, {
			expectedRemoteHash: v1Hash,
		}).then((result) => {
			promotionCompleted = true;
			return result;
		});
		await observed;
		monitorSyncRead = true;
		body = "<p>v2</p>";
		const delayedSync = syncTemplateRegistry(client, { templateIds: [53] });
		const syncReadStartedEarly = await Promise.race([
			syncRead.then(() => true),
			Bun.sleep(10).then(() => false),
		]);
		expect(syncReadStartedEarly).toBe(false);
		expect(promotionCompleted).toBe(false);
		expect(remoteWrites).toEqual([]);
		releaseCapture();
		const [promotionResult, syncResult] = await Promise.all([
			pendingPromotion,
			delayedSync,
		]);
		expect(syncResult.createdVersions).toBe(1);
		expect(promotionResult.promoted).toBe(false);
		expect(observationSequenceAtRead).toBe(3);

		const finalHistory = await getTemplateRegistryHistory(53);
		const latestVersion = finalHistory.versions.at(-1);
		expect(latestVersion?.snapshot.body).toBe("<p>v2</p>");
		expect(finalHistory).toMatchObject({
			activeVersionId: latestVersion?.versionId,
		});
		expect(finalHistory.versions).toHaveLength(3);
		const persisted = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			captureSequence: number;
			templates: Record<
				string,
				{
					latestCaptureOrder?: number;
					latestObservedVersionId?: string;
				}
			>;
		};
		expect(persisted.templates["53"]?.latestObservedVersionId).toBe(
			latestVersion?.versionId,
		);
		expect(persisted.templates["53"]?.latestCaptureOrder).toBe(4);
		expect(persisted.captureSequence).toBe(4);
		expect(body).toBe("<p>v2</p>");
		expect(remoteWrites).toEqual([]);
	});

	test("serializes a managed promotion with an in-flight sync GET", async () => {
		await useTemporaryStores();
		let body = "<p>v1</p>";
		let heldCapture:
			| { observed: () => void; release: Promise<void> }
			| undefined;
		const remoteWrites: string[] = [];
		const client = {
			template: {
				getById: async () => {
					const data = { id: 54, name: "Current", type: "campaign", body };
					const hold = heldCapture;
					heldCapture = undefined;
					if (hold) {
						hold.observed();
						await hold.release;
					}
					return { data };
				},
				update: async ({ body: update }: { body: { body: string } }) => {
					body = update.body;
					remoteWrites.push(body);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [54] });
		body = "<p>v2</p>";
		await syncTemplateRegistry(client, { templateIds: [54] });
		const history = await getTemplateRegistryHistory(54);
		const v1 = versionIdFor(history, "<p>v1</p>");

		let captureObserved = (): void => {};
		let releaseCapture = (): void => {};
		const observed = new Promise<void>((resolve) => {
			captureObserved = resolve;
		});
		heldCapture = {
			observed: () => captureObserved(),
			release: new Promise<void>((resolve) => {
				releaseCapture = resolve;
			}),
		};
		body = "<p>v3</p>";
		const delayedSync = syncTemplateRegistry(client, { templateIds: [54] });
		await observed;

		let promotionCompleted = false;
		const pendingPromotion = promoteTemplateVersion(client, 54, v1).then(
			(result) => {
				promotionCompleted = true;
				return result;
			},
		);
		await Bun.sleep(5);
		expect(promotionCompleted).toBe(false);
		expect(remoteWrites).toEqual([]);

		releaseCapture();
		const [syncResult, promotion] = await Promise.all([
			delayedSync,
			pendingPromotion,
		]);
		expect(syncResult.createdVersions).toBe(1);
		expect(promotion).toMatchObject({
			versionId: v1,
			activeVersionId: v1,
			promoted: true,
		});
		expect((await getTemplateRegistryHistory(54)).activeVersionId).toBe(v1);
		expect(body).toBe("<p>v1</p>");
		expect(remoteWrites).toEqual(["<p>v1</p>"]);
	});

	test("serializes a managed rollback with an in-flight sync GET", async () => {
		await useTemporaryStores();
		let body = "<p>v1</p>";
		let heldCapture:
			| { observed: () => void; release: Promise<void> }
			| undefined;
		const remoteWrites: string[] = [];
		const client = {
			template: {
				getById: async () => {
					const data = { id: 55, name: "Current", type: "campaign", body };
					const hold = heldCapture;
					heldCapture = undefined;
					if (hold) {
						hold.observed();
						await hold.release;
					}
					return { data };
				},
				update: async ({ body: update }: { body: { body: string } }) => {
					body = update.body;
					remoteWrites.push(body);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [55] });
		body = "<p>v2</p>";
		await syncTemplateRegistry(client, { templateIds: [55] });
		const history = await getTemplateRegistryHistory(55);
		const v1 = versionIdFor(history, "<p>v1</p>");

		let captureObserved = (): void => {};
		let releaseCapture = (): void => {};
		const observed = new Promise<void>((resolve) => {
			captureObserved = resolve;
		});
		heldCapture = {
			observed: () => captureObserved(),
			release: new Promise<void>((resolve) => {
				releaseCapture = resolve;
			}),
		};
		const delayedSync = syncTemplateRegistry(client, { templateIds: [55] });
		await observed;

		let rollbackCompleted = false;
		const pendingRollback = rollbackTemplateVersion(client, 55, {
			toVersionId: v1,
		}).then((result) => {
			rollbackCompleted = true;
			return result;
		});
		await Bun.sleep(10);
		expect(rollbackCompleted).toBe(false);
		expect(remoteWrites).toEqual([]);

		releaseCapture();
		const [syncResult, rollback] = await Promise.all([
			delayedSync,
			pendingRollback,
		]);
		expect(syncResult.createdVersions).toBe(0);
		expect(rollback).toMatchObject({
			versionId: v1,
			activeVersionId: v1,
			rolledBack: true,
		});
		expect((await getTemplateRegistryHistory(55)).activeVersionId).toBe(v1);
		expect(body).toBe("<p>v1</p>");
		expect(remoteWrites).toEqual(["<p>v1</p>"]);
	});

	test("lets a pinned rollback overwrite unrecorded live content explicitly", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(25, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [25] });
		await editAndSync(remote, client, 25, "<p>v2</p>");
		await editAndSync(remote, client, 25, "<p>v3</p>");
		const history = await getTemplateRegistryHistory(25);
		const v1 = versionIdFor(history, "<p>v1</p>");
		const v2 = versionIdFor(history, "<p>v2</p>");
		remote.body = "<p>unrecorded</p>";

		// The pin stays relative to the active v3 version, so a pin further
		// back conflicts instead of rolling past v2.
		await expect(
			rollbackTemplateVersion(client, 25, { toVersionId: v1 }),
		).rejects.toThrow(/no longer the previous version/);
		expect(remote.writes).toEqual([]);

		const rolled = await rollbackTemplateVersion(client, 25, {
			toVersionId: v2,
		});
		expect(rolled).toMatchObject({
			versionId: v2,
			activeVersionId: v2,
			rolledBack: true,
		});
		expect(remote.body).toBe("<p>v2</p>");
	});

	test("keeps a promoted version active across syncs of its content", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(26, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [26] });
		await editAndSync(remote, client, 26, "<p>v2</p>");
		await editAndSync(remote, client, 26, "<p>v3</p>");
		const history = await getTemplateRegistryHistory(26);
		const [v1, v2, v3] = history.versions.map((version) => version.versionId);
		// Each sync activated the live capture, so promoting it is an
		// already-current no-op.
		expect(history.activeVersionId).toBe(v3);
		expect(await promoteTemplateVersion(client, 26, v3!)).toMatchObject({
			promoted: false,
			headRevision: 0,
		});
		expect(remote.writes).toEqual([]);

		// Syncing a promoted older version's content records nothing: a
		// duplicate capture at the end of history would make the next
		// rollback undo the promotion instead of stepping back from it.
		await promoteTemplateVersion(client, 26, v2!);
		await Bun.sleep(2);
		const synced = await syncTemplateRegistry(client, { templateIds: [26] });
		expect(synced).toMatchObject({ createdVersions: 0, unchangedTemplates: 1 });
		expect(synced.templates[0]?.versionId).toBe(v2);
		const afterSync = await getTemplateRegistryHistory(26);
		expect(afterSync.versions).toHaveLength(3);
		expect(afterSync.activeVersionId).toBe(v2);

		const rolled = await rollbackTemplateVersion(client, 26);
		expect(rolled.versionId).toBe(v1!);
		expect(remote.body).toBe("<p>v1</p>");
	});

	test("rolls a new capture back to the older version that was promoted", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(32, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [32] });
		await editAndSync(remote, client, 32, "<p>v2</p>");
		await editAndSync(remote, client, 32, "<p>v3</p>");
		const beforePromotion = await getTemplateRegistryHistory(32);
		const v1 = versionIdFor(beforePromotion, "<p>v1</p>");

		await promoteTemplateVersion(client, 32, v1);
		const unchanged = await syncTemplateRegistry(client, { templateIds: [32] });
		expect(unchanged).toMatchObject({ createdVersions: 0, unchangedTemplates: 1 });

		await editAndSync(remote, client, 32, "<p>v4</p>");
		const afterCapture = await getTemplateRegistryHistory(32);
		const v4 = afterCapture.versions.find(
			(version) => version.snapshot.body === "<p>v4</p>",
		);
		expect(v4?.previousVersionId).toBe(v1);

		const rolled = await rollbackTemplateVersion(client, 32);
		expect(rolled.versionId).toBe(v1);
		expect(remote.body).toBe("<p>v1</p>");
	});

	test("rolls overlapping captures back to their observation predecessor", async () => {
		await useTemporaryStores();
		let body = "<p>v1</p>";
		let holdOtherTemplateRead = false;
		let otherTemplateReadStarted = (): void => {};
		let releaseOtherTemplateRead = (): void => {};
		const otherTemplateReadRequested = new Promise<void>((resolve) => {
			otherTemplateReadStarted = resolve;
		});
		const otherTemplateReadGate = new Promise<void>((resolve) => {
			releaseOtherTemplateRead = resolve;
		});
		const remoteWrites: string[] = [];
		const client = {
			template: {
				getById: async ({ path: { id } }: { path: { id: number } }) => {
					if (id === 99 && holdOtherTemplateRead) {
						holdOtherTemplateRead = false;
						otherTemplateReadStarted();
						await otherTemplateReadGate;
					}
					return {
						data: {
							id,
							name: `Template ${id}`,
							type: "campaign",
							subject: "Subject",
							body: id === 32 ? body : "<p>other</p>",
						},
					};
				},
				update: async ({
					body: update,
				}: {
					body: { body: string };
				}) => {
					body = update.body;
					remoteWrites.push(body);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [32] });

		// Sync B captures v2, then stalls on another template before merging.
		body = "<p>v2</p>";
		holdOtherTemplateRead = true;
		const delayedSync = syncTemplateRegistry(client, { templateIds: [32, 99] });
		await otherTemplateReadRequested;

		// Sync C observes and commits v3 while B is still waiting to merge.
		body = "<p>v3</p>";
		await syncTemplateRegistry(client, { templateIds: [32] });
		releaseOtherTemplateRead();
		await delayedSync;

		const history = await getTemplateRegistryHistory(32);
		const v2 = versionIdFor(history, "<p>v2</p>");
		const v3 = versionIdFor(history, "<p>v3</p>");
		expect(
			history.versions.find((version) => version.versionId === v3)
				?.previousVersionId,
		).toBe(v2);

		// The CLI/MCP history contract must preserve the pin callers need.
		const projectedHistory = await invokeTemplateRegistryHistoryOperation(
			{ client },
			{ template_id: 32 },
		);
		expect(
			projectedHistory.versions.find((version) => version.versionId === v3)
				?.previousVersionId,
		).toBe(v2);

		const rolled = await rollbackTemplateVersion(client, 32);
		expect(rolled.versionId).toBe(v2);
		expect(body).toBe("<p>v2</p>");
		expect(remoteWrites).toEqual(["<p>v2</p>"]);
	});

	test("does not rebuild predecessors across an unchanged observation watermark", async () => {
		const { templateStorePath } = await useTemporaryStores();
		let body = "<p>v1</p>";
		let holdOtherTemplateRead = false;
		let otherTemplateReadStarted = (): void => {};
		let releaseOtherTemplateRead = (): void => {};
		const otherTemplateReadRequested = new Promise<void>((resolve) => {
			otherTemplateReadStarted = resolve;
		});
		const otherTemplateReadGate = new Promise<void>((resolve) => {
			releaseOtherTemplateRead = resolve;
		});
		const remoteWrites: string[] = [];
		const client = {
			template: {
				getById: async ({ path: { id } }: { path: { id: number } }) => {
					if (id === 99 && holdOtherTemplateRead) {
						holdOtherTemplateRead = false;
						otherTemplateReadStarted();
						await otherTemplateReadGate;
					}
					return {
						data: {
							id,
							name: `Template ${id}`,
							type: "campaign",
							subject: "Subject",
							body: id === 52 ? body : "<p>other</p>",
						},
					};
				},
				update: async ({ body: update }: { body: { body: string } }) => {
					body = update.body;
					remoteWrites.push(body);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [52] });
		const v1 = versionIdFor(await getTemplateRegistryHistory(52), "<p>v1</p>");

		// The delayed read captures B before its multi-template sync stalls, but
		// its merge remains pending while a newer sync observes unchanged A.
		body = "<p>v2</p>";
		holdOtherTemplateRead = true;
		const delayedSync = syncTemplateRegistry(client, { templateIds: [52, 99] });
		await otherTemplateReadRequested;

		body = "<p>v1</p>";
		expect(
			await syncTemplateRegistry(client, { templateIds: [52] }),
		).toMatchObject({ createdVersions: 0, unchangedTemplates: 1 });
		const observationState = JSON.parse(
			await readFile(templateStorePath, "utf8"),
		) as {
			templates: Record<string, { latestCaptureOrder?: number }>;
		};
		const observationWatermark =
			observationState.templates["52"]!.latestCaptureOrder!;

		// C reads after the unchanged A observation and samples A as its
		// predecessor. When B later merges, its older order must not replace A.
		body = "<p>v3</p>";
		await syncTemplateRegistry(client, { templateIds: [52] });
		const reloadedHistory = await getTemplateRegistryHistory(52);
		const reloadedV3 = reloadedHistory.versions.find(
			(version) => version.snapshot.body === "<p>v3</p>",
		);
		expect(reloadedV3?.previousVersionId).toBe(v1);
		releaseOtherTemplateRead();
		await delayedSync;

		const history = await getTemplateRegistryHistory(52);
		const v3 = versionIdFor(history, "<p>v3</p>");
		const persisted = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<
				string,
				{
					versions: Array<{
						versionId: string;
						previousVersionId?: string;
						previousCaptureOrder?: number;
					}>;
				}
			>;
		};
		const persistedV3 = persisted.templates["52"]?.versions.find(
			(version) => version.versionId === v3,
		);
		expect(persistedV3?.previousVersionId).toBe(v1);
		expect(persistedV3?.previousCaptureOrder).toBe(observationWatermark);

		const rolled = await rollbackTemplateVersion(client, 52);
		expect(rolled.versionId).toBe(v1);
		expect(body).toBe("<p>v1</p>");
		expect(remoteWrites).toEqual(["<p>v1</p>"]);
	});

	test("rejects malformed stored capture predecessor metadata", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const { remote, client } = createTemplateRemote(34, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [34] });
		await editAndSync(remote, client, 34, "<p>v2</p>");
		const store = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<
				string,
				{ versions: Array<Record<string, unknown>> }
			>;
		};
		store.templates["34"]!.versions[1]!.previousVersionId = 34;
		await writeFile(templateStorePath, `${JSON.stringify(store)}\n`, "utf8");

		await expect(getTemplateRegistryHistory(34)).rejects.toThrow(
			"template 34 failed schema validation",
		);

		store.templates["34"]!.versions[1]!.previousVersionId =
			store.templates["34"]!.versions[0]!.versionId;
		store.templates["34"]!.versions[1]!.captureHeadRevision = -1;
		await writeFile(templateStorePath, `${JSON.stringify(store)}\n`, "utf8");

		await expect(getTemplateRegistryHistory(34)).rejects.toThrow(
			"template 34 failed schema validation",
		);

		store.templates["34"]!.versions[1]!.captureHeadRevision = 0;
		store.templates["34"]!.versions[1]!.previousCaptureOrder = -1;
		await writeFile(templateStorePath, `${JSON.stringify(store)}\n`, "utf8");

		await expect(getTemplateRegistryHistory(34)).rejects.toThrow(
			"template 34 failed schema validation",
		);

		store.templates["34"]!.versions[1]!.previousCaptureOrder = 1;
		(store.templates["34"] as Record<string, unknown>).latestObservedVersionId =
			34;
		await writeFile(templateStorePath, `${JSON.stringify(store)}\n`, "utf8");

		await expect(getTemplateRegistryHistory(34)).rejects.toThrow(
			"template 34 failed schema validation",
		);
	});

	test("serializes a pending capture before an overlapping promotion", async () => {
		await useTemporaryStores();
		let name = "Race";
		let body = "<p>v1</p>";
		let heldCapture:
			| { observed: () => void; release: Promise<void> }
			| undefined;
		const client = {
			template: {
				getById: async () => {
					const data = { id: 27, name, type: "campaign", body };
					const hold = heldCapture;
					heldCapture = undefined;
					if (hold) {
						hold.observed();
						await hold.release;
					}
					return { data };
				},
				update: async ({
					body: update,
				}: {
					body: { name: string; body: string };
				}) => {
					name = update.name;
					body = update.body;
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [27] });
		name = "Race renamed";
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [27] });
		const v1 = versionIdFor(await getTemplateRegistryHistory(27), "<p>v1</p>");

		let captureObserved = (): void => {};
		let releaseCapture = (): void => {};
		const observed = new Promise<void>((resolve) => {
			captureObserved = resolve;
		});
		heldCapture = {
			observed: () => captureObserved(),
			release: new Promise<void>((resolve) => {
				releaseCapture = resolve;
			}),
		};
		// Newer than every stored version, so only the race makes it stale.
		await Bun.sleep(2);
		const racingSync = syncTemplateRegistry(client, { templateIds: [27] });
		// The sync reads the live v2 content first. A promotion that starts
		// while that capture is in flight must wait for its template lock.
		await observed;
		let promotionCompleted = false;
		const promotion = promoteTemplateVersion(client, 27, v1).then((result) => {
			promotionCompleted = true;
			return result;
		});
		await Bun.sleep(10);
		expect(promotionCompleted).toBe(false);
		releaseCapture();
		const [syncResult] = await Promise.all([racingSync, promotion]);
		// The capture is persisted before the promotion writes v1, so it cannot
		// reactivate v2 afterward or restore the name v2 had.
		expect(syncResult).toMatchObject({ createdVersions: 0 });
		expect(await getTemplateRegistryHistory(27)).toMatchObject({
			activeVersionId: v1,
			templateName: "Race",
		});
		expect(body).toBe("<p>v1</p>");
	});

	test("follows the live template name through promotions and syncs", async () => {
		await useTemporaryStores();
		const remote = { name: "Welcome", body: "<p>v1</p>" };
		const client = {
			template: {
				getById: async () => ({
					data: {
						id: 43,
						name: remote.name,
						type: "campaign",
						body: remote.body,
					},
				}),
				update: async ({ body }: { body: { name: string; body: string } }) => {
					remote.name = body.name;
					remote.body = body.body;
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [43] });
		remote.name = "Welcome (renamed)";
		await editAndSync(remote, client, 43, "<p>v2</p>");
		const history = await getTemplateRegistryHistory(43);
		expect(history.templateName).toBe("Welcome (renamed)");
		const v1 = versionIdFor(history, "<p>v1</p>");
		const v2 = versionIdFor(history, "<p>v2</p>");

		// Promoting v1 restores its name in Listmonk, and the registry reports
		// that name rather than the latest capture's.
		expect(await promoteTemplateVersion(client, 43, v1)).toMatchObject({
			templateName: "Welcome",
		});
		expect(remote.name).toBe("Welcome");
		await Bun.sleep(2);
		expect(
			await syncTemplateRegistry(client, { templateIds: [43] }),
		).toMatchObject({ createdVersions: 0 });
		expect((await getTemplateRegistryHistory(43)).templateName).toBe("Welcome");

		expect(await promoteTemplateVersion(client, 43, v2)).toMatchObject({
			templateName: "Welcome (renamed)",
		});
		expect(await rollbackTemplateVersion(client, 43)).toMatchObject({
			versionId: v1,
			templateName: "Welcome",
		});
	});

	test("refreshes a stale stored name when a sync reads the active content", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const remote = { name: "Welcome", body: "<p>v1</p>" };
		const client = {
			template: {
				getById: async () => ({
					data: {
						id: 44,
						name: remote.name,
						type: "campaign",
						body: remote.body,
					},
				}),
				update: async ({ body }: { body: { name: string; body: string } }) => {
					remote.name = body.name;
					remote.body = body.body;
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [44] });
		remote.name = "Welcome (renamed)";
		await editAndSync(remote, client, 44, "<p>v2</p>");
		await promoteTemplateVersion(
			client,
			44,
			versionIdFor(await getTemplateRegistryHistory(44), "<p>v1</p>"),
		);
		// Earlier releases never refreshed the name on promotion, so their
		// stores can still carry the latest capture's name.
		const store = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<string, { templateName: string }>;
		};
		store.templates["44"]!.templateName = "Welcome (renamed)";
		await writeFile(templateStorePath, `${JSON.stringify(store)}\n`, "utf8");

		await Bun.sleep(2);
		expect(
			await syncTemplateRegistry(client, { templateIds: [44] }),
		).toMatchObject({ createdVersions: 0 });
		expect((await getTemplateRegistryHistory(44)).templateName).toBe("Welcome");
	});

	test("orders overlapping syncs by when each template was read", async () => {
		await useTemporaryStores();
		const bodies = new Map([
			[40, "<p>other</p>"],
			[41, "<p>v1</p>"],
		]);
		let holdOther: Promise<void> | undefined;
		let otherRequested = (): void => {};
		const client = {
			template: {
				getById: async ({ path: { id } }: { path: { id: number } }) => {
					const hold = id === 40 ? holdOther : undefined;
					if (hold) {
						holdOther = undefined;
						otherRequested();
						await hold;
					}
					return {
						data: { id, name: `Overlap ${id}`, type: "campaign", body: bodies.get(id) },
					};
				},
				update: async ({
					path: { id },
					body,
				}: {
					path: { id: number };
					body: { body: string };
				}) => {
					bodies.set(id, body.body);
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [41] });

		// A sync starts first but reads template 41 only after template 40...
		let releaseOther = (): void => {};
		holdOther = new Promise<void>((resolve) => {
			releaseOther = resolve;
		});
		const requested = new Promise<void>((resolve) => {
			otherRequested = resolve;
		});
		await Bun.sleep(2);
		const slowSync = syncTemplateRegistry(client, { templateIds: [40, 41] });
		await requested;
		// ...while a later-started sync records v2, and the template changes
		// again before the first sync reads it.
		bodies.set(41, "<p>v2</p>");
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [41] });
		bodies.set(41, "<p>v3</p>");
		await Bun.sleep(2);
		releaseOther();
		await slowSync;

		// v3 was read last, so it is the newest capture and the live version.
		const history = await getTemplateRegistryHistory(41);
		expect(history.versions.map((version) => version.snapshot.body)).toEqual([
			"<p>v1</p>",
			"<p>v2</p>",
			"<p>v3</p>",
		]);
		expect(history.activeVersionId).toBe(versionIdFor(history, "<p>v3</p>"));
		const rolled = await rollbackTemplateVersion(client, 41);
		expect(rolled.versionId).toBe(versionIdFor(history, "<p>v2</p>"));
		expect(bodies.get(41)).toBe("<p>v2</p>");
	});

	test("keeps a newer unchanged observation ahead of a delayed capture", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const bodies = new Map([
			[40, "<p>other</p>"],
			[41, "<p>v1</p>"],
		]);
		let holdOther = false;
		let releaseOther = (): void => {};
		let otherRequested = (): void => {};
		const otherGate = new Promise<void>((resolve) => {
			releaseOther = resolve;
		});
		const otherRequest = new Promise<void>((resolve) => {
			otherRequested = resolve;
		});
		const client = {
			template: {
				getById: async ({ path: { id } }: { path: { id: number } }) => {
					if (id === 40 && holdOther) {
						holdOther = false;
						otherRequested();
						await otherGate;
					}
					return {
						data: {
							id,
							name: `Overlap ${id}`,
							type: "campaign",
							body: bodies.get(id),
						},
					};
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [41] });

		// Older schema-v1 registries lack both the observation watermark and
		// the latest-observed pointer; they must still load and use legacy order.
		const store = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<
				string,
				{
					latestCaptureOrder?: number;
					latestObservedVersionId?: string;
				}
			>;
		};
		delete store.templates["41"]!.latestCaptureOrder;
		delete store.templates["41"]!.latestObservedVersionId;
		await writeFile(templateStorePath, `${JSON.stringify(store)}\n`, "utf8");

		// The lower-order sync captures v2, then waits on another template
		// before it can merge any of its observations.
		bodies.set(41, "<p>v2</p>");
		holdOther = true;
		const delayedSync = syncTemplateRegistry(client, { templateIds: [41, 40] });
		await otherRequest;

		// A later read sees the original active content, so no new history
		// version is created; its order must still supersede the delayed read.
		bodies.set(41, "<p>v1</p>");
		const latestSync = await syncTemplateRegistry(client, { templateIds: [41] });
		expect(latestSync.unchangedTemplates).toBe(1);
		releaseOther();
		await delayedSync;

		const history = await getTemplateRegistryHistory(41);
		expect(history.versions.map((version) => version.snapshot.body)).toEqual([
			"<p>v1</p>",
			"<p>v2</p>",
		]);
		expect(history.activeVersionId).toBe(
			versionIdFor(history, "<p>v1</p>"),
		);
		const finalStore = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			templates: Record<string, { latestCaptureOrder?: number }>;
		};
		expect(finalStore.templates["41"]!.latestCaptureOrder).toBe(4);
	});

	test("serializes concurrent remote reads for the same template", async () => {
		await useTemporaryStores();
		let readCount = 0;
		let firstReadStarted = (): void => {};
		let releaseFirstRead = (): void => {};
		const firstReadRequested = new Promise<void>((resolve) => {
			firstReadStarted = resolve;
		});
		const firstReadGate = new Promise<void>((resolve) => {
			releaseFirstRead = resolve;
		});
		const client = {
			template: {
				getById: async ({ path: { id } }: { path: { id: number } }) => {
					readCount += 1;
					const readNumber = readCount;
					if (readNumber === 1) {
						firstReadStarted();
						await firstReadGate;
					}
					return {
						data: {
							id,
							name: "Serialized",
							type: "campaign",
							subject: "",
							body: `<p>v${readNumber}</p>`,
						},
					};
				},
			},
		} as unknown as ListmonkClient;

		const firstSync = syncTemplateRegistry(client, { templateIds: [47] });
		await firstReadRequested;
		const secondSync = syncTemplateRegistry(client, { templateIds: [47] });
		await Bun.sleep(10);
		expect(readCount).toBe(1);

		releaseFirstRead();
		await Promise.all([firstSync, secondSync]);

		const history = await getTemplateRegistryHistory(47);
		expect(readCount).toBe(2);
		expect(
			history.versions.map((version) => version.snapshot.body),
		).toEqual(["<p>v1</p>", "<p>v2</p>"]);
		expect(history.versions.map((version) => version.captureOrder)).toEqual([
			1,
			2,
		]);
		expect(history.activeVersionId).toBe(
			versionIdFor(history, "<p>v2</p>"),
		);
	});

	test("orders syncs within one millisecond by their reserved capture order", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(56, "<p>v1</p>");
		// Every read below happens within the same wall-clock millisecond, so
		// only the reserved capture order tells the observations apart.
		setSystemTime(new Date("2026-09-27T03:00:00.000Z"));
		try {
			await syncTemplateRegistry(client, { templateIds: [56] });
			remote.body = "<p>v2</p>";
			await syncTemplateRegistry(client, { templateIds: [56] });
			remote.body = "<p>v3</p>";
			await syncTemplateRegistry(client, { templateIds: [56] });
		} finally {
			setSystemTime();
		}

		const history = await getTemplateRegistryHistory(56);
		expect(
			new Set(history.versions.map((version) => version.capturedAt)).size,
		).toBe(1);
		expect(
			history.versions.map((version) => [
				version.captureOrder,
				version.snapshot.body,
			]),
		).toEqual([
			[1, "<p>v1</p>"],
			[2, "<p>v2</p>"],
			[3, "<p>v3</p>"],
		]);
		// A tied timestamp does not make a later read look stale.
		expect(history.activeVersionId).toBe(versionIdFor(history, "<p>v3</p>"));
		const rolled = await rollbackTemplateVersion(client, 56);
		expect(rolled.versionId).toBe(versionIdFor(history, "<p>v2</p>"));
		expect(remote.body).toBe("<p>v2</p>");
	});

	test("seeds a missing capture counter from the registry high-water mark", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const { remote, client } = createTemplateRemote(48, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [48] });

		// A copied legacy registry can exist without the new sidecar. Its
		// persisted high-water mark must keep version orders from restarting.
		await rm(`${templateStorePath}.capture-sequence.json`, { force: true });
		await editAndSync(remote, client, 48, "<p>v2</p>");

		const history = await getTemplateRegistryHistory(48);
		expect(history.versions.map((version) => version.captureOrder)).toEqual([
			1,
			2,
		]);
		const sequenceStore = JSON.parse(
			await readFile(`${templateStorePath}.capture-sequence.json`, "utf8"),
		) as { captureSequence: number };
		expect(sequenceStore.captureSequence).toBe(2);
	});

	test("migrates legacy template versions before new monotonic captures", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const { remote, client } = createTemplateRemote(49, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [49] });

		// Simulate a registry written before per-template capture order existed.
		const registry = JSON.parse(
			await readFile(templateStorePath, "utf8"),
		) as {
			captureSequence?: number;
			templates: Record<string, { versions: Array<Record<string, unknown>> }>;
		};
		delete registry.captureSequence;
		delete registry.templates["49"]!.versions[0]!.captureOrder;
		registry.templates["49"]!.versions[0]!.capturedAt =
			"2099-01-01T00:00:00.000Z";
		await writeFile(templateStorePath, `${JSON.stringify(registry)}\n`, "utf8");

		await editAndSync(remote, client, 49, "<p>v2</p>");

		const history = await getTemplateRegistryHistory(49);
		expect(history.versions.map((version) => version.captureOrder)).toEqual([
			1,
			2,
		]);
		expect(history.versions.map((version) => version.snapshot.body)).toEqual([
			"<p>v1</p>",
			"<p>v2</p>",
		]);
		const rollback = await rollbackTemplateVersion(client, 49);
		expect(rollback.versionId).toBe(versionIdFor(history, "<p>v1</p>"));
		expect(remote.body).toBe("<p>v1</p>");
	});

	test("reconciles an older capture sidecar with the registry high-water mark", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const { remote, client } = createTemplateRemote(50, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [50] });

		const registry = JSON.parse(
			await readFile(templateStorePath, "utf8"),
		) as { captureSequence: number };
		registry.captureSequence = 10;
		await writeFile(templateStorePath, `${JSON.stringify(registry)}\n`, "utf8");
		await editAndSync(remote, client, 50, "<p>v2</p>");

		const history = await getTemplateRegistryHistory(50);
		expect(history.versions.map((version) => version.captureOrder)).toEqual([
			1,
			11,
		]);
		const sequenceStore = JSON.parse(
			await readFile(`${templateStorePath}.capture-sequence.json`, "utf8"),
		) as { captureSequence: number };
		expect(sequenceStore.captureSequence).toBe(11);
	});

	test("samples each template head immediately before its remote read", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const remote = new Map<number, { name: string; body: string }>([
			[45, { name: "Other", body: "<p>other</p>" }],
			[46, { name: "Original", body: "<p>v1</p>" }],
		]);
		let holdFirstRead = false;
		let registrySequenceAtRead: number | undefined;
		let firstReadStarted = (): void => {};
		let releaseFirstRead = (): void => {};
		const firstReadRequested = new Promise<void>((resolve) => {
			firstReadStarted = resolve;
		});
		const firstReadGate = new Promise<void>((resolve) => {
			releaseFirstRead = resolve;
		});
		const client = {
			template: {
				getById: async ({ path: { id } }: { path: { id: number } }) => {
					if (id === 45 && holdFirstRead) {
						holdFirstRead = false;
						const registry = JSON.parse(
							await readFile(templateStorePath, "utf8"),
						) as { captureSequence: number };
						registrySequenceAtRead = registry.captureSequence;
						firstReadStarted();
						await firstReadGate;
					}
					const template = remote.get(id);
					if (!template) throw new Error(`Unknown template ${id}`);
					return {
						data: {
							id,
							name: template.name,
							type: "campaign",
							subject: "",
							body: template.body,
						},
					};
				},
				update: async ({
					path: { id },
					body,
				}: {
					path: { id: number };
					body: { name: string; body: string };
				}) => {
					const template = remote.get(id);
					if (!template) throw new Error(`Unknown template ${id}`);
					template.name = body.name;
					template.body = body.body;
					return { data: true };
				},
			},
		} as unknown as ListmonkClient;

		await syncTemplateRegistry(client, { templateIds: [46] });
		remote.get(46)!.name = "Latest";
		remote.get(46)!.body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [46] });
		const previousVersion = versionIdFor(
			await getTemplateRegistryHistory(46),
			"<p>v1</p>",
		);

		holdFirstRead = true;
		const sync = syncTemplateRegistry(client, { templateIds: [45, 46] });
		await firstReadRequested;
		const registry = JSON.parse(
			await readFile(templateStorePath, "utf8"),
		) as { captureSequence: number };
		registry.captureSequence = 10;
		await writeFile(templateStorePath, `${JSON.stringify(registry)}\n`, "utf8");
		await promoteTemplateVersion(client, 46, previousVersion);
		remote.get(46)!.name = "After promotion edit";
		remote.get(46)!.body = "<p>v3</p>";
		releaseFirstRead();
		const result = await sync;

		expect(result.templates.find((template) => template.templateId === 46)).toMatchObject({
			changed: true,
			templateName: "After promotion edit",
		});
		const history = await getTemplateRegistryHistory(46);
		expect(history.versions.map((version) => version.captureOrder)).toEqual([
			1,
			2,
			11,
		]);
		const store = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			captureSequence: number;
		};
		expect(registrySequenceAtRead).toBe(2);
		expect(store.captureSequence).toBe(11);
		const sequenceStore = JSON.parse(
			await readFile(`${templateStorePath}.capture-sequence.json`, "utf8"),
		) as { captureSequence: number };
		expect(sequenceStore.captureSequence).toBe(11);
		const activeVersion = history.versions.find(
			(version) => version.versionId === history.activeVersionId,
		);
		expect(activeVersion?.snapshot.body).toBe("<p>v3</p>");
		expect(history.templateName).toBe("After promotion edit");
	});

	test("repairs a legacy registry whose sync left a stale active version", async () => {
		const { templateStorePath } = await useTemporaryStores();
		const { remote, client } = createTemplateRemote(28, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [28] });
		await editAndSync(remote, client, 28, "<p>v2</p>");
		// Recreate a schema version 1 file an older sync wrote: the active
		// version stayed on the first capture while v2 went live.
		const store = JSON.parse(await readFile(templateStorePath, "utf8")) as {
			version: number;
			templates: Record<
				string,
				{ activeVersionId?: string; versions: { versionId: string }[] }
			>;
		};
		expect(store.version).toBe(1);
		const [v1, v2] = store.templates["28"]!.versions.map(
			(version) => version.versionId,
		);
		store.templates["28"]!.activeVersionId = v1;
		const legacyStore = `${JSON.stringify(store)}\n`;

		// A sync points the active version at the live capture without
		// recording a duplicate.
		await writeFile(templateStorePath, legacyStore, "utf8");
		await Bun.sleep(2);
		const synced = await syncTemplateRegistry(client, { templateIds: [28] });
		expect(synced.createdVersions).toBe(0);
		expect((await getTemplateRegistryHistory(28)).activeVersionId).toBe(v2);

		// Without that sync, the rollback still resolves the live v2 content.
		await writeFile(templateStorePath, legacyStore, "utf8");
		const rolled = await rollbackTemplateVersion(client, 28);
		expect(rolled.versionId).toBe(v1!);
		expect(remote.body).toBe("<p>v1</p>");
	});

	test("recognizes a written version after Listmonk normalizes it", async () => {
		await useTemporaryStores();
		const { remote, client } = createListmonkTemplateRemote(30, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [30] });
		// A manifest apply edits the template; Listmonk stores the name as the
		// subject the v1 capture left empty.
		remote.subject = "Registry";
		remote.body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [30] });
		const history = await getTemplateRegistryHistory(30);
		const v1 = versionIdFor(history, "<p>v1</p>");
		const v1Hash = history.versions.find(
			(version) => version.versionId === v1,
		)!.hash;

		const rolled = await rollbackTemplateVersion(client, 30);
		expect(rolled.versionId).toBe(v1);
		// The live v1 content no longer hashes to its snapshot, but Listmonk
		// stores every update's name as the subject: nothing reads as drift.
		expect(remote.subject).toBe("Registry");
		// A hash copied from history still pins this Listmonk-normalized write.
		expect(
			await rollbackTemplateVersion(client, 30, {
				toVersionId: v1,
				expectedRemoteHash: v1Hash,
			}),
		).toMatchObject({ rolledBack: false });
		expect(
			await promoteTemplateVersion(client, 30, v1, {
				expectedRemoteHash: v1Hash,
			}),
		).toMatchObject({ promoted: false });
		await expect(rollbackTemplateVersion(client, 30)).rejects.toThrow(
			"Template 30 has no previous version to roll back to",
		);
		expect(
			await syncTemplateRegistry(client, { templateIds: [30] }),
		).toMatchObject({ createdVersions: 0 });
		expect(
			await rollbackTemplateVersion(client, 30, { toVersionId: v1 }),
		).toMatchObject({ rolledBack: false });
		expect(await promoteTemplateVersion(client, 30, v1)).toMatchObject({
			promoted: false,
		});
		expect(remote.writes).toEqual(["<p>v1</p>"]);
	});

	test("matches a remote-hash pin from history against Listmonk's stored rewrite", async () => {
		await useTemporaryStores();
		const { remote, client } = createListmonkTemplateRemote(34, "<p>v1</p>");
		// Captured by an older Listmonk that kept campaign-template subjects.
		remote.subject = "Legacy one";
		await syncTemplateRegistry(client, { templateIds: [34] });
		remote.subject = "Legacy two";
		await editAndSync(remote, client, 34, "<p>v2</p>");
		remote.subject = "Legacy three";
		await editAndSync(remote, client, 34, "<p>v3</p>");
		const history = await getTemplateRegistryHistory(34);
		expect(history.versions).toHaveLength(3);
		const [v1, v2] = history.versions;
		if (!v1 || !v2) {
			throw new Error("Expected three stored versions");
		}

		// Rolling back writes v2, and Listmonk stores the name as its subject,
		// so the live hash is no longer v2's stored hash...
		expect((await rollbackTemplateVersion(client, 34)).versionId).toBe(
			v2.versionId,
		);
		expect(remote.subject).toBe(remote.name);

		// ...yet a pin taken from history for the version believed live still
		// matches the untouched template, on rollback and on promotion.
		expect(
			await rollbackTemplateVersion(client, 34, {
				expectedRemoteHash: v2.hash,
			}),
		).toMatchObject({ versionId: v1.versionId, rolledBack: true });
		expect(
			await promoteTemplateVersion(client, 34, v2.versionId, {
				expectedRemoteHash: v1.hash,
			}),
		).toMatchObject({ promoted: true });

		// A real change still conflicts with the same kind of pin.
		remote.body = "<p>edited</p>";
		await expect(
			promoteTemplateVersion(client, 34, v1.versionId, {
				expectedRemoteHash: v2.hash,
			}),
		).rejects.toThrow(/remote hash mismatch/);
		await expect(
			rollbackTemplateVersion(client, 34, { expectedRemoteHash: v2.hash }),
		).rejects.toThrow(/remote hash mismatch/);
		// Both pins conflicted before writing, so the edit is still live.
		expect(remote.body).toBe("<p>edited</p>");
		expect(remote.writes).toEqual(["<p>v2</p>", "<p>v1</p>", "<p>v2</p>"]);
	});

	test("refuses to write a version whose missing body_source Listmonk would keep", async () => {
		await useTemporaryStores();
		const { remote, client } = createListmonkTemplateRemote(32, "<p>v1</p>");
		await syncTemplateRegistry(client, { templateIds: [32] });
		// Saved from the visual builder, which adds a body_source.
		remote.bodySource = '{"blocks":[]}';
		remote.subject = remote.name;
		await editAndSync(remote, client, 32, "<p>v2</p>");
		const history = await getTemplateRegistryHistory(32);
		const v1 = versionIdFor(history, "<p>v1</p>");

		// Listmonk would keep v2's builder source beside v1's body — a state
		// neither version had — so every registry write path refuses it.
		for (const attempt of [
			() => rollbackTemplateVersion(client, 32),
			() => rollbackTemplateVersion(client, 32, { toVersionId: v1 }),
			() => promoteTemplateVersion(client, 32, v1),
			() => promoteTemplateVersion(client, 32, v1, { force: true }),
		]) {
			await expect(attempt()).rejects.toThrow(
				/has no body_source, but the live template has one/,
			);
		}
		expect(remote.writes).toEqual([]);
		expect(await getTemplateRegistryHistory(32)).toEqual(history);
	});

	test("does not treat other write differences as the written version", async () => {
		await useTemporaryStores();
		let body = "<p>v1</p>\n";
		const stored = () => ({
			id: 33,
			name: "Receipt",
			type: "tx",
			subject: "Your receipt",
			body,
		});
		const client = {
			template: {
				getById: async () => ({ data: stored() }),
				// A write difference the registry does not know Listmonk makes.
				update: async ({ body: update }: { body: { body: string } }) => {
					body = update.body.trimEnd();
					return { data: stored() };
				},
			},
		} as unknown as ListmonkClient;
		await syncTemplateRegistry(client, { templateIds: [33] });
		body = "<p>v2</p>";
		await Bun.sleep(2);
		await syncTemplateRegistry(client, { templateIds: [33] });
		const v1 = versionIdFor(
			await getTemplateRegistryHistory(33),
			"<p>v1</p>\n",
		);
		expect(await rollbackTemplateVersion(client, 33)).toMatchObject({
			versionId: v1,
		});
		expect(body).toBe("<p>v1</p>");

		// Only the verified subject normalization counts as the written
		// version, so this stored content is not v1: a pinned retry re-applies
		// it instead of reporting a no-op, and a sync records what is live.
		expect(
			await rollbackTemplateVersion(client, 33, { toVersionId: v1 }),
		).toMatchObject({ rolledBack: true });
		await Bun.sleep(2);
		expect(
			await syncTemplateRegistry(client, { templateIds: [33] }),
		).toMatchObject({ createdVersions: 1 });
	});

	test("shares the live-version semantics with the CLI and MCP operations", async () => {
		await useTemporaryStores();
		const { remote, client } = createTemplateRemote(29, "<p>v1</p>");
		await invokeTemplateRegistrySyncOperation({ client }, { template_id: 29 });
		remote.body = "<p>v2</p>";
		await Bun.sleep(2);
		await invokeTemplateRegistrySyncOperation({ client }, { template_id: 29 });

		const rolled = await invokeTemplateRegistryRollbackOperation(
			{ client },
			{ template_id: 29 },
		);
		expect(rolled.rolledBack).toBe(true);
		expect(remote.body).toBe("<p>v1</p>");

		remote.body = "<p>unrecorded</p>";
		await expect(
			invokeTemplateRegistryRollbackOperation({ client }, { template_id: 29 }),
		).rejects.toThrow(/changed outside the registry.*registry-sync/);
		expect(remote.writes).toEqual(["<p>v1</p>"]);
	});
});
