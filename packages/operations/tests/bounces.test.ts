import type { ListmonkClient } from "@listmonk-ops/openapi";
import { describe, expect, mock, test } from "bun:test";
import {
	bouncesOperations,
	bouncesOperationCatalog,
	getBounce,
	getBouncesOperationByMcpName,
	invokeBouncesOperationByMcpName,
	invokeDeleteBounceOperation,
	invokeDeleteSubscriberBouncesOperation,
	invokeGetBounceOperation,
	invokeGetSubscriberBouncesOperation,
	invokeListBouncesOperation,
	invokePruneBouncesOperation,
} from "../src/bounces";
import { OperationExecutionError } from "../src/operation";
import {
	isResourceMissingError,
	ResourceResponseError,
} from "../src/resource-helpers";
import {
	listResponse,
	okResponse,
	unnormalizedListResponse,
} from "./helpers/listmonk-responses";

type BounceClient = Pick<ListmonkClient, "bounce" | "subscriber">;
type GeneratedBounce = Awaited<
	ReturnType<BounceClient["bounce"]["list"]>
>["data"]["results"][number];

function bounceContext(methods: Partial<BounceClient["bounce"]>): {
	client: BounceClient;
} {
	return { client: { bounce: methods } as BounceClient };
}

function subscriberBounceContext(
	methods: Partial<BounceClient["subscriber"]>,
): { client: BounceClient } {
	return {
		client: {
			bounce: {},
			subscriber: methods,
		} as unknown as BounceClient,
	};
}

const bounceRecord = {
	id: 1,
	type: "hard",
	source: "api",
	meta: { reason: "550 mailbox unavailable" },
	created_at: "2026-08-31T23:28:53.63484Z",
	email: "reader@example.com",
	subscriber_uuid: "9971bfc7-7a32-444b-9e00-099924ea31f0",
	subscriber_id: 663,
	subscriber_status: "enabled",
	campaign: { id: 1, name: "Test campaign" },
};

/**
 * Listmonk 6.2 serves bounce records flat, while the generated `Bounce` type
 * models the upstream `{ results: [...] }` collection wrapper instead.
 */
function asGeneratedBounce(record: typeof bounceRecord): GeneratedBounce {
	return record as GeneratedBounce;
}

describe("shared bounce operations", () => {
	test("exposes a registry with per-operation safety metadata", () => {
		expect(bouncesOperations).toHaveLength(6);
		for (const operation of bouncesOperations) {
			expect(operation.inputJsonSchema.type).toBe("object");
			expect(operation.outputJsonSchema.type).toBe("object");
		}
		expect(bouncesOperations[0]?.safety).toEqual({
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
		});
		expect(bouncesOperations[2]?.safety).toEqual({
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: true,
		});
		expect(bouncesOperations[3]?.safety).toEqual({
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: true,
		});
		expect(bouncesOperations[4]?.safety).toEqual({
			readOnlyHint: true,
			destructiveHint: false,
			idempotentHint: true,
			openWorldHint: true,
		});
		expect(bouncesOperations[5]?.safety).toEqual({
			readOnlyHint: false,
			destructiveHint: true,
			idempotentHint: true,
			openWorldHint: true,
		});
		expect(bouncesOperationCatalog.id).toBe("bounces");
		expect(
			getBouncesOperationByMcpName("listmonk_get_bounce"),
		).toBe(bouncesOperations[1]);
		expect(getBouncesOperationByMcpName("listmonk_delete_bounce")).toBe(
			bouncesOperations[2],
		);
		expect(getBouncesOperationByMcpName("listmonk_unknown_bounce")).toBe(
			undefined,
		);
	});

	test("reads a subscriber's bounce history as the observed flat array", async () => {
		const getBounces = mock(async () => ({ data: [bounceRecord] }));

		await expect(
			invokeGetSubscriberBouncesOperation(
				subscriberBounceContext({
					getBounces:
						getBounces as unknown as BounceClient["subscriber"]["getBounces"],
				}),
				{ subscriber_id: 663 },
			),
		).resolves.toEqual({
			subscriber_id: 663,
			results: [bounceRecord],
			total: 1,
		});
		expect(getBounces).toHaveBeenCalledWith({ path: { id: 663 } });
	});

	test("reports an unknown subscriber as an empty bounce history", async () => {
		const getBounces = mock(async () => ({ data: [] }));

		await expect(
			invokeGetSubscriberBouncesOperation(
				subscriberBounceContext({
					getBounces:
						getBounces as unknown as BounceClient["subscriber"]["getBounces"],
				}),
				{ subscriber_id: 999999 },
			),
		).resolves.toEqual({
			subscriber_id: 999999,
			results: [],
			total: 0,
		});
	});

	test("fails a non-array subscriber bounce payload loudly", async () => {
		const getBounces = mock(async () => ({
			data: { results: [bounceRecord] },
		}));

		await expect(
			invokeGetSubscriberBouncesOperation(
				subscriberBounceContext({
					getBounces:
						getBounces as unknown as BounceClient["subscriber"]["getBounces"],
				}),
				{ subscriber_id: 663 },
			),
		).rejects.toThrow("unexpected payload shape");
	});

	test("deletes a subscriber's bounce history through the boolean acknowledgement", async () => {
		const deleteBounces = mock(async () => ({ data: true }));

		await expect(
			invokeDeleteSubscriberBouncesOperation(
				subscriberBounceContext({
					deleteBounces:
						deleteBounces as unknown as BounceClient["subscriber"]["deleteBounces"],
				}),
				{ subscriber_id: 663 },
			),
		).resolves.toEqual({ id: 663, deleted: true });
		expect(deleteBounces).toHaveBeenCalledWith({ path: { id: 663 } });
	});

	test("rejects a non-positive subscriber id before any request", async () => {
		const getBounces = mock(async () => ({ data: [] }));
		await expect(
			invokeGetSubscriberBouncesOperation(
				subscriberBounceContext({
					getBounces:
						getBounces as unknown as BounceClient["subscriber"]["getBounces"],
				}),
				{ subscriber_id: 0 },
			),
		).rejects.toThrow();
		expect(getBounces).not.toHaveBeenCalled();
	});

	test("lists bounces through the normalized page contract", async () => {
		const list = mock<BounceClient["bounce"]["list"]>(async () =>
			listResponse([asGeneratedBounce(bounceRecord)], {
				total: 1,
				per_page: 50,
				page: 2,
			}),
		);

		await expect(
			invokeListBouncesOperation(
				bounceContext({ list }),
				{
					page: "2",
					per_page: "50",
					campaign_id: "1",
					source: "api",
					order_by: "created_at",
					order: "desc",
				},
			),
		).resolves.toEqual({
			results: [bounceRecord],
			total: 1,
			per_page: 50,
			page: 2,
		});
		expect(list).toHaveBeenCalledWith({
			page: 2,
			per_page: 50,
			campaign_id: 1,
			source: "api",
			order_by: "created_at",
			order: "desc",
		});
	});

	test("omits absent filters instead of sending undefined values", async () => {
		const list = mock<BounceClient["bounce"]["list"]>(async () =>
			listResponse([], { per_page: 20 }),
		);

		await invokeListBouncesOperation(bounceContext({ list }), {});

		expect(list).toHaveBeenCalledWith({ page: 1, per_page: 20 });
	});

	test("rejects an unsupported ordering field before the API call", async () => {
		const list = mock<BounceClient["bounce"]["list"]>(async () =>
			listResponse([]),
		);
		await expect(
			invokeListBouncesOperation(bounceContext({ list }), {
				order_by: "total",
			}),
		).rejects.toThrow();
		expect(list).not.toHaveBeenCalled();
	});

	test("gets a bounce from the observed flat response shape", async () => {
		const getById = mock<BounceClient["bounce"]["getById"]>(async () =>
			okResponse(asGeneratedBounce(bounceRecord)),
		);

		await expect(
			invokeGetBounceOperation(bounceContext({ getById }), { id: "1" }),
		).resolves.toEqual(bounceRecord);
		expect(getById).toHaveBeenCalledWith({ path: { id: 1 } });
	});

	test("tolerates the documented collection-shaped single-bounce response", async () => {
		const getById = mock<BounceClient["bounce"]["getById"]>(async () =>
			okResponse({ results: [bounceRecord] }),
		);

		await expect(
			invokeGetBounceOperation(bounceContext({ getById }), { id: 1 }),
		).resolves.toEqual(bounceRecord);
	});

	test("fails a wrapped single-bounce response without a record", async () => {
		const getById = mock<BounceClient["bounce"]["getById"]>(async () =>
			okResponse({ results: [] }),
		);
		const context = bounceContext({ getById });

		// The executor classifies the missing record so direct callers can
		// use isResourceMissingError on both transport-404 and wrapped-empty
		// paths; the invoker additionally wraps it as an execution error.
		const executorError = await getBounce(context, { id: 7 }).catch(
			(failure: unknown) => failure,
		);
		expect(isResourceMissingError(executorError)).toBe(true);
		expect((executorError as ResourceResponseError).status).toBe(404);

		const invokerError = await invokeGetBounceOperation(context, {
			id: 7,
		}).catch((failure: unknown) => failure);
		expect(invokerError).toBeInstanceOf(OperationExecutionError);
		expect((invokerError as Error).message).toContain("Bounce 7 not found");
	});

	test("falls back to the caller's page window when the envelope omits it", async () => {
		const list = mock<BounceClient["bounce"]["list"]>(async () =>
			unnormalizedListResponse({ results: [asGeneratedBounce(bounceRecord)] }),
		);

		await expect(
			invokeListBouncesOperation(bounceContext({ list }), {
				page: 3,
				per_page: 50,
			}),
		).resolves.toMatchObject({
			results: [bounceRecord],
			total: 1,
			per_page: 50,
			page: 3,
		});
	});

	test("surfaces transport failures through the operation error contract", async () => {
		const list = mock(async () => ({
			error: "invalid API credentials",
			response: { status: 403 },
		}));

		const error = await invokeListBouncesOperation(
			bounceContext({
				list: list as unknown as BounceClient["bounce"]["list"],
			}),
			{},
		).catch((failure: unknown) => failure);

		expect(error).toBeInstanceOf(OperationExecutionError);
		expect(error).toHaveProperty("operationId", "bounces.list");
		expect((error as Error).message).toContain("invalid API credentials");
	});

	test("deletes a bounce and reports the documented no-op acknowledgement", async () => {
		const deleteById = mock<BounceClient["bounce"]["deleteById"]>(async () =>
			okResponse(true),
		);

		await expect(
			invokeDeleteBounceOperation(bounceContext({ deleteById }), {
				id: "12",
			}),
		).resolves.toEqual({ id: 12, deleted: true });
		expect(deleteById).toHaveBeenCalledWith({ path: { id: 12 } });
	});

	test("rejects a negative delete acknowledgement", async () => {
		const deleteById = mock<BounceClient["bounce"]["deleteById"]>(async () =>
			okResponse(false),
		);

		await expect(
			invokeDeleteBounceOperation(bounceContext({ deleteById }), { id: 12 }),
		).rejects.toThrow("negative acknowledgement");
	});

	test("previews and prunes bounce batches through the echoed id set", async () => {
		const list = mock<BounceClient["bounce"]["list"]>(async () =>
			listResponse(
				[
					asGeneratedBounce(bounceRecord),
					asGeneratedBounce({ ...bounceRecord, id: 2 }),
				],
				{ per_page: 100 },
			),
		);

		await expect(
			invokePruneBouncesOperation(bounceContext({ list }), {}),
		).resolves.toEqual({
			dry_run: true,
			bounce_ids: [1, 2],
			total: 2,
			page: 1,
			per_page: 100,
		});

		const deleteById = mock<BounceClient["bounce"]["deleteById"]>(async () =>
			okResponse(true),
		);
		await expect(
			invokePruneBouncesOperation(bounceContext({ deleteById }), {
				dry_run: false,
				bounce_ids: ["2", "1", "1"],
			}),
		).resolves.toEqual({
			dry_run: false,
			bounce_ids: [1, 2],
			acknowledged: 2,
		});
		expect(deleteById).toHaveBeenCalledTimes(2);
	});

	test("converges a destructive prune that echoes an empty selection", async () => {
		const deleteById = mock<BounceClient["bounce"]["deleteById"]>(async () =>
			okResponse(true),
		);
		await expect(
			invokePruneBouncesOperation(bounceContext({ deleteById }), {
				dry_run: false,
				bounce_ids: [],
			}),
		).resolves.toEqual({
			dry_run: false,
			bounce_ids: [],
			acknowledged: 0,
		});
		expect(deleteById).not.toHaveBeenCalled();
	});

	test("rejects a destructive prune without the echoed id set", async () => {
		const deleteById = mock<BounceClient["bounce"]["deleteById"]>(async () =>
			okResponse(true),
		);
		await expect(
			invokePruneBouncesOperation(bounceContext({ deleteById }), {
				dry_run: false,
			}),
		).rejects.toThrow("bounce_ids");
		expect(deleteById).not.toHaveBeenCalled();
	});

	test("rejects a negative prune acknowledgement mid-batch", async () => {
		const deleteById = mock(async ({ path }: { path: { id: number } }) => ({
			data: path.id !== 2,
		}));
		await expect(
			invokePruneBouncesOperation(
				bounceContext({
					deleteById: deleteById as unknown as BounceClient["bounce"]["deleteById"],
				}),
				{ dry_run: false, bounce_ids: [1, 2] },
			),
		).rejects.toThrow("Failed to delete bounce 2");
	});

	test("dispatches MCP names through the named operations", async () => {
		const list = mock<BounceClient["bounce"]["list"]>(async () =>
			listResponse([asGeneratedBounce(bounceRecord)], { per_page: 20 }),
		);
		const context = bounceContext({ list });

		await expect(
			invokeBouncesOperationByMcpName(
				context,
				"listmonk_get_bounces",
				{},
			),
		).resolves.toMatchObject({
			operation: bouncesOperations[0],
			output: { results: [bounceRecord], total: 1 },
		});
		await expect(
			invokeBouncesOperationByMcpName(context, "listmonk_unknown_bounce", {}),
		).resolves.toBe(undefined);
	});
});
