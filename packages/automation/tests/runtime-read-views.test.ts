import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	createFileOutboundWebhookRepository,
	enqueueOutboundWebhookEvent,
	type OutboundWebhookRepository,
} from "../src/outbound-webhooks";
import {
	invokeSequenceCreateOperation,
	invokeSequenceEnrollmentGetOperation,
	invokeSequenceEnrollmentListOperation,
	invokeSequenceGetOperation,
	invokeSequenceListOperation,
	invokeSequenceStatusOperation,
} from "../src/sequence-operations";
import {
	createFileSequenceRepository,
	createSequenceDefinition,
	createSequenceEnrollment,
	type SequenceRepository,
} from "../src/sequences";
import {
	invokeWebhookCreateOperation,
	invokeWebhookDeliveryListOperation,
	invokeWebhookDlqListOperation,
	invokeWebhookListOperation,
	invokeWebhookRuntimeStatusOperation,
} from "../src/webhook-operations";

const createdAt = new Date("2026-01-01T00:00:00.000Z");
const directories: string[] = [];

async function temporaryDirectory(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "listmonk-ops-read-views-"));
	directories.push(directory);
	return directory;
}

afterEach(async () => {
	await Promise.all(
		directories.splice(0).map((directory) =>
			rm(directory, { recursive: true, force: true }),
		),
	);
});

/**
 * Wrap the named methods of `target` so each call is recorded under `label`.
 * The other methods are kept as they are.
 */
function recorded<T extends object>(
	target: T,
	label: string,
	names: readonly (keyof T & string)[],
	calls: string[],
): T {
	// Spread through `object`: a generic `T` has no string index signature.
	const source: object = target;
	const wrapped: Record<string, unknown> = { ...source };
	for (const name of names) {
		const method = target[name] as (...args: unknown[]) => unknown;
		wrapped[name] = (...args: unknown[]) => {
			calls.push(`${label}.${name}`);
			return method.apply(target, args);
		};
	}
	return wrapped as T;
}

describe("read-only operations read through the repository's read view", () => {
	test("sequence list, get, enrollment and status operations use forReads, and a create does not", async () => {
		const base = createFileSequenceRepository(
			join(await temporaryDirectory(), "sequences.json"),
		);
		const definition = await base.createDefinition(
			createSequenceDefinition(
				{ name: "Read view fixture", steps: [{ id: "stop", type: "stop" }] },
				createdAt,
			),
		);
		const enrollment = await base.createEnrollment(
			createSequenceEnrollment(
				definition,
				{ sequenceId: definition.id, subscriberId: 7 },
				createdAt,
			),
		);
		const methods = [
			"listDefinitions",
			"getDefinition",
			"listEnrollments",
			"getEnrollment",
			"getRuntimeHealth",
			"createDefinition",
		] as const;
		const calls: string[] = [];
		const view = recorded<SequenceRepository>(base, "view", methods, calls);
		const repository: SequenceRepository = {
			...recorded<SequenceRepository>(base, "main", methods, calls),
			forReads: () => view,
		};
		const context = { repository };

		const reads: Array<[string, () => Promise<unknown>]> = [
			["list", () => invokeSequenceListOperation(context, {})],
			["get", () => invokeSequenceGetOperation(context, { id: definition.id })],
			["enrollments list", () => invokeSequenceEnrollmentListOperation(context, {})],
			[
				"enrollments get",
				() => invokeSequenceEnrollmentGetOperation(context, { id: enrollment.id }),
			],
			["status", () => invokeSequenceStatusOperation(context, {})],
		];
		for (const [name, read] of reads) {
			calls.length = 0;
			await read();
			expect(calls.length, name).toBeGreaterThan(0);
			expect(calls.filter((call) => !call.startsWith("view.")), name).toEqual([]);
		}

		calls.length = 0;
		await invokeSequenceCreateOperation(context, {
			name: "Written through the main repository",
			steps: [{ id: "stop", type: "stop" }],
		});
		expect(calls).toContain("main.createDefinition");
		expect(calls.filter((call) => call.startsWith("view."))).toEqual([]);
	});

	test("webhook list, delivery, DLQ and runtime status operations use forReads, and a create does not", async () => {
		const base = createFileOutboundWebhookRepository({
			path: join(await temporaryDirectory(), "webhooks.json"),
		});
		const methods = [
			"listEndpoints",
			"getEndpoint",
			"listDeliveries",
			"getRuntimeHealth",
			"createEndpoint",
		] as const;
		const calls: string[] = [];
		const view = recorded<OutboundWebhookRepository>(base, "view", methods, calls);
		const repository: OutboundWebhookRepository = {
			...recorded<OutboundWebhookRepository>(base, "main", methods, calls),
			forReads: () => view,
		};
		const context = { store: { repository } };

		await invokeWebhookCreateOperation(context, {
			name: "read-view-fixture",
			url: "https://8.8.8.8/hooks",
			secret_ref: "LISTMONK_OPS_WEBHOOK_SECRET_READ_VIEW",
			event_filters: ["operation.*"],
		});
		expect(calls).toContain("main.createEndpoint");
		expect(calls.filter((call) => call.startsWith("view."))).toEqual([]);
		await enqueueOutboundWebhookEvent(
			{
				id: "33333333-3333-4333-8333-333333333333",
				type: "operation.succeeded",
				source: "operation",
				correlationId: "read-view",
				data: {},
			},
			{ repository: base, now: createdAt },
		);

		const reads: Array<[string, () => Promise<unknown>]> = [
			["list", () => invokeWebhookListOperation(context, {})],
			["deliveries list", () => invokeWebhookDeliveryListOperation(context, {})],
			["dlq list", () => invokeWebhookDlqListOperation(context, {})],
			["runtime status", () => invokeWebhookRuntimeStatusOperation(context, {})],
		];
		for (const [name, read] of reads) {
			calls.length = 0;
			await read();
			expect(calls.length, name).toBeGreaterThan(0);
			expect(calls.filter((call) => !call.startsWith("view.")), name).toEqual([]);
		}
	});

	test("a repository without a read view is used for reads as it is", async () => {
		const repository = createFileSequenceRepository(
			join(await temporaryDirectory(), "sequences.json"),
		);
		expect(repository.forReads).toBeUndefined();
		expect(
			await invokeSequenceStatusOperation({ repository }, {}),
		).toMatchObject({ store: "file", definitions: { total: 0 } });
	});
});
