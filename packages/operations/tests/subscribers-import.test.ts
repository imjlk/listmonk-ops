import type { ListmonkClient } from "@listmonk-ops/openapi";

type SubscriberClient = Pick<ListmonkClient, "subscriber">;

function subscriberContext(
	exportFn: SubscriberClient["subscriber"]["export"],
): { client: SubscriberClient } {
	return { client: { subscriber: { export: exportFn } } as SubscriberClient };
}
import { describe, expect, mock, test } from "bun:test";
import {
	invokeExportSubscriberOperation,
	invokeSendOptinOperation,
	invokeGetSubscriberImportLogsOperation,
	invokeGetSubscriberImportStatusOperation,
	invokeStartSubscriberImportOperation,
	invokeStopSubscriberImportOperation,
	startSubscriberImportOperation,
	subscriberOperations,
} from "../src/subscribers";
import {
	SUBSCRIBER_IMPORT_SUBSCRIPTION_STATUSES,
	toListmonkImportSubscriptionStatus,
} from "../src/subscriber-import-bound";
import { OperationExecutionError } from "../src/operation";
import { okResponse } from "./helpers/listmonk-responses";

type ImportClient = Pick<ListmonkClient, "import">;
type ImportStatus = Extract<
	Awaited<ReturnType<ImportClient["import"]["get"]>>,
	{ data: unknown }
>["data"];

function importContext(
	methods: Partial<ImportClient["import"]>,
): { client: ImportClient } {
	return { client: { import: methods } as ImportClient };
}

/**
 * The client flattens Listmonk's `data` envelope, but the generated
 * `ImportStatus` type still models the status nested inside it.
 */
function observedImportStatus(status: {
	name: string;
	total: number;
	imported: number;
	status: string;
}): ImportStatus {
	return status as ImportStatus;
}

describe("subscriber import operations", () => {
	test("registers the import lifecycle with per-operation safety", () => {
		const ids = subscriberOperations.map((operation) => operation.id);
		expect(ids).toContain("subscribers.import.start");
		expect(ids).toContain("subscribers.import.status");
		expect(ids).toContain("subscribers.import.stop");
		const start = subscriberOperations.find(
			(operation) => operation.id === "subscribers.import.start",
		);
		expect(start?.safety).toMatchObject({
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: false,
		});
		const status = subscriberOperations.find(
			(operation) => operation.id === "subscribers.import.status",
		);
		expect(status?.safety.readOnlyHint).toBe(true);
	});

	test("starts an import through the multipart wrapper", async () => {
		const start = mock<ImportClient["import"]["start"]>(async () =>
			okResponse(
				observedImportStatus({
					name: "import.csv",
					total: 0,
					imported: 0,
					status: "importing",
				}),
			),
		);

		await expect(
			invokeStartSubscriberImportOperation(
				importContext({ start }),
				{
					mode: "subscribe",
					delim: ",",
					lists: [1, 2],
					overwrite: false,
					subscription_status: "confirmed",
					csv: "email,name\na@example.com,A\n",
				},
			),
		).resolves.toEqual({
			name: "import.csv",
			total: 0,
			imported: 0,
			status: "importing",
		});

		const params = start.mock.calls[0]?.[0];
		expect(params?.mode).toBe("subscribe");
		expect(params?.lists).toEqual([1, 2]);
		expect(params?.subscription_status).toBe("confirmed");
		expect(params?.file).toBeInstanceOf(File);
	});

	test("sends the subscription statuses Listmonk 6.2 validates", async () => {
		// Listmonk accepts only unconfirmed|confirmed|unsubscribed; the
		// deprecated `pending` alias is sent as `unconfirmed` instead of 400.
		expect(toListmonkImportSubscriptionStatus("pending")).toBe("unconfirmed");
		expect(
			startSubscriberImportOperation.inputJsonSchema.properties
				?.subscription_status,
		).toMatchObject({ enum: [...SUBSCRIBER_IMPORT_SUBSCRIPTION_STATUSES] });

		const start = mock<ImportClient["import"]["start"]>(async () =>
			okResponse(
				observedImportStatus({
					name: "import.csv",
					total: 0,
					imported: 0,
					status: "importing",
				}),
			),
		);
		const context = importContext({ start });
		const sent: unknown[] = [];
		for (const subscription_status of [
			"pending",
			"unconfirmed",
			"confirmed",
			"unsubscribed",
		]) {
			await invokeStartSubscriberImportOperation(context, {
				mode: "subscribe",
				delim: ",",
				lists: [1],
				overwrite: false,
				subscription_status,
				csv: "email,name\na@example.com,A\n",
			});
			sent.push(start.mock.calls.at(-1)?.[0].subscription_status);
		}
		expect(sent).toEqual([
			"unconfirmed",
			"unconfirmed",
			"confirmed",
			"unsubscribed",
		]);

		await expect(
			invokeStartSubscriberImportOperation(context, {
				mode: "subscribe",
				delim: ",",
				lists: [1],
				overwrite: false,
				subscription_status: "active",
				csv: "email\na@example.com\n",
			}),
		).rejects.toThrow();
		expect(start).toHaveBeenCalledTimes(4);
	});

	test("reads and stops the import session", async () => {
		const get = mock<ImportClient["import"]["get"]>(async () =>
			okResponse(
				observedImportStatus({
					name: "import.csv",
					total: 3,
					imported: 3,
					status: "finished",
				}),
			),
		);
		const stop = mock<ImportClient["import"]["stop"]>(async () =>
			okResponse(
				observedImportStatus({
					name: "",
					total: 0,
					imported: 0,
					status: "none",
				}),
			),
		);
		const context = importContext({ get, stop });

		await expect(
			invokeGetSubscriberImportStatusOperation(context, {}),
		).resolves.toMatchObject({ status: "finished", imported: 3 });
		await expect(invokeStopSubscriberImportOperation(context, {})).resolves.toMatchObject(
			{ status: "none" },
		);
	});

	test("rejects malformed import inputs before requests", async () => {
		const start = mock(async () => ({ data: {} }));
		await expect(
			invokeStartSubscriberImportOperation(
				importContext({
					start: start as unknown as ImportClient["import"]["start"],
				}),
				{
					mode: "subscribe",
					delim: ",,",
					lists: [1],
					overwrite: false,
					csv: "email\n",
				},
			),
		).rejects.toThrow();
		expect(start).not.toHaveBeenCalled();
	});

	test("surfaces transport failures through the operation error contract", async () => {
		const get = mock(async () => ({
			error: "invalid API credentials",
			response: { status: 403 },
		}));
		const error = await invokeGetSubscriberImportStatusOperation(
			importContext({
				get: get as unknown as ImportClient["import"]["get"],
			}),
			{},
		).catch((failure: unknown) => failure);
		expect(error).toBeInstanceOf(OperationExecutionError);
		expect(error).toHaveProperty("operationId", "subscribers.import.status");
	});
});

describe("subscriber import logs", () => {
	test("reads raw log lines through the shared operation", async () => {
		const logs = mock(async () => ({
			data: "2026/09/05 importer.go:193: processing 'import.csv'\n",
		}));

		await expect(
			invokeGetSubscriberImportLogsOperation(
				importContext({
					logs: logs as unknown as ImportClient["import"]["logs"],
				}),
				{},
			),
		).resolves.toEqual({
			logs: "2026/09/05 importer.go:193: processing 'import.csv'\n",
		});
		expect(logs).toHaveBeenCalledTimes(1);
	});

	test("rejects a response without data through the error contract", async () => {
		const logs = mock(async () => ({ data: undefined }));
		await expect(
			invokeGetSubscriberImportLogsOperation(
				importContext({
					logs: logs as unknown as ImportClient["import"]["logs"],
				}),
				{},
			),
		).rejects.toThrow("Failed to read subscriber import logs");
	});
});

describe("subscriber export", () => {
	test("reads the data-portability bundle through the shared operation", async () => {
		const exportFn = mock(async () => ({
			data: {
				profile: [{ id: 663, email: "reader@example.com" }],
				subscriptions: [{ name: "Private list" }],
				campaign_views: [],
				link_clicks: [],
			},
		}));

		await expect(
			invokeExportSubscriberOperation(
				subscriberContext(
					exportFn as unknown as SubscriberClient["subscriber"]["export"],
				),
				{ id: "663" },
			),
		).resolves.toEqual({
			profile: [{ id: 663, email: "reader@example.com" }],
			subscriptions: [{ name: "Private list" }],
			campaign_views: [],
			link_clicks: [],
		});
		expect(exportFn).toHaveBeenCalledWith({ path: { id: 663 } });
	});

	test("surfaces transport failures through the operation error contract", async () => {
		const exportFn = mock(async () => ({
			error: "not found",
			response: { status: 500 },
		}));
		const error = await invokeExportSubscriberOperation(
			subscriberContext(
				exportFn as unknown as SubscriberClient["subscriber"]["export"],
			),
			{ id: 1 },
		).catch((failure: unknown) => failure);
		expect(error).toBeInstanceOf(OperationExecutionError);
		expect(error).toHaveProperty("operationId", "subscribers.export");
	});
});

describe("subscriber opt-in resend", () => {
	test("sends the opt-in email through the shared operation", async () => {
		const sendOptin = mock(async () => ({ data: true }));

		await expect(
			invokeSendOptinOperation(
				{ client: { subscriber: { sendOptin } } as unknown as SubscriberClient },
				{ id: "663" },
			),
		).resolves.toEqual({ id: 663, sent: true });
		expect(sendOptin).toHaveBeenCalledWith({ path: { id: 663 } });
	});

	test("rejects a negative acknowledgement", async () => {
		const sendOptin = mock(async () => ({ data: false }));
		await expect(
			invokeSendOptinOperation(
				{ client: { subscriber: { sendOptin } } as unknown as SubscriberClient },
				{ id: 663 },
			),
		).rejects.toThrow("negative acknowledgement");
	});
});
