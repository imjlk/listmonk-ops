import { describe, expect, test } from "bun:test";
import {
	abTestDeleteOperationSpec,
	abTestDeployWinnerOperationSpec,
	abTestLaunchOperationSpec,
	abTestStopOperationSpec,
	abTestSyncOptOutsOperationSpec,
	assertRuntimeOperationContracts,
	assertRuntimeOperationProjection,
	bridgedOperationSpecsById,
	campaignGetOperationSpec,
	campaignResource,
	campaignSafeStartPlaybook,
	campaignScheduleOperationSpec,
	catalogReadOperationSpecs,
	coreReadOperationSpecs,
	controlStatusOperationSpec,
	defineEmailOperationsSpec,
	defineOperationPlaybook,
	defineOperationSpec,
	defineOperationResourceSpec,
	emailOperationsSpec,
	expectedPolicyForEffects,
	experimentResource,
	messageResource,
	projectOperationSpec,
	providerOperationSpecs,
	runtimeOperationContractIds,
	sequenceEnrollmentGetOperationSpec,
	sequenceEnrollmentListOperationSpec,
	sequenceGetOperationSpec,
	sequenceListOperationSpec,
	sequenceStatusOperationSpec,
	sequenceValidateOperationSpec,
	sequenceOperationSpecs,
	standaloneOperationSpecs,
	subscriberBlocklistOperationSpec,
	subscribersListOperationSpec,
	subscriberResource,
	templatesCreateOperationSpec,
	templatesDeleteOperationSpec,
	templatesListOperationSpec,
	templatesReconcileOperationSpec,
	templatesSetDefaultOperationSpec,
	templatesUpdateOperationSpec,
	webhookDispatchOperationSpec,
	webhookDeliveryListOperationSpec,
	webhookDlqListOperationSpec,
	webhookListOperationSpec,
	webhookOperationSpecs,
	webhookPruneOperationSpec,
	webhookReconcileOperationSpec,
	webhookRuntimeStatusOperationSpec,
} from "../src/specs";
import { CAMPAIGN_TRANSITIONS } from "../src/campaign-lifecycle";
import {
	campaignCancelOperationSpec,
	campaignPreflightOperationSpec,
	campaignStartOperationSpec,
	transactionalSendOperationSpec,
	transactionalRecordsOperationSpec,
	transactionalReconcileOperationSpec,
} from "../src/specs/high-risk";
import { assertTypeScriptContractCompatibility } from "../src/specs/schema-compatibility";
import type { NormalizedContractSchema } from "../src/specs/json";
import type { PolicyForEffects } from "../src/specs/policy";
import { stableValue } from "../src/specs/stable-json.js";
import { updateTemplateOperation } from "../src/templates";

type IsNever<Value> = [Value] extends [never] ? true : false;
const conflictingPreviewDryRunIsNever: IsNever<
	PolicyForEffects<
		readonly [
			{
				readonly kind: "write";
				readonly resource: "experiment";
				readonly reversible: false;
				readonly preview: true;
			},
			{
				readonly kind: "delivery";
				readonly resource: "campaign";
				readonly audience: "bulk";
				readonly timing: "immediate";
				readonly preview: false;
			},
		]
	>["dryRun"]
> = true;

function assertOperationDescriptorIdentity(
	operation: { readonly id: string },
	expectedId: string,
): void {
	expect(operation.id).toBe(expectedId);
}

export function assertHighRiskOperationSpecContracts(): void {
	assertOperationDescriptorIdentity(
		campaignStartOperationSpec,
		"campaigns.start",
	);
	assertOperationDescriptorIdentity(
		campaignCancelOperationSpec,
		"campaigns.cancel",
	);
	assertOperationDescriptorIdentity(
		transactionalSendOperationSpec,
		"transactional.send",
	);
	assertOperationDescriptorIdentity(
		transactionalRecordsOperationSpec,
		"transactional.list",
	);
	assertOperationDescriptorIdentity(
		transactionalReconcileOperationSpec,
		"transactional.reconcile",
	);
	assertOperationDescriptorIdentity(
		campaignPreflightOperationSpec,
		"ops.campaign.preflight",
	);
	expect(transactionalSendOperationSpec.retry).toMatchObject({
		kind: "conditional",
	});
	// Listmonk 6.2 starts only draft or paused campaigns (its scheduler starts
	// scheduled ones) and cancels running or paused ones.
	expect(campaignStartOperationSpec.state).toEqual({
		resource: "campaign",
		from: ["draft", "paused"],
		to: "running",
		allowNoopFromTarget: true,
	});
	expect(campaignCancelOperationSpec.state).toEqual({
		resource: "campaign",
		from: ["running", "paused"],
		to: "cancelled",
		allowNoopFromTarget: true,
	});
	expect(campaignPreflightOperationSpec.contract.output.schema.type).toBe(
		"object",
	);
	expect(
		campaignPreflightOperationSpec.contract.output.schema.properties,
	).toHaveProperty("checkedAt", { $ref: "#/components/schemas/IsoDateTime" });
	expect(
		campaignPreflightOperationSpec.contract.output.components?.schemas,
	).toMatchObject({ IsoDateTime: { type: "string", format: "date-time" } });
}

describe("email operations specification", () => {
	test("directly anchors high-risk operation descriptor contracts", () => {
		assertHighRiskOperationSpecContracts();
	});

	test("publishes the same campaign transitions the runtime validates", () => {
		// The published resource graph and the runtime state machine are two
		// declarations; keep them identical so planners see the real edges.
		const published: Record<string, string[]> = Object.fromEntries(
			Object.entries(campaignResource.transitions).map(([state, targets]) => [
				state,
				[...targets].sort(),
			]),
		);
		const runtime = Object.fromEntries(
			Object.entries(CAMPAIGN_TRANSITIONS).map(([state, targets]) => [
				state,
				[...targets].sort(),
			]),
		);
		expect(published).toEqual(runtime);
	});

	test("normalizes contract JSON through one deterministic implementation", () => {
		expect(
			JSON.stringify(
				stableValue({
					z: 2,
					$schema: "https://json-schema.org/draft/2020-12/schema",
					a: {
						ignored: undefined,
						value: 1,
					},
				}),
			),
		).toBe('{"a":{"value":1},"z":2}');
	});

	test("preserves the standalone catalog order across module splits", () => {
		expect(standaloneOperationSpecs.map(({ id }) => id)).toEqual([
			"templates.reconcile",
			"templates.create",
			"templates.update",
			"templates.delete",
			"templates.set-default",
			"templates.preview",
			"templates.check",
			"templates.resolve",
			"lists.create",
			"lists.update",
			"lists.delete",
			"subscribers.create",
			"subscribers.update",
			"subscribers.delete",
			"subscribers.add-to-lists",
			"subscribers.remove-from-lists",
			"subscribers.unsubscribe-from-lists",
			"subscribers.unblocklist",
			"subscribers.import.start",
			"subscribers.import.status",
			"subscribers.import.stop",
			"subscribers.import.logs",
			"subscribers.export",
			"campaigns.create",
			"campaigns.update",
			"campaigns.delete",
			"campaigns.pause",
			"campaigns.unschedule",
			"campaigns.clone",
			"campaigns.preview",
			"campaigns.test",
			"campaigns.analytics",
			"dashboard.counts",
			"dashboard.charts",
			"media.delete",
			"media.upload",
			"ops.campaign.review",
			"ops.segments.drift",
			"ops.digest.daily",
 "ops.health",
			"ops.campaign.deliverability-guard",
			"ops.subscribers.hygiene",
			"ops.templates.registry-sync",
			"ops.templates.registry-history",
			"ops.templates.registry-promote",
			"ops.templates.registry-rollback",
			"abtest.list",
			"abtest.get",
			"abtest.conversion.record",
			"abtest.create",
			"abtest.analyze",
			"abtest.launch",
			"abtest.stop",
			"abtest.delete",
			"abtest.recommend-sample-size",
			"abtest.deploy-winner",
			"abtest.run",
			"abtest.tick",
			"abtest.reconcile",
			"abtest.export-assignment",
			"abtest.sync-optouts",
			"bounces.list",
			"bounces.get",
			"bounces.delete",
			"bounces.prune",
			"system.about",
			"system.logs",
			"system.reload",
			"campaigns.archive",
			"subscribers.send-optin",
			"settings.get",
			"maintenance.gc-subscribers",
			"maintenance.gc-unconfirmed",
			"settings.test-smtp",
			"subscribers.bounces.get",
			"subscribers.bounces.delete",
			"maintenance.gc-analytics",
		]);
	});

	test("models every public shared operation with governed contracts", () => {
		const operationIds = emailOperationsSpec.operations.map(({ id }) => id);
		expect(operationIds).toHaveLength(143);
		expect(new Set(operationIds).size).toBe(143);
		expect(
			runtimeOperationContractIds.every((operationId) =>
				operationIds.includes(operationId),
			),
		).toBe(true);
		expect(
			emailOperationsSpec.operations.filter(
				(operation) => operation.stability === "stable",
			),
		).toHaveLength(139);
		expect(coreReadOperationSpecs).toHaveLength(10);
		expect(
			coreReadOperationSpecs.every(
				(operation) =>
					operation.stability === "stable" &&
					operation.contract.input.source === "typescript" &&
					operation.contract.output.source === "typescript" &&
					!runtimeOperationContractIds.includes(
						operation.id as (typeof runtimeOperationContractIds)[number],
					),
			),
		).toBe(true);
		expect(catalogReadOperationSpecs).toHaveLength(6);
		expect(
			catalogReadOperationSpecs.every(
				(operation) =>
					operation.stability === "stable" &&
					operation.contract.input.source === "typescript" &&
					operation.contract.output.source === "typescript" &&
					operation.effects.every((effect) => effect.kind === "read") &&
					operation.retry.kind === "safe" &&
					operation.projection.openWorld === false,
			),
		).toBe(true);
		expect(controlStatusOperationSpec).toMatchObject({
			stability: "stable",
			projection: { openWorld: true },
		});
		expect(providerOperationSpecs).toHaveLength(7);
		expect(
			providerOperationSpecs.every(
				(operation) =>
					operation.stability === "stable" &&
					operation.contract.input.source === "typescript" &&
					operation.contract.output.source === "typescript" &&
					operation.effects.every((effect) => effect.kind === "read") &&
					operation.retry.kind === "safe" &&
					operation.projection.openWorld === true,
			),
		).toBe(true);
		const providerContractJson = JSON.stringify(
			providerOperationSpecs.map(({ contract }) => contract),
		);
		for (const forbiddenField of [
			"access_key_id",
			"api_key",
			"authorization",
			"password",
			"secret_access_key",
			"secret_ref",
			"session_token",
		]) {
			expect(providerContractJson).not.toContain(`"${forbiddenField}"`);
		}
		const stableControlPlaneReadSpecs = [
			sequenceValidateOperationSpec,
			sequenceStatusOperationSpec,
			webhookRuntimeStatusOperationSpec,
			webhookListOperationSpec,
			webhookDeliveryListOperationSpec,
			webhookDlqListOperationSpec,
			sequenceListOperationSpec,
			sequenceGetOperationSpec,
			sequenceEnrollmentListOperationSpec,
			sequenceEnrollmentGetOperationSpec,
		] as const;
		expect(
			stableControlPlaneReadSpecs.every(
				(operation) =>
					operation.stability === "stable" &&
					operation.contract.input.source === "typescript" &&
					operation.contract.output.source === "typescript" &&
					operation.effects.every((effect) => effect.kind === "read") &&
					operation.retry.kind === "safe" &&
					operation.projection.openWorld === false,
			),
		).toBe(true);
		const stableControlPlaneOutputJson = JSON.stringify(
			stableControlPlaneReadSpecs.map(({ contract }) => contract.output),
		);
		for (const forbiddenField of [
			"data",
			"last_error",
			"secret_ref",
			"subscriber_id",
		]) {
			expect(stableControlPlaneOutputJson).not.toContain(
				`"${forbiddenField}"`,
			);
		}
		const mutationOutputJson = JSON.stringify(
			emailOperationsSpec.operations
				.filter((operation) =>
					operation.effects.some((effect) => effect.kind !== "read"),
				)
				.map(({ contract }) => contract.output),
		);
		for (const forbiddenField of [
			"context",
			"error",
			"error_message",
			"last_error",
			"payload",
			"secret_ref",
			"subscriber_id",
			"subscriber_uuid",
		]) {
			expect(mutationOutputJson).not.toContain(`"${forbiddenField}"`);
		}
		const publicOutputJson = JSON.stringify(
			emailOperationsSpec.operations.map(({ contract }) => contract.output),
		);
		for (const forbiddenCredentialField of [
			"access_key_id",
			"api_key",
			"authorization",
			"credential",
			"password",
			"secret_access_key",
			"secret_ref",
			"session_token",
		]) {
			expect(publicOutputJson).not.toContain(
				`"${forbiddenCredentialField}"`,
			);
		}
		expect(
			subscribersListOperationSpec.contract.input.schema.required,
		).toEqual([]);
		expect(
			templatesListOperationSpec.contract.input.schema.required,
		).toEqual([]);
		expect(templatesReconcileOperationSpec).toMatchObject({
			stability: "stable",
			contract: {
				input: { source: "typescript" },
				output: { source: "typescript" },
			},
			policy: {
				confirmation: "required",
				audit: "required",
				dryRun: true,
			},
			retry: {
				kind: "reconcile",
				reconcileWith: "templates.reconcile",
				idempotent: true,
			},
		});
		const templateCrudSpecs = [
			templatesCreateOperationSpec,
			templatesUpdateOperationSpec,
			templatesDeleteOperationSpec,
			templatesSetDefaultOperationSpec,
		] as const;
		expect(templateCrudSpecs.map(({ id }) => id)).toEqual([
			"templates.create",
			"templates.update",
			"templates.delete",
			"templates.set-default",
		]);
		expect(
			templateCrudSpecs.every(
				(operation) =>
					operation.contract.input.source === "typescript" &&
					operation.contract.output.source === "typescript",
			),
		).toBe(true);
		expect(templatesCreateOperationSpec.stability).toBe("stable");
		expect(templatesDeleteOperationSpec.stability).toBe("stable");
		expect(templatesUpdateOperationSpec.stability).toBe("stable");
		expect(templatesSetDefaultOperationSpec.stability).toBe("stable");
		const runtimeBridgeIds = new Set<string>(runtimeOperationContractIds);
		expect(
			templateCrudSpecs.every(
				(operation) => !runtimeBridgeIds.has(operation.id),
			),
		).toBe(true);
		expect(templatesCreateOperationSpec.retry.kind).toBe("conditional");
		expect(templatesDeleteOperationSpec.policy.confirmation).toBe("required");
		expect(templatesDeleteOperationSpec.retry).toEqual({
			kind: "reconcile",
			reconcileWith: "templates.list",
			idempotent: true,
			reason:
				"Deleting an already-deleted template is a documented no-op that reports deleted: false; the protected default template still fails explicitly. Verify with templates.list after an ambiguous result.",
		});
		const updateInputContract = templatesUpdateOperationSpec.contract.input;
		expect(updateInputContract.schema["oneOf"]).toBeUndefined();
		expect(updateInputContract.schema["anyOf"]).toHaveLength(5);
		const updateInputComponents = updateInputContract.components["schemas"] as
			| Readonly<Record<string, Readonly<Record<string, unknown>>>>
			| undefined;
		expect(updateInputComponents?.["TemplateUpdateInput"]?.["oneOf"]).toBe(
			undefined,
		);
		expect(updateInputComponents?.["TemplateUpdateInput"]?.["anyOf"]).toHaveLength(
			5,
		);
		expect(updateTemplateOperation.inputSchema.safeParse({ id: 42 }).success).toBe(
			false,
		);
		expect(
			updateTemplateOperation.inputSchema.safeParse({ name: "Renamed" }).success,
		).toBe(false);
		for (const changes of [
			{ name: "Renamed" },
			{ type: "tx" },
			{ subject: "" },
			{ body_source: "" },
			{ body: "<p>Updated</p>" },
		] as const) {
			expect(
				updateTemplateOperation.inputSchema.safeParse({ id: 42, ...changes })
					.success,
			).toBe(true);
		}
		expect(
			emailOperationsSpec.operations
				.filter((operation) =>
					runtimeOperationContractIds.includes(
						operation.id as (typeof runtimeOperationContractIds)[number],
					),
				)
				.every(
					(operation) =>
						operation.stability === "experimental" &&
						operation.contract.input.source === "runtime-operation" &&
						operation.contract.output.source === "runtime-operation",
				),
		).toBe(true);
		expect(campaignGetOperationSpec.contract.input).toMatchObject({
			dialect: "openapi-3.1",
			stage: "normalized",
			schema: {
				type: "object",
				required: ["id"],
			},
		});
		expect(
			subscriberBlocklistOperationSpec.contract.input.schema.required,
		).toEqual([
			"subscriber_ids",
			"dry_run",
			"max_items",
			"continue_on_error",
		]);
		expect(campaignScheduleOperationSpec.retry).toEqual(
			expect.objectContaining({
				kind: "reconcile",
				reconcileWith: "campaigns.get",
				idempotent: true,
			}),
		);
		expect(campaignScheduleOperationSpec.agent.prerequisites).toContain(
			"ops.campaign.preflight",
		);
		expect(webhookOperationSpecs).toHaveLength(16);
		expect(sequenceOperationSpecs).toHaveLength(15);
		expect(providerOperationSpecs).toHaveLength(7);
		expect(webhookDispatchOperationSpec.effects).toEqual([
			{ kind: "webhook", resource: "webhook", audience: "bulk" },
		]);
		expect(webhookReconcileOperationSpec.effects).toEqual([
			{
				kind: "maintenance",
				resource: "webhook",
				action: "recover",
				destructive: false,
			},
		]);
		expect(webhookPruneOperationSpec.effects).toEqual([
			{
				kind: "maintenance",
				resource: "webhook",
				action: "prune",
				destructive: true,
			},
		]);
		const deliverabilityGuardSpec = emailOperationsSpec.operations.find(
			(operation) => operation.id === "ops.campaign.deliverability-guard",
		);
		expect(deliverabilityGuardSpec?.effects).toEqual([
			{ kind: "read", resource: "campaign" },
			{ kind: "write", resource: "campaign", reversible: false },
		]);
		expect(deliverabilityGuardSpec?.policy).toMatchObject({
			confirmation: "required",
			audit: "required",
			dryRun: false,
		});
		expect(
			deliverabilityGuardSpec?.contract.input.components?.schemas,
		).toMatchObject({
			DeliverabilityGuardInput: {
				properties: {
					bounce_threshold: { minimum: 0, maximum: 1 },
					open_threshold: { minimum: 0, maximum: 1 },
					click_threshold: { minimum: 0, maximum: 1 },
				},
			},
		});
		const subscriberHygieneSpec = emailOperationsSpec.operations.find(
			(operation) => operation.id === "ops.subscribers.hygiene",
		);
		expect(
			subscriberHygieneSpec?.effects,
		).toEqual([
			{
				kind: "write",
				resource: "subscriber",
				reversible: true,
				preview: true,
			},
			{
				kind: "suppression",
				resource: "subscriber",
				scope: "audience",
				reversible: false,
				preview: true,
			},
		]);
		expect(subscriberHygieneSpec?.retry).toMatchObject({
			kind: "conditional",
		});
		expect(subscriberHygieneSpec?.agent.retryGuidance).toStartWith(
			"Run dry_run first, then echo the reported subscriber_ids",
		);
		expect(
			emailOperationsSpec.operations.find((o) => o.id === "abtest.deploy-winner")?.effects,
		).toEqual(
			expect.arrayContaining([
				{ kind: "write", resource: "experiment", reversible: false },
			]),
		);
		expect(emailOperationsSpec.operations.find((o) => o.id === "abtest.run")?.effects).toEqual(
			expect.arrayContaining([
				{ kind: "write", resource: "experiment", reversible: false },
			]),
		);
		expect(emailOperationsSpec.operations.find((o) => o.id === "abtest.tick")?.effects).toEqual(
			expect.arrayContaining([
				{
					kind: "write",
					resource: "experiment",
					reversible: false,
					preview: true,
				},
			]),
		);
		expect(
			emailOperationsSpec.operations.find((o) => o.id === "abtest.reconcile")?.policy.dryRun,
		).toBe(false);
		expect(emailOperationsSpec.events.map((event) => event.type)).toContain(
			"operation.succeeded",
		);
		expect(emailOperationsSpec.events.map((event) => event.type)).toContain(
			"abtest.winner-selected",
		);
		expect(
			emailOperationsSpec.events.map((event) => event.type),
		).not.toContain("list.created");
	});

	test("models runtime preview capabilities and experiment lifecycle effects", () => {
		const operationsById = new Map(
			emailOperationsSpec.operations.map((op) => [op.id, op]),
		);
		for (const operationId of [
			"subscribers.add-to-lists",
			"subscribers.remove-from-lists",
			"subscribers.unblocklist",
			"abtest.tick",
		] as const) {
			expect(operationsById.get(operationId)?.policy.dryRun).toBe(
				true,
			);
		}
		expect(
			operationsById.get("ops.segments.drift")?.policy.dryRun,
		).toBe(false);
		expect(
			emailOperationsSpec.operations.find((o) => o.id === "abtest.deploy-winner")?.retry,
		).toMatchObject({ kind: "safe" });

		expect(abTestLaunchOperationSpec.effects).toEqual([
			{ kind: "write", resource: "experiment", reversible: false },
			{ kind: "write", resource: "campaign", reversible: false },
			{
				kind: "delivery",
				resource: "campaign",
				audience: "bulk",
				timing: "scheduled",
			},
		]);
		expect(abTestLaunchOperationSpec.retry).toMatchObject({
			kind: "reconcile",
			idempotent: true,
		});
		// Stop and delete carry temporary-list opt-outs to the source lists
		// (an audience suppression) without a preview.
		const optOutSuppression = {
			kind: "suppression",
			resource: "subscriber",
			scope: "audience",
			reversible: false,
		} as const;
		expect(abTestStopOperationSpec.effects).toEqual([
			{ kind: "write", resource: "experiment", reversible: false },
			{ kind: "write", resource: "campaign", reversible: false },
			{ kind: "delete", resource: "campaign", reversible: false },
			{ kind: "delete", resource: "list", reversible: false },
			{ ...optOutSuppression, preview: false },
		]);
		expect(abTestDeleteOperationSpec.effects).toContainEqual({
			...optOutSuppression,
			preview: false,
		});
		// Tick previews its opt-out sync on a dry run, like its transitions.
		expect(operationsById.get("abtest.tick")?.effects).toContainEqual(
			optOutSuppression,
		);
		expect(abTestSyncOptOutsOperationSpec.effects).toEqual([
			{ ...optOutSuppression, preview: true },
			{ kind: "write", resource: "experiment", reversible: false, preview: true },
		]);
		expect(abTestSyncOptOutsOperationSpec.policy).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: true,
		});
		expect(abTestSyncOptOutsOperationSpec.retry).toMatchObject({
			kind: "safe",
		});
		expect(abTestStopOperationSpec.retry).toMatchObject({
			kind: "reconcile",
			idempotent: true,
		});
		expect(abTestDeleteOperationSpec.retry).toMatchObject({
			kind: "reconcile",
			idempotent: true,
		});
		expect(abTestDeployWinnerOperationSpec.retry).toMatchObject({
			kind: "safe",
		});
		expect(abTestDeployWinnerOperationSpec.agent.retryGuidance).toContain(
			"winner:deployed",
		);

		expect(experimentResource.states).toEqual([
			"draft",
			"testing",
			"scheduled",
			"running",
			"analyzing",
			"deploying",
			"cancelling",
			"completed",
			"inconclusive",
			"failed",
			"cancelled",
		]);
	});

	test("validates retry guidance against declared semantics", () => {
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				retry: {
					kind: "conditional",
					cases: [],
					reason: "No retry case is declared.",
				} as unknown as typeof transactionalSendOperationSpec.retry,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance: "Retrying the request is safe.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				retry: {
					kind: "unsafe",
					reason: "The delivery result may be ambiguous.",
				},
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Retrying the same campaign start is safe.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"Retry is safe when the idempotency key is present or absent.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"Retry is safe when the idempotency key is not present.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				retry: {
					kind: "unsafe",
					reason: "The delivery result may be ambiguous.",
				},
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"Do not automatically retry; inspect campaign state before deciding whether to repeat the request.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance: "When idempotency_key is present, retry.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"Retry is safe when the idempotency key is absent.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"Retry safely only when an idempotency_key is present; do not retry without one.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"Retry is safe when the idempotency key is present; do not retry without it.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"If the request times out, retrying is safe; do not retry after other failures.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"Retrying immediately without reconciliation is safe.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"After inspecting campaigns.get, retrying the confirmed request is safe.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"Repeating this request is safe without reconciliation.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Retrying isn't safe after a timeout.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"Reconciliation is optional and repeating the request is safe.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Repeating cannot be done safely after a timeout.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				retry: {
					kind: "unsafe",
					reason: "The delivery result may be ambiguous.",
				},
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"Do not retry automatically, but retrying manually is safe.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"Retrying is safe when idempotency_key is absent, but when idempotency_key is present.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Retry safely, then inspect campaigns.get.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				retry: {
					kind: "unsafe",
					reason: "The delivery result may be ambiguous.",
				},
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Retried requests are safe.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"You can retry immediately without reconciliation.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				retry: {
					kind: "conditional",
					cases: [
						{
							when: "key is present",
							semantics: {
								kind: "reconcile",
								reconcileWith: "messages.get",
								idempotent: true,
								reason: "An identical request is a no-op after inspection.",
							},
						},
						{
							when: "key is absent",
							semantics: {
								kind: "unsafe",
								reason: "The delivery result may be ambiguous.",
							},
						},
					],
					reason: "Retry behavior depends on the key.",
				},
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"When the key is present, after inspecting messages.get, retrying is safe.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Retry immediately without reconciliation.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"After reconciliation, retry safely without changing the request.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...transactionalSendOperationSpec,
				agent: {
					...transactionalSendOperationSpec.agent,
					retryGuidance:
						"When idempotency_key is present, you can retry.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				retry: {
					kind: "unsafe",
					reason: "The delivery result may be ambiguous.",
				},
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Retrying isn't unsafe after a timeout.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
		for (const retryGuidance of [
			"Please retry immediately without reconciliation.",
			"Then retry immediately without reconciliation.",
			"Immediately retry without reconciliation.",
		]) {
			expect(() =>
				defineOperationSpec({
					...campaignStartOperationSpec,
					agent: {
						...campaignStartOperationSpec.agent,
						retryGuidance,
					},
				}),
			).toThrow("retry guidance contradicts its declared retry semantics");
		}
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance: "Do not assume retrying is safe.",
				},
			}),
		).not.toThrow();
		expect(() =>
			defineOperationSpec({
				...campaignStartOperationSpec,
				agent: {
					...campaignStartOperationSpec.agent,
					retryGuidance:
						"After reconciliation, retry safely with a different request.",
				},
			}),
		).toThrow("retry guidance contradicts its declared retry semantics");
	});

	test("derives safety requirements from operation effects", () => {
		expect(conflictingPreviewDryRunIsNever).toBe(true);
		expect(expectedPolicyForEffects([{ kind: "read", resource: "campaign" }]))
			.toEqual({
				confirmation: "never",
				audit: "optional",
				dryRun: false,
			});
		expect(
			expectedPolicyForEffects([
				{
					kind: "delivery",
					resource: "campaign",
					audience: "bulk",
					timing: "scheduled",
				},
			]),
		).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: false,
		});
		expect(
			expectedPolicyForEffects([
				{
					kind: "delivery",
					resource: "message",
					audience: "single",
					timing: "immediate",
				},
			]),
		).toEqual({
			confirmation: "never",
			audit: "required",
			dryRun: false,
		});
		expect(
			expectedPolicyForEffects([
				{
					kind: "suppression",
					resource: "subscriber",
					scope: "audience",
					reversible: true,
				},
			]),
		).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: true,
		});
		expect(
			expectedPolicyForEffects([
				{ kind: "write", resource: "template", reversible: true },
			]),
		).toEqual({
			confirmation: "never",
			audit: "required",
			dryRun: false,
		});
		expect(
			expectedPolicyForEffects([
				{ kind: "write", resource: "template", reversible: false },
			]),
		).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: false,
		});
		expect(
			expectedPolicyForEffects([
				{ kind: "delete", resource: "campaign", reversible: false },
			]),
		).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: false,
		});
		expect(
			expectedPolicyForEffects([
				{
					kind: "delivery",
					resource: "campaign",
					audience: "bulk",
					timing: "scheduled",
				},
				{
					kind: "suppression",
					resource: "subscriber",
					scope: "audience",
					reversible: true,
				},
			]),
		).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: true,
		});
		expect(
			expectedPolicyForEffects([
				{ kind: "webhook", resource: "webhook", audience: "single" },
			]),
		).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: false,
		});
		expect(
			expectedPolicyForEffects([
				{
					kind: "maintenance",
					resource: "webhook",
					action: "recover",
					destructive: false,
				},
			]),
		).toEqual({
			confirmation: "never",
			audit: "required",
			dryRun: true,
		});
		expect(
			expectedPolicyForEffects([
				{
					kind: "maintenance",
					resource: "webhook",
					action: "prune",
					destructive: true,
				},
			]),
		).toEqual({
			confirmation: "required",
			audit: "required",
			dryRun: true,
		});
		expect(
			expectedPolicyForEffects([
				{
					kind: "write",
					resource: "subscriber",
					reversible: true,
					preview: true,
				},
			]),
		).toEqual({
			confirmation: "never",
			audit: "required",
			dryRun: true,
		});
		expect(
			expectedPolicyForEffects([
				{
					kind: "maintenance",
					resource: "audience",
					action: "recover",
					destructive: false,
					preview: false,
				},
			]),
		).toEqual({
			confirmation: "never",
			audit: "required",
			dryRun: false,
		});
		expect(() =>
			expectedPolicyForEffects([
				{
					kind: "write",
					resource: "experiment",
					reversible: false,
					preview: true,
				},
				{
					kind: "delivery",
					resource: "campaign",
					audience: "bulk",
					timing: "immediate",
					preview: false,
				},
			]),
		).toThrow("conflicting preview capabilities");
	});

	test("checks TypeScript-authored contracts against runtime boundary schemas", () => {
		const productInput = {
			dialect: "openapi-3.1",
			stage: "normalized",
			source: "typescript",
			schema: {
				type: "object",
				properties: {
					id: { type: "integer" },
					mode: { enum: ["safe"] },
				},
				required: ["id", "mode"],
			},
			components: {},
		} as const satisfies NormalizedContractSchema;
		const runtimeInput = {
			type: "object",
			properties: {
				id: { anyOf: [{ type: "integer" }, { type: "string" }] },
				mode: { enum: ["safe", "force"] },
			},
			required: ["id"],
		};

		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"input",
				productInput,
				runtimeInput,
			),
		).not.toThrow();
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"input",
				productInput,
				{
					...runtimeInput,
					properties: {
						id: { type: "string" },
						mode: { enum: ["force"] },
					},
				},
			),
		).toThrow("primitive types drifted");

		const productOutput = {
			...productInput,
			schema: {
				type: "object",
				properties: {
					id: { type: "integer" },
					status: { enum: ["accepted", "queued"] },
				},
				required: ["id"],
			},
		} as const satisfies NormalizedContractSchema;
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"output",
				productOutput,
				{
					type: "object",
					properties: {
						id: { type: "integer" },
						status: { const: "accepted" },
					},
					required: ["id", "status"],
				},
			),
		).not.toThrow();
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"output",
				productOutput,
				{
					type: "object",
					properties: {
						id: { type: "integer" },
						status: { const: "rejected" },
					},
					required: ["id", "status"],
				},
			),
		).toThrow("literal values drifted");
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"output",
				{
					...productOutput,
					schema: {
						...productOutput.schema,
						additionalProperties: {},
					},
				},
				{
					type: "object",
					properties: {
						id: { type: "integer" },
						status: { const: "accepted" },
						new_runtime_field: { type: "string" },
					},
					required: ["id", "status"],
					additionalProperties: false,
				},
			),
		).not.toThrow();
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"output",
				{
					...productOutput,
					schema: {
						...productOutput.schema,
						additionalProperties: false,
					},
				},
				{
					type: "object",
					properties: {
						id: { type: "integer" },
						status: { const: "accepted" },
						new_runtime_field: { type: "string" },
					},
					required: ["id", "status"],
					additionalProperties: false,
				},
			),
		).toThrow("properties missing from TypeScript contract");

		const constrainedOutput = {
			...productInput,
			schema: {
				type: "object",
				properties: {
					checked_at: { type: "string", format: "date-time" },
					count: {
						type: "integer",
						minimum: 0,
						maximum: 10,
					},
					summary: {
						type: "object",
						properties: {
							ok: { type: "boolean" },
						},
						required: ["ok"],
						additionalProperties: false,
					},
				},
				required: ["checked_at", "count", "summary"],
				additionalProperties: false,
			},
		} as const satisfies NormalizedContractSchema;
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"output",
				constrainedOutput,
				{
					type: "object",
					properties: {
						checked_at: { type: "string" },
						count: {
							type: "integer",
							minimum: 0,
							maximum: 10,
						},
						summary: {
							type: "object",
							properties: {
								ok: { type: "boolean" },
							},
							required: ["ok"],
							additionalProperties: false,
						},
					},
					required: ["checked_at", "count", "summary"],
					additionalProperties: false,
				},
			),
		).toThrow("checked_at format drifted");
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"output",
				constrainedOutput,
				{
					type: "object",
					properties: {
						checked_at: {
							type: "string",
							format: "date-time",
						},
						count: {
							type: "integer",
							minimum: 0,
							maximum: 20,
						},
						summary: {
							type: "object",
							properties: {},
							required: [],
							additionalProperties: false,
						},
					},
					required: ["checked_at", "count", "summary"],
					additionalProperties: false,
				},
			),
		).toThrow("count maximum drifted");
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.operation",
				"output",
				constrainedOutput,
				{
					type: "object",
					properties: {
						checked_at: {
							type: "string",
							format: "date-time",
						},
						count: {
							type: "integer",
							minimum: 0,
							maximum: 10,
						},
						summary: {
							type: "object",
							properties: {},
							required: [],
							additionalProperties: false,
						},
					},
					required: ["checked_at", "count", "summary"],
					additionalProperties: false,
				},
			),
		).toThrow("summary required fields not guaranteed by runtime");

		const constrainedStringsAndArrays = {
			...productInput,
			schema: {
				type: "object",
				properties: {
					token: {
						type: "string",
						minLength: 1,
						maxLength: 8,
						pattern: "^[a-z]+$",
					},
					items: {
						type: "array",
						minItems: 1,
						maxItems: 3,
						items: { type: "string" },
					},
				},
				required: ["token", "items"],
				additionalProperties: false,
			},
		} as const satisfies NormalizedContractSchema;
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.string-output",
				"output",
				constrainedStringsAndArrays,
				{
					type: "object",
					properties: {
						token: { type: "string", maxLength: 8, pattern: "^[a-z]+$" },
						items: {
							type: "array",
							minItems: 1,
							maxItems: 3,
							items: { type: "string" },
						},
					},
					required: ["token", "items"],
					additionalProperties: false,
				},
			),
		).toThrow("token minLength drifted");
		for (const [runtimeToken, expectedMessage] of [
			[
				{
					type: "string",
					minLength: 1,
					maxLength: 9,
					pattern: "^[a-z]+$",
				},
				"token maxLength drifted",
			],
			[
				{
					type: "string",
					minLength: 1,
					maxLength: 8,
					pattern: "^[a-z0-9]+$",
				},
				"token pattern drifted",
			],
		] as const) {
			expect(() =>
				assertTypeScriptContractCompatibility(
					"test.string-output",
					"output",
					constrainedStringsAndArrays,
					{
						type: "object",
						properties: {
							token: runtimeToken,
							items: {
								type: "array",
								minItems: 1,
								maxItems: 3,
								items: { type: "string" },
							},
						},
						required: ["token", "items"],
						additionalProperties: false,
					},
				),
			).toThrow(expectedMessage);
		}
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.array-input",
				"input",
				{
					...constrainedStringsAndArrays,
					schema: {
						...constrainedStringsAndArrays.schema,
						properties: {
							...constrainedStringsAndArrays.schema.properties,
							items: {
								type: "array",
								items: { type: "string" },
							},
						},
					},
				},
				{
					type: "object",
					properties: {
						token: {
							type: "string",
							minLength: 1,
							maxLength: 8,
							pattern: "^[a-z]+$",
						},
						items: {
							type: "array",
							minItems: 1,
							items: { type: "string" },
						},
					},
					required: ["token", "items"],
					additionalProperties: false,
				},
			),
		).toThrow("items minItems drifted");
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.array-output",
				"output",
				constrainedStringsAndArrays,
				{
					type: "object",
					properties: {
						token: {
							type: "string",
							minLength: 1,
							maxLength: 8,
							pattern: "^[a-z]+$",
						},
						items: {
							type: "array",
							minItems: 1,
							maxItems: 4,
							items: { type: "string" },
						},
					},
					required: ["token", "items"],
					additionalProperties: false,
				},
			),
		).toThrow("items maxItems drifted");

		const circularProduct = {
			dialect: "openapi-3.1",
			stage: "normalized",
			source: "typescript",
			schema: { $ref: "#/components/schemas/Node" },
			components: {
				schemas: {
					Node: {
						anyOf: [
							{
								type: "object",
								properties: { value: { type: "string" } },
								additionalProperties: false,
							},
							{ $ref: "#/components/schemas/Node" },
						],
					},
				},
			},
		} as const satisfies NormalizedContractSchema;
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.circular",
				"output",
				circularProduct,
				{
					type: "object",
					properties: { value: { type: "string" } },
					additionalProperties: false,
				},
			),
		).not.toThrow();

		const malformedComponents = {
			...circularProduct,
			components: undefined,
		} as unknown as NormalizedContractSchema;
		expect(() =>
			assertTypeScriptContractCompatibility(
				"test.malformed-components",
				"output",
				malformedComponents,
				{
					type: "object",
					additionalProperties: false,
				},
			),
		).not.toThrow();
	});

	test("rejects duplicate identities and invalid resource transitions", () => {
		expect(() =>
			defineEmailOperationsSpec({
				schemaVersion: "test",
				title: "Duplicate",
				description: "Duplicate fixture",
				resources: [campaignResource, subscriberResource],
				operations: [
					campaignGetOperationSpec,
					campaignGetOperationSpec,
				],
				events: [],
				playbooks: [],
			}),
		).toThrow("duplicate operation id");

		expect(() =>
			defineEmailOperationsSpec({
				schemaVersion: "test",
				title: "Invalid transition",
				description: "Invalid transition fixture",
				resources: [campaignResource, subscriberResource],
				operations: [
					{
						...campaignScheduleOperationSpec,
						state: {
							resource: "campaign",
							from: ["finished"],
							to: "scheduled",
							allowNoopFromTarget: false,
						},
					},
				],
				events: [],
				playbooks: [],
			}),
		).toThrow("finished -> scheduled");
	});

	test("rejects invalid state machines and dangling playbook or event references", () => {
		const scheduleState = campaignScheduleOperationSpec.state;
		if (scheduleState === undefined) {
			throw new Error("campaigns.schedule must declare a state transition");
		}

		expect(() =>
			defineOperationResourceSpec({
				id: "campaign",
				title: "Invalid terminal resource",
				states: ["draft", "finished"],
				transitions: {
					draft: ["finished"],
					finished: ["draft"],
				},
				terminalStates: ["finished"],
			}),
		).toThrow("must not have outgoing transitions");

		expect(() =>
			defineOperationSpec({
				...campaignScheduleOperationSpec,
				state: {
					...scheduleState,
					from: [],
				},
			}),
		).toThrow("at least one source state");

		expect(() =>
			defineOperationSpec({
				...campaignGetOperationSpec,
				verb: "list",
			}),
		).toThrow("id verb (get) must match declared verb (list)");

		const crossResourceOperation = defineOperationSpec({
			...campaignGetOperationSpec,
			effects: [{ kind: "read", resource: "subscriber" }],
		});
		expect(() =>
			defineEmailOperationsSpec({
				schemaVersion: "test",
				title: "Missing effect resource",
				description: "Reject unknown cross-resource effects",
				resources: [campaignResource],
				operations: [crossResourceOperation],
				events: [],
				playbooks: [],
			}),
		).toThrow("effect references unknown resource subscriber");

		expect(() =>
			defineOperationSpec({
				...campaignScheduleOperationSpec,
				state: {
					...scheduleState,
					resource: "subscriber",
				},
			}),
		).toThrow(
			"state resource (subscriber) must match operation resource (campaign)",
		);

		expect(() =>
			defineOperationSpec({
				...campaignGetOperationSpec,
				projection: {
					...campaignGetOperationSpec.projection,
					graph: {
						...campaignGetOperationSpec.projection.graph,
						executorNode: " ",
					},
				},
			}),
		).toThrow("projection graph executorNode must not be blank");

		expect(() =>
			defineEmailOperationsSpec({
				schemaVersion: "test",
				title: "Raw invalid transition",
				description: "Raw operation fixture",
				resources: [campaignResource, subscriberResource],
				operations: [
					{
						...campaignScheduleOperationSpec,
						state: {
							...scheduleState,
							from: [],
						},
					},
				],
				events: [],
				playbooks: [],
			}),
		).toThrow("at least one source state");

		expect(() =>
			defineEmailOperationsSpec({
				schemaVersion: "test",
				title: "Dangling playbook",
				description: "Dangling playbook fixture",
				resources: [
					campaignResource,
					subscriberResource,
					messageResource,
				],
				operations: [
					{
						...campaignGetOperationSpec,
						agent: {
							...campaignGetOperationSpec.agent,
							prerequisites: [],
							verifyWith: [],
							related: [],
						},
					},
				],
				events: [],
				playbooks: [
					{
						id: "campaign.invalid",
						title: "Invalid",
						goal: "Reference an unavailable operation",
						inputs: [],
						steps: [
							{
								id: "schedule",
								operation: "campaigns.schedule",
								approval: "human",
								description: "Unavailable in this schema",
								dependsOn: [],
								input: [],
							},
						],
						recoveryOperation: "campaigns.get",
					},
				],
			}),
		).toThrow("references unknown operation campaigns.schedule");

		expect(() =>
			defineEmailOperationsSpec({
				schemaVersion: "test",
				title: "Dangling event",
				description: "Dangling event fixture",
				resources: [campaignResource, subscriberResource],
				operations: [
					{
						...campaignGetOperationSpec,
						agent: {
							...campaignGetOperationSpec.agent,
							prerequisites: [],
							verifyWith: [],
							related: [],
						},
					},
				],
				events: [
					{
						type: "provider.drifted",
						title: "Provider drifted",
						description: "Unknown resource fixture",
						source: "provider",
						subject: "provider",
						schemaVersion: 1,
					},
				],
				playbooks: [],
			}),
		).toThrow("references unknown resource provider");
	});

	test("defines a guarded human-approved campaign start playbook", () => {
		expect(emailOperationsSpec.playbooks).toHaveLength(8);
		const deliverabilityPlaybook = emailOperationsSpec.playbooks.find(
			(playbook) => playbook.id === "campaign.deliverability-guard",
		);
		expect(deliverabilityPlaybook?.inputs).toContainEqual(expect.objectContaining({
			name: "pause_on_engagement_breach", type: "boolean", required: true,
		}));
		expect(deliverabilityPlaybook?.steps.find((step) => step.id === "evaluate")?.input).toContainEqual({
			parameter: "pause_on_engagement_breach",
			source: { kind: "playbook-input", name: "pause_on_engagement_breach" },
		});
		expect(emailOperationsSpec.playbooks).toContain(
			campaignSafeStartPlaybook,
		);
		expect(
			campaignSafeStartPlaybook.steps.map(
				({ id, operation, approval }) => ({
					id,
					operation,
					approval,
				}),
			),
		).toEqual([
			{
				id: "inspect",
				operation: "campaigns.get",
				approval: "none",
			},
			{
				id: "preflight",
				operation: "ops.campaign.preflight",
				approval: "none",
			},
			{
				id: "start",
				operation: "campaigns.start",
				approval: "human",
			},
			{
				id: "verify",
				operation: "campaigns.get",
				approval: "none",
			},
		]);
		expect(
			campaignSafeStartPlaybook.steps[1]?.resultGuard,
		).toMatchObject({
			path: "summary.fail",
			operator: "equals",
			expected: 0,
			onFailure: "stop",
		});
		expect(
			campaignSafeStartPlaybook.steps[1]?.input.map(
				({ parameter, source }) => ({ parameter, source }),
			),
		).toEqual([
			{
				parameter: "campaign_id",
				source: { kind: "playbook-input", name: "campaign_id" },
			},
			{
				parameter: "max_audience",
				source: { kind: "literal", value: 200_000 },
			},
			{
				parameter: "check_links",
				source: { kind: "literal", value: true },
			},
			{
				parameter: "link_check_timeout_ms",
				source: { kind: "literal", value: 4_000 },
			},
		]);
		const templatePromoteStep = emailOperationsSpec.playbooks
			.find((playbook) => playbook.id === "template.safe-promote")
			?.steps.find((step) => step.id === "promote");
		const templateCaptureStep = emailOperationsSpec.playbooks
			.find((playbook) => playbook.id === "template.safe-promote")
			?.steps.find((step) => step.id === "capture-remote");
		expect(templateCaptureStep).toMatchObject({
			operation: "ops.templates.registry-sync",
			input: [
				{
					parameter: "template_id",
					source: { kind: "playbook-input", name: "template_id" },
				},
			],
		});
		expect(templatePromoteStep?.input).toContainEqual({
			parameter: "expected_remote_hash",
			source: {
				kind: "step-output",
				stepId: "capture-remote",
				path: "templates.0.hash",
			},
		});
		const scheduleStep = emailOperationsSpec.playbooks
			.find((playbook) => playbook.id === "campaign.safe-schedule")
			?.steps.find((step) => step.id === "schedule");
		expect(scheduleStep?.input).toContainEqual({
			parameter: "expected_updated_at",
			source: {
				kind: "step-output",
				stepId: "preflight",
				path: "campaignUpdatedAt",
			},
		});
		const startStep = campaignSafeStartPlaybook.steps.find(
			(step) => step.id === "start",
		);
		expect(startStep?.input).toContainEqual({
			parameter: "expected_updated_at",
			source: {
				kind: "step-output",
				stepId: "preflight",
				path: "campaignUpdatedAt",
			},
		});
		const abTestRunStep = emailOperationsSpec.playbooks
			.find((playbook) => playbook.id === "abtest.safe-run")
			?.steps.find((step) => step.id === "run");
		expect(abTestRunStep?.input).toEqual(
			expect.arrayContaining([
				{
					parameter: "expected_status",
					source: {
						kind: "step-output",
						stepId: "inspect",
						path: "test.status",
					},
				},
				{
					parameter: "expected_updated_at",
					source: {
						kind: "step-output",
						stepId: "inspect",
						path: "test.updatedAt",
					},
				},
			]),
		);

		expect(() =>
			defineOperationPlaybook({
				...campaignSafeStartPlaybook,
				steps: [
					{
						...campaignSafeStartPlaybook.steps[0],
						dependsOn: ["later"],
					},
				],
			}),
		).toThrow("depends on unavailable prior step later");

		expect(() =>
			defineEmailOperationsSpec({
				...emailOperationsSpec,
				playbooks: [
					{
						...campaignSafeStartPlaybook,
						steps: campaignSafeStartPlaybook.steps.map((step) =>
							step.id === "start"
								? { ...step, approval: "none" as const }
								: step,
						) as unknown as typeof campaignSafeStartPlaybook.steps,
					},
				],
			}),
		).toThrow("must require human approval");
	});

	test("keeps runtime metadata aligned while returning detached projections", () => {
		expect(() =>
			assertRuntimeOperationProjection(campaignGetOperationSpec, {
				id: campaignGetOperationSpec.id,
				title: campaignGetOperationSpec.title,
				description: campaignGetOperationSpec.description,
				mcpName: campaignGetOperationSpec.projection.mcpName,
				safety: {
					readOnlyHint: true,
					destructiveHint: false,
					idempotentHint: true,
					openWorldHint: true,
				},
			}),
		).not.toThrow();
		expect(() =>
			assertRuntimeOperationProjection(campaignGetOperationSpec, {
				id: campaignGetOperationSpec.id,
				title: "Drifted",
				description: campaignGetOperationSpec.description,
				mcpName: campaignGetOperationSpec.projection.mcpName,
				safety: {
					readOnlyHint: true,
					destructiveHint: false,
					idempotentHint: true,
					openWorldHint: true,
				},
			}),
		).toThrow("title drifted");

		const scheduleRetry = campaignScheduleOperationSpec.retry;
		if (scheduleRetry.kind !== "reconcile") {
			throw new Error("campaigns.schedule must retry through reconciliation");
		}
		expect(() =>
			assertRuntimeOperationProjection(
				{
					...campaignScheduleOperationSpec,
					retry: { ...scheduleRetry, idempotent: false },
				},
				{
					id: campaignScheduleOperationSpec.id,
					title: campaignScheduleOperationSpec.title,
					description: campaignScheduleOperationSpec.description,
					mcpName: campaignScheduleOperationSpec.projection.mcpName,
					safety: {
						readOnlyHint: false,
						destructiveHint: true,
						idempotentHint: false,
						openWorldHint: true,
					},
				},
			),
		).not.toThrow();

		const projected = projectOperationSpec(
			subscriberBlocklistOperationSpec,
		);
		expect(projected).toEqual(subscriberBlocklistOperationSpec);
		expect(projected).not.toBe(subscriberBlocklistOperationSpec);
	});

	test("keeps runtime bridges experimental and rejects normalized contract drift", () => {
		expect(runtimeOperationContractIds).toHaveLength(0);
		expect(bridgedOperationSpecsById).toEqual({});
		expect(runtimeOperationContractIds).toHaveLength(0);
		const standalone = emailOperationsSpec.operations.find(
			(op) => op.id === "abtest.list",
		);
		expect(standalone?.contract.input.source).toBe("typescript");
		expect(standalone?.contract.output.source).toBe("typescript");
		expect(standalone?.stability).toBe("stable");
	});
});
