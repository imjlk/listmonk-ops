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
 * Track the Listmonk fixtures that a test file creates and delete them in an
 * `afterAll` hook of the scope that calls this (a describe block or the file),
 * so they do not outlive the file even when a test fails between creating and
 * deleting one.
 *
 * Release a fixture that a test deletes itself: Listmonk 6.2 rejects a second
 * delete of a campaign, template, or media file. Cleanup is best-effort but
 * visible: a failed delete is reported with `console.warn` and never fails
 * the run.
 */
export function trackFixtures(client: ListmonkClient): FixtureTracker {
	const tracked = new Map<FixtureKind, Set<number>>(
		FIXTURE_DELETE_ORDER.map((kind) => [kind, new Set<number>()]),
	);

	afterAll(async () => {
		for (const kind of FIXTURE_DELETE_ORDER) {
			const ids = tracked.get(kind) ?? new Set<number>();
			for (const id of ids) {
				try {
					await deleteFixture(client, kind, id);
				} catch (error) {
					console.warn(
						`⚠️ E2E ${kind} ${id} was not cleaned up: ${errorMessage(error)}`,
					);
				}
			}
			ids.clear();
		}
	});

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
