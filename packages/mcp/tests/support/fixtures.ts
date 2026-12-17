import { afterAll } from "bun:test";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import { expectData } from "./api-result.js";

/**
 * Listmonk resources that E2E tests create as `lmops-e2e-*` fixtures, in the
 * order they are deleted. A campaign references lists and a template, so
 * campaigns go first. `FixtureKind` comes from this list, so a new kind cannot
 * be left out of the deletes.
 */
export const FIXTURE_DELETE_ORDER = [
	"campaign",
	"subscriber",
	"list",
	"template",
	"media",
] as const;

export type FixtureKind = (typeof FIXTURE_DELETE_ORDER)[number];

/** Delete one fixture, failing with Listmonk's error if the delete fails. */
export async function deleteFixture(
	client: ListmonkClient,
	kind: FixtureKind,
	id: number,
): Promise<void> {
	switch (kind) {
		case "campaign":
			expectData(await client.campaign.delete({ path: { id } }), "Delete");
			return;
		case "subscriber":
			expectData(await client.subscriber.delete({ path: { id } }), "Delete");
			return;
		case "list":
			expectData(await client.list.delete({ path: { list_id: id } }), "Delete");
			return;
		case "template":
			expectData(await client.template.delete({ path: { id } }), "Delete");
			return;
		case "media":
			expectData(await client.media.deleteById({ path: { id } }), "Delete");
			return;
	}
}

/** Message of a caught error, for a cleanup warning. */
export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export type FixtureTracker = {
	/** Delete the fixture after the tests of the tracking scope; returns `id`. */
	track(kind: FixtureKind, id: unknown): number;
	/** Stop tracking a fixture that a test deleted itself. */
	release(kind: FixtureKind, id: number): void;
};

/**
 * Request timeout of the client that deletes tracked fixtures. The client does
 * not retry a DELETE, so one delete ends within this time.
 */
const FIXTURE_DELETE_TIMEOUT_MS = 5_000;

/**
 * Timeout of the cleanup hook. `setDefaultTimeout` in setup.ts applies only in
 * the first test file that imports it; every later file would give this hook
 * Bun's 5 s default.
 */
const CLEANUP_HOOK_TIMEOUT_MS = 60_000;

/**
 * Time after the cleanup hook starts by which its last delete must start. A
 * delete takes at most `FIXTURE_DELETE_TIMEOUT_MS`, and the same again is spare
 * time: Bun starts the hook's timer before the hook runs, and an aborted
 * request needs a moment to settle.
 */
const CLEANUP_LAST_START_MS =
	CLEANUP_HOOK_TIMEOUT_MS - 2 * FIXTURE_DELETE_TIMEOUT_MS;

/**
 * Track the Listmonk fixtures that a test file creates and delete them in an
 * `afterAll` hook of the scope that calls this (a describe block or the file),
 * so they do not outlive the file even when a test fails between creating and
 * deleting one. `createClient` makes the client for the deletes, with the
 * request timeout it is given.
 *
 * Release a fixture that a test deletes itself: Listmonk 6.2 rejects a second
 * delete of a campaign, template, or media file. Cleanup is best-effort but
 * visible: a delete that fails, times out, or no longer fits in the hook's
 * time is reported with `console.warn` and never fails the run.
 */
export function trackFixtures(
	createClient: (options: { timeout: number }) => ListmonkClient,
): FixtureTracker {
	const client = createClient({ timeout: FIXTURE_DELETE_TIMEOUT_MS });
	const tracked = new Map<FixtureKind, Set<number>>(
		FIXTURE_DELETE_ORDER.map((kind) => [kind, new Set<number>()]),
	);

	afterAll(async () => {
		// Start no delete that could outlast the hook, so a slow Listmonk leaves
		// warnings rather than a hook timeout. `performance.now()` does not jump
		// when the wall clock is set.
		const lastStart = performance.now() + CLEANUP_LAST_START_MS;
		for (const kind of FIXTURE_DELETE_ORDER) {
			const ids = tracked.get(kind) ?? new Set<number>();
			for (const id of ids) {
				try {
					if (performance.now() > lastStart) {
						throw new Error("the cleanup hook ran out of time");
					}
					await deleteFixture(client, kind, id);
				} catch (error) {
					console.warn(
						`⚠️ E2E ${kind} ${id} was not cleaned up: ${errorMessage(error)}`,
					);
				}
			}
			ids.clear();
		}
	}, CLEANUP_HOOK_TIMEOUT_MS);

	return {
		track(kind, id) {
			if (typeof id !== "number" || !Number.isInteger(id) || id <= 0) {
				throw new Error(
					`Cannot track a ${kind} fixture without a numeric id: ${String(id)}`,
				);
			}
			tracked.get(kind)?.add(id);
			return id;
		},
		release(kind, id) {
			tracked.get(kind)?.delete(id);
		},
	};
}
