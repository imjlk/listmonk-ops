import { defineOperationSpec } from "../operation";
import {
	campaignReviewInputContract,
	campaignReviewOutputContract,
	opsHealthInputContract,
	opsHealthOutputContract,
	segmentDriftInputContract,
	segmentDriftOutputContract,
	dailyDigestInputContract,
	dailyDigestOutputContract,
	deliverabilityGuardInputContract,
	deliverabilityGuardOutputContract,
	subscriberHygieneInputContract,
	subscriberHygieneOutputContract,
	templateRegistrySyncInputContract,
	templateRegistrySyncOutputContract,
	templateRegistryHistoryOutputContract,
	templateIdInputContract,
	templateRollbackInputContract,
	templateRollbackOutputContract,
	templatePromoteInputContract,
	templatePromoteOutputContract,
} from "../contract-schemas";

export const opsSegmentDriftOperationSpec = defineOperationSpec({
	id: "ops.segments.drift",
	resource: "audience",
	verb: "drift",
	title: "Detect segment drift",
	description: "Snapshot list sizes and detect subscriber-count drift",
	contract: {
		input: segmentDriftInputContract,
		output: segmentDriftOutputContract,
	},
	effects: [
		{
			kind: "maintenance",
			resource: "audience",
			action: "recover",
			destructive: false,
			preview: false,
		},
	],
	policy: { confirmation: "never", audit: "required", dryRun: false },
	retry: {
		kind: "conditional",
		cases: [
			{
				when: "sample_key is provided",
				semantics: {
					kind: "reconcile",
					reconcileWith: "ops.segments.drift",
					idempotent: true,
					reason:
						"A completed keyed sample replays from the store: an exactly identical retry (same scope, list set, and drift settings) returns the originally committed measurement — comparisons and alerts included — for as long as that measurement remains retained, while reusing the key with a different request is an explicit conflict.",
				},
			},
			{
				when: "sample_key is absent",
				semantics: {
					kind: "unsafe",
					reason:
						"An unkeyed snapshot appends a point-in-time count, so an ambiguous retry captures a new sample that double-weights the period.",
				},
			},
		],
		reason:
			"Retry safety depends on whether the caller supplies the sampling period key.",
	},
	agent: {
		useWhen: ["Subscriber list sizes must be monitored for unexpected drift."],
		avoidWhen: ["No subscriber lists exist to monitor."],
		prerequisites: ["lists.list"],
		verifyWith: ["lists.list"],
		related: [],
		retryGuidance:
			"For an unkeyed run, verify the prior snapshot was committed before re-running; an ambiguous retry appends a fresh sample that double-weights the period. For a keyed run, re-run with the same sample_key: the retry replaces that period's snapshot instead of appending a duplicate sample.",
	},
	projection: {
		mcpName: "listmonk_ops_segment_drift",
		openWorld: true,
		graph: {
			descriptorNode:
				"packages/operations/src/specs/standalone-specs/ops-specs.ts#opsSegmentDriftOperationSpec:variable",
			bindingNode:
				"packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsSegmentDriftOperationSpec:function",
			runtimeDefinitionNode:
				"packages/automation/src/ops-operations.ts#segmentDriftOperation:variable",
			invokerNode:
				"packages/automation/src/ops-operations.ts#invokeSegmentDriftOperation:function",
			executorNode:
				"packages/automation/src/ops-operations.ts#executeSegmentDriftOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export const opsDailyDigestOperationSpec = defineOperationSpec({
	id: "ops.digest.daily",
	resource: "control",
	verb: "daily",
	title: "Generate daily operations digest",
	description:
		"Generate a metrics and deliverability summary for an operations window",
	contract: {
		input: dailyDigestInputContract,
		output: dailyDigestOutputContract,
	},
	effects: [{ kind: "read", resource: "control" }],
	policy: { confirmation: "never", audit: "optional", dryRun: false },
	retry: {
		kind: "safe",
		reason:
			"The digest is a read-only summary; re-running produces an equivalent snapshot.",
	},
	agent: {
		useWhen: ["An operations digest must be generated for a time window."],
		avoidWhen: ["The time window has no campaign or subscriber activity."],
		prerequisites: [],
		verifyWith: [],
		related: [
			"ops.campaign.deliverability-guard",
			"ops.segments.drift",
		],
		retryGuidance: "Retry is safe; the digest is read-only.",
	},
	projection: {
		mcpName: "listmonk_ops_daily_digest",
		openWorld: true,
		graph: {
			descriptorNode:
				"packages/operations/src/specs/standalone-specs/ops-specs.ts#opsDailyDigestOperationSpec:variable",
			bindingNode:
				"packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsDailyDigestOperationSpec:function",
			runtimeDefinitionNode:
				"packages/automation/src/ops-operations.ts#dailyDigestOperation:variable",
			invokerNode:
				"packages/automation/src/ops-operations.ts#invokeDailyDigestOperation:function",
			executorNode:
				"packages/automation/src/ops-operations.ts#executeDailyDigestOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export const opsDeliverabilityGuardOperationSpec = defineOperationSpec({
	id: "ops.campaign.deliverability-guard",
	resource: "campaign",
	verb: "deliverability-guard",
	title: "Evaluate deliverability guard",
	description: "Evaluate campaign deliverability metrics and optionally pause a breached campaign",
	contract: {
		input: deliverabilityGuardInputContract,
		output: deliverabilityGuardOutputContract,
	},
	effects: [
		{ kind: "read", resource: "campaign" },
		{ kind: "write", resource: "campaign", reversible: false },
	],
	policy: { confirmation: "required", audit: "required", dryRun: false },
	retry: {
		kind: "safe",
		reason: "Re-evaluating the same metrics converges on the same result; pause is only applied once.",
	},
	agent: {
		useWhen: [
			"Campaign deliverability metrics must be evaluated against thresholds.",
		],
		avoidWhen: ["The campaign has not started sending yet."],
		prerequisites: [],
		verifyWith: ["campaigns.get"],
		related: ["ops.digest.daily"],
		retryGuidance: "Retry is safe; the guard re-reads current metrics.",
	},
	projection: {
		mcpName: "listmonk_ops_deliverability_guard",
		openWorld: true,
		graph: {
			descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsDeliverabilityGuardOperationSpec:variable",
			bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsDeliverabilityGuardOperationSpec:function",
			runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#deliverabilityGuardOperation:variable",
			invokerNode: "packages/automation/src/ops-operations.ts#invokeDeliverabilityGuardOperation:function",
			executorNode: "packages/automation/src/ops-operations.ts#executeDeliverabilityGuardOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export const opsSubscriberHygieneOperationSpec = defineOperationSpec({
	id: "ops.subscribers.hygiene",
	resource: "subscriber",
	verb: "hygiene",
	title: "Run subscriber hygiene",
	description:
		"Preview or apply the winback or sunset workflow for enabled subscribers whose profile updated_at is older than inactivity_days and who still hold a list membership Listmonk would deliver to. Listmonk advances updated_at on profile edits and blocklisting, not on sends, opens, or clicks, so this selects unmodified profiles rather than disengaged readers. A sunset blocklist is irreversible for list subscriptions: every membership becomes unsubscribed and unblocklisting does not restore them.",
	contract: {
		input: subscriberHygieneInputContract,
		output: subscriberHygieneOutputContract,
	},
	effects: [
		{ kind: "write", resource: "subscriber", reversible: true, preview: true },
		{
			kind: "suppression",
			resource: "subscriber",
			scope: "audience",
			reversible: false,
			preview: true,
		},
	],
	policy: { confirmation: "required", audit: "required", dryRun: true },
	retry: {
		kind: "conditional",
		cases: [
			{
				when: "dry_run is true",
				semantics: {
					kind: "safe",
					reason:
						"The preview only reads and reports candidates — with their per-subscriber updated_at observations — and mutates nothing.",
				},
			},
			{
				when: "dry_run is false and subscriber_guards covers exactly the echoed subscriber_ids",
				semantics: {
					kind: "reconcile",
					reconcileWith: "subscribers.list",
					idempotent: false,
					reason:
						"The run processes exactly the echoed set, its mutations are idempotent adds, and the raw updated_at generation guard plus a structural membership check provide the per-subscriber completion signal: Listmonk advances updated_at when it blocklists and on profile edits, so a sequential guarded retry skips everyone the first attempt blocklisted and everyone whose profile changed externally, while a list add — which leaves updated_at unchanged — is skipped when the re-read record already shows the target membership, and untouched members of the echoed set still run. Listmonk offers no conditional mutation and membership changes do not move updated_at, so the guard is a check-then-act read: a change landing between the subscriber listing and the mutation can still slip through, and a partially applied subscriber (list add landed, blocklist failed) is reported in failedSubscribers and recovers on a guarded retry or a fresh dry run, where the already-present membership is skipped structurally. Verify with subscribers.list afterwards.",
				},
			},
			{
				when: "dry_run is false without subscriber_guards",
				semantics: {
					kind: "unsafe",
					reason:
						"Without the per-subscriber generation guard a subscriber that re-enters eligibility — for example unblocked and inactive again — is re-selected by the identical echoed request and receives a new effect.",
				},
			},
		],
		reason:
			"Retry safety depends on the dry run and on echoing the per-subscriber updated_at generation alongside the candidate set.",
	},
	agent: {
		useWhen: [
			"Subscribers whose Listmonk profile has not been modified for a period, and who can still receive mail, must be identified for winback or sunset workflows.",
		],
		avoidWhen: [
			"Selection must reflect engagement: updated_at does not move on sends, opens, or clicks, so an engaged reader with an untouched profile is selected.",
			"The sunset must stay reversible: blocklisting marks every list membership unsubscribed and unblocklisting does not restore them.",
		],
		prerequisites: ["subscribers.list", "lists.list"],
		verifyWith: ["subscribers.list"],
		related: [],
		retryGuidance:
			"Run dry_run first, then echo the reported subscriber_ids paired in order with the result's subscriberUpdatedAt observations as subscriber_guards — a guarded destructive retry skips subscribers whose raw updated_at moved (its own first attempt's blocklist advances it, and so does any external profile edit) while untouched members still run, and an already-present target membership is skipped because a list add does not move updated_at; check failedSubscribers, recover a partially applied subscriber with a guarded retry or a fresh dry run, and because Listmonk has no conditional mutation, verify with subscribers.list after a guarded run; without the guards, a re-eligible subscriber receives a new effect.",
	},
	projection: {
		mcpName: "listmonk_ops_subscriber_hygiene",
		openWorld: true,
		graph: {
			descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsSubscriberHygieneOperationSpec:variable",
			bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsSubscriberHygieneOperationSpec:function",
			runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#subscriberHygieneOperation:variable",
			invokerNode: "packages/automation/src/ops-operations.ts#invokeSubscriberHygieneOperation:function",
			executorNode: "packages/automation/src/ops-operations.ts#executeSubscriberHygieneOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export const opsTemplateRegistrySyncOperationSpec = defineOperationSpec({
	id: "ops.templates.registry-sync",
	resource: "template",
	verb: "registry-sync",
	title: "Sync template registry",
	description: "Capture Listmonk templates in the local version registry",
	contract: {
		input: templateRegistrySyncInputContract,
		output: templateRegistrySyncOutputContract,
	},
	effects: [{ kind: "write", resource: "template", reversible: true }],
	policy: { confirmation: "never", audit: "required", dryRun: false },
	retry: {
		kind: "safe",
		reason: "Re-syncing captures the same templates; no duplicate versions are created for unchanged content.",
	},
	agent: {
		useWhen: [
			"Listmonk templates must be captured into the local version registry.",
		],
		avoidWhen: ["No templates have changed since the last sync."],
		prerequisites: ["templates.list"],
		verifyWith: ["ops.templates.registry-history"],
		related: [
			"ops.templates.registry-promote",
			"ops.templates.registry-rollback",
		],
		retryGuidance: "Retry is safe; unchanged templates are skipped.",
	},
	projection: {
		mcpName: "listmonk_ops_template_registry_sync",
		openWorld: true,
		graph: {
			descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsTemplateRegistrySyncOperationSpec:variable",
			bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsTemplateRegistrySyncOperationSpec:function",
			runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#templateRegistrySyncOperation:variable",
			invokerNode: "packages/automation/src/ops-operations.ts#invokeTemplateRegistrySyncOperation:function",
			executorNode: "packages/automation/src/ops-operations.ts#executeTemplateRegistrySyncOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export const opsTemplateRegistryHistoryOperationSpec = defineOperationSpec({
	id: "ops.templates.registry-history",
	resource: "template",
	verb: "registry-history",
	title: "Show template version history",
	description:
		"Show stored template versions and each capture's rollback predecessor",
	contract: {
		input: templateIdInputContract,
		output: templateRegistryHistoryOutputContract,
	},
	effects: [{ kind: "read", resource: "template" }],
	policy: { confirmation: "never", audit: "optional", dryRun: false },
	retry: {
		kind: "safe",
		reason: "The operation only reads the local version registry.",
	},
	agent: {
		useWhen: ["A template's stored version history must be inspected."],
		avoidWhen: ["The template has not been synced into the registry."],
		prerequisites: ["ops.templates.registry-sync"],
		verifyWith: [],
		related: [
			"ops.templates.registry-promote",
			"ops.templates.registry-rollback",
		],
		retryGuidance:
			"Use a version's previousVersionId as to_version_id when pinning rollback; older versions without a link use the previous entry in capture order. Retry transient read failures with bounded backoff.",
	},
	projection: {
		mcpName: "listmonk_ops_template_registry_history",
		openWorld: false,
		graph: {
			descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsTemplateRegistryHistoryOperationSpec:variable",
			bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsTemplateRegistryHistoryOperationSpec:function",
			runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#templateRegistryHistoryOperation:variable",
			invokerNode: "packages/automation/src/ops-operations.ts#invokeTemplateRegistryHistoryOperation:function",
			executorNode: "packages/automation/src/ops-operations.ts#executeTemplateRegistryHistoryOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export const opsTemplateRegistryPromoteOperationSpec = defineOperationSpec({
	id: "ops.templates.registry-promote",
	resource: "template",
	verb: "registry-promote",
	title: "Promote template version",
	description: "Promote a stored template version back to Listmonk",
	contract: {
		input: templatePromoteInputContract,
		output: templatePromoteOutputContract,
	},
	effects: [{ kind: "write", resource: "template", reversible: false }],
	policy: { confirmation: "required", audit: "required", dryRun: false },
	retry: {
		kind: "conditional",
		cases: [
			{
				when: "expected_remote_hash is present and force is not set",
				semantics: {
					kind: "reconcile",
					reconcileWith: "templates.get",
					idempotent: false,
					reason:
						"The hash pin conflicts on any remote change — another operator promoting a different version between the attempt and the retry included — before the update is re-issued. A retry therefore either lands the same content, is a documented no-op when the target version already matches the remote template (`promoted: false`, no write and no head-revision advance), or conflicts when the promotion changed the remote hash — that conflict is the reconciliation signal. The check stays best-effort because Listmonk offers no conditional update. A separate restore guard rejects a target without body_source when the live template has one, even when force is set, because Listmonk retains the live source.",
				},
			},
			{
				when: "expected_remote_hash is absent or force is set",
				semantics: {
					kind: "unsafe",
					reason:
						"An unpinned or forced retry re-issues the last-write-wins update unconditionally and can overwrite an intervening promotion of a different version. A target without body_source is still rejected before writing when the live template has one, even with force, because Listmonk retains the live source.",
				},
			},
		],
		reason:
			"Retry safety depends on pinning the observed remote template hash; Listmonk updates are last-write-wins. Promotion also fails closed, even with force, when the target lacks body_source but the live template has one.",
	},
	agent: {
		useWhen: [
			"A previously captured template version must be restored to Listmonk.",
		],
		avoidWhen: [
			"The target version is already the active remote template.",
			"The target version lacks body_source while the live template has one; Listmonk retains the live source and the executor rejects this restore, even with force.",
		],
		prerequisites: ["ops.templates.registry-history"],
		verifyWith: ["templates.get"],
		related: ["ops.templates.registry-sync", "ops.templates.registry-rollback"],
		retryGuidance:
			"Echo the observed remote template hash as expected_remote_hash — ops.templates.registry-sync's per-template hash output carries it for the current remote content, and registry-history exposes the stored snapshot hashes — so an ambiguous retry conflicts on any intervening remote change — another promotion included — instead of overwriting it; an already-current target is a documented `promoted: false` no-op that issues no write, while a promotion that changed the remote hash conflicts on its own echo — on conflict reconcile with templates.get and ops.templates.registry-history before deciding; without the pin (or with force), inspect templates.get first. Promotion fails closed before writing if the target lacks body_source but the live template has one; force does not bypass this because Listmonk retains the live source.",
	},
	projection: {
		mcpName: "listmonk_ops_template_registry_promote",
		openWorld: true,
		graph: {
			descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsTemplateRegistryPromoteOperationSpec:variable",
			bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsTemplateRegistryPromoteOperationSpec:function",
			runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#templateRegistryPromoteOperation:variable",
			invokerNode: "packages/automation/src/ops-operations.ts#invokeTemplateRegistryPromoteOperation:function",
			executorNode: "packages/automation/src/ops-operations.ts#executeTemplateRegistryPromoteOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export const opsTemplateRegistryRollbackOperationSpec = defineOperationSpec({
	id: "ops.templates.registry-rollback",
	resource: "template",
	verb: "registry-rollback",
	title: "Rollback template version",
	description:
		"Rollback a Listmonk template to the version that preceded its live version",
	contract: {
		input: templateRollbackInputContract,
		output: templateRollbackOutputContract,
	},
	effects: [{ kind: "write", resource: "template", reversible: false }],
	policy: { confirmation: "required", audit: "required", dryRun: false },
	retry: {
		kind: "conditional",
		cases: [
			{
				when: "from_version_id, to_version_id, expected_head_revision, and expected_remote_hash are all present",
				semantics: {
					kind: "reconcile",
					reconcileWith: "templates.get",
					idempotent: false,
					reason:
						"Inside the store lock the head-revision pin conflicts on any registry transition — including an A → B → A cycle that restores the version id — the source pin conflicts when the active version moved, and the target pin makes an already-applied rollback a documented no-op for a freshly observed pin set. A successful rollback advances the head revision and changes the remote hash, so a retry echoing the original pins always conflicts after its own success; that conflict is the reconciliation signal — an already-applied rollback shows up in registry-history with the target active. The remote hash pin stays best-effort: Listmonk offers no conditional update, so an external writer can still interleave between the hash check and the write. The executor rejects a target without body_source when the live template has one because Listmonk retains the live source.",
				},
			},
			{
				when: "any pin is absent",
				semantics: {
					kind: "unsafe",
					reason:
						"Without the full pin set an ABA transition or out-of-registry drift is indistinguishable, and a repeat may roll a different version than the caller reviewed. A target without body_source is still rejected before writing when the live template has one because Listmonk retains the live source.",
				},
			},
		],
		reason:
			"Retry safety depends on whether the caller pins the observed registry head, target, and remote hash; even fully pinned retries re-issue a last-write-wins remote update. Rollback also fails closed when the target lacks body_source but the live template has one.",
	},
	agent: {
		useWhen: [
			"A template must be reverted to the stored version that was active before its latest captured edit.",
		],
		avoidWhen: [
			"No previous version exists in the registry.",
			"The rollback target lacks body_source while the live template has one; Listmonk retains the live source and the executor rejects this restore.",
		],
		prerequisites: ["ops.templates.registry-history"],
		verifyWith: ["templates.get"],
		related: ["ops.templates.registry-sync", "ops.templates.registry-promote"],
		retryGuidance:
			"Pin the full set — from_version_id (observed active), to_version_id (the resolved live version's recorded predecessor, or its prior capture for older versions without a link), expected_head_revision, and expected_remote_hash — so an ambiguous retry conflicts on any intervening registry change (an A → B → A cycle included) or is a documented no-op for a freshly observed pin set; when live content has drifted outside the registry, the explicit target authorizes overwriting it relative to the active version. A successful rollback advances the head revision, so a retry echoing the original pins conflicts even after its own success — on that conflict reconcile with ops.templates.registry-history and templates.get, where an already-applied rollback shows the target active; with any pin missing, do the same inspection before retrying. Rollback fails closed before writing if the target lacks body_source but the live template has one; no override is available because Listmonk retains the live source.",
	},
	projection: {
		mcpName: "listmonk_ops_template_registry_rollback",
		openWorld: true,
		graph: {
			descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsTemplateRegistryRollbackOperationSpec:variable",
			bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsTemplateRegistryRollbackOperationSpec:function",
			runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#templateRegistryRollbackOperation:variable",
			invokerNode: "packages/automation/src/ops-operations.ts#invokeTemplateRegistryRollbackOperation:function",
			executorNode: "packages/automation/src/ops-operations.ts#executeTemplateRegistryRollbackOperation:function",
		},
	},
	stability: "stable",
	since: "0.9.0",
});

export function bindOpsSegmentDriftOperationSpec(): typeof opsSegmentDriftOperationSpec {
	return opsSegmentDriftOperationSpec;
}

export function bindOpsDailyDigestOperationSpec(): typeof opsDailyDigestOperationSpec {
	return opsDailyDigestOperationSpec;
}

export function bindOpsDeliverabilityGuardOperationSpec(): typeof opsDeliverabilityGuardOperationSpec {
	return opsDeliverabilityGuardOperationSpec;
}

export function bindOpsSubscriberHygieneOperationSpec(): typeof opsSubscriberHygieneOperationSpec {
	return opsSubscriberHygieneOperationSpec;
}

export function bindOpsTemplateRegistrySyncOperationSpec(): typeof opsTemplateRegistrySyncOperationSpec {
	return opsTemplateRegistrySyncOperationSpec;
}

export function bindOpsTemplateRegistryHistoryOperationSpec(): typeof opsTemplateRegistryHistoryOperationSpec {
	return opsTemplateRegistryHistoryOperationSpec;
}

export function bindOpsTemplateRegistryPromoteOperationSpec(): typeof opsTemplateRegistryPromoteOperationSpec {
	return opsTemplateRegistryPromoteOperationSpec;
}

export function bindOpsTemplateRegistryRollbackOperationSpec(): typeof opsTemplateRegistryRollbackOperationSpec {
	return opsTemplateRegistryRollbackOperationSpec;
}

export const opsCampaignReviewOperationSpec = defineOperationSpec({
 id: "ops.campaign.review", resource: "campaign", verb: "review",
 title: "Build campaign review package",
 description: "Collect bounded read-only campaign evidence, rendered preview and preflight; compare an earlier snapshot. Never approves, sends or schedules. Like ops.campaign.preflight and campaigns.preview, rendering the preview lets Listmonk upsert tracked links it has not cached into its links table (idempotent; skipped when privacy.disable_tracking is on).",
 contract: { input: campaignReviewInputContract, output: campaignReviewOutputContract },
 effects: [{ kind: "read", resource: "campaign" }, { kind: "read", resource: "list" }, { kind: "read", resource: "template" }],
 policy: { confirmation: "never", audit: "optional", dryRun: false },
 retry: { kind: "safe", reason: "Evidence can be collected again; observations may change. While rendering the preview, Listmonk may upsert tracked links it has not cached into its links table; that upsert is idempotent and skipped when privacy.disable_tracking is on." },
 agent: {
  useWhen: ["A human needs campaign content, audience estimates, preflight and changes in one review package."],
  avoidWhen: ["Atomic approval or a recipient-exact send guarantee is required."],
  prerequisites: ["campaigns.get"], verifyWith: ["ops.campaign.preflight"], related: ["campaigns.preview"],
  retryGuidance: "Retry reads safely. Re-review changes before separately approved delivery; expected_updated_at is not an atomic lock.",
 },
 projection: { mcpName: "listmonk_ops_campaign_review", openWorld: true, graph: {
  descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsCampaignReviewOperationSpec:variable",
  bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsCampaignReviewOperationSpec:function",
  runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#campaignReviewOperation:variable",
  invokerNode: "packages/automation/src/ops-operations.ts#invokeCampaignReviewOperation:function",
  executorNode: "packages/automation/src/ops-operations.ts#executeCampaignReviewOperation:function",
 } }, stability: "experimental", since: "0.21.0",
});
export function bindOpsCampaignReviewOperationSpec(): typeof opsCampaignReviewOperationSpec {
	return opsCampaignReviewOperationSpec;
}

export const opsHealthOperationSpec = defineOperationSpec({
	id: "ops.health",
	resource: "control",
	verb: "health",
	title: "Inspect consolidated operations health",
	description: "Inspect bounded file or read-only Postgres sequence and webhook evidence without recovery or remote mutations",
	contract: { input: opsHealthInputContract, output: opsHealthOutputContract },
	effects: [{ kind: "read", resource: "control" }],
	policy: { confirmation: "never", audit: "optional", dryRun: false },
	retry: {
		kind: "safe",
		reason: "Read-only file or Postgres evidence can be inspected again; state and observation clock may change.",
	},
	agent: {
		useWhen: [
			"A bounded sequence/webhook action-needed report is required without recovery or sending.",
		],
		avoidWhen: [
			"Actual SMTP/provider readiness or atomic delivery approval is needed.",
			"The Postgres schema must be created or migrated: health only reads it and reports missing or outdated schemas as unknown.",
		],
		prerequisites: [],
		verifyWith: [],
		related: ["sequences.status", "webhooks.runtime.status"],
		retryGuidance: "Read-only retries are safe; use at for a fixed observation clock. Truncation and unknown evidence never pass the check.",
	},
	projection: {
		mcpName: "listmonk_ops_health",
		openWorld: false,
		graph: {
			descriptorNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#opsHealthOperationSpec:variable",
			bindingNode: "packages/operations/src/specs/standalone-specs/ops-specs.ts#bindOpsHealthOperationSpec:function",
			runtimeDefinitionNode: "packages/automation/src/ops-operations.ts#opsHealthOperation:variable",
			invokerNode: "packages/automation/src/ops-operations.ts#invokeOpsHealthOperation:function",
			executorNode: "packages/automation/src/ops-operations.ts#executeOpsHealthOperation:function",
		},
	},
	stability: "experimental",
	since: "0.21.0",
});
export function bindOpsHealthOperationSpec(): typeof opsHealthOperationSpec {
	return opsHealthOperationSpec;
}
