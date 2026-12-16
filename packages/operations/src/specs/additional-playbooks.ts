import { abTestGetOperationSpec, abTestRunOperationSpec } from "./core-reads";
import {
	opsTemplateRegistrySyncOperationSpec,
	opsTemplateRegistryHistoryOperationSpec,
	opsTemplateRegistryPromoteOperationSpec,
	templatesGetOperationSpec,
} from "./core-reads";
import {
	templatesCheckOperationSpec,
	templatesReconcileOperationSpec,
	templatesResolveOperationSpec,
} from "./standalone-specs/template-specs";
import {
	campaignGetOperationSpec,
	campaignScheduleOperationSpec,
} from "./pilot";
import { campaignPreflightOperationSpec } from "./high-risk";
import { opsDeliverabilityGuardOperationSpec } from "./standalone-specs/ops-specs";
import {
	deliverabilityDnsCheckOperationSpec,
	providerStatusOperationSpec,
	providerTestOperationSpec,
} from "./providers";
import {
	webhookDeliveryListOperationSpec,
	webhookPruneOperationSpec,
} from "./webhooks";
import { defineOperationPlaybook } from "./playbook";

export const campaignSafeSchedulePlaybook = defineOperationPlaybook({
	id: "campaign.safe-schedule",
	title: "Safely schedule a campaign",
	goal:
		"Inspect and preflight a reviewed campaign, obtain human approval, schedule delivery, and verify the resulting state.",
	inputs: [
		{
			name: "campaign_id",
			type: "number",
			required: true,
			description: "Listmonk campaign ID to schedule",
		},
		{
			name: "send_at",
			type: "string",
			required: true,
			description: "Future delivery timestamp",
		},
	],
	steps: [
		{
			id: "inspect",
			operation: campaignGetOperationSpec.id,
			approval: "none",
			description: "Inspect the campaign and its current status.",
			dependsOn: [],
			input: [
				{
					parameter: "id",
					source: { kind: "playbook-input", name: "campaign_id" },
				},
			],
		},
		{
			id: "preflight",
			operation: campaignPreflightOperationSpec.id,
			approval: "none",
			description: "Run pre-send checks against the final campaign.",
			dependsOn: ["inspect"],
			input: [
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
			],
			resultGuard: {
				path: "summary.fail",
				operator: "equals",
				expected: 0,
				onFailure: "stop",
				message: "Do not schedule while any preflight check fails.",
			},
		},
		{
			id: "schedule",
			operation: campaignScheduleOperationSpec.id,
			approval: "human",
			description: "Schedule bulk delivery after explicit human confirmation.",
			dependsOn: ["preflight"],
			input: [
				{
					parameter: "id",
					source: { kind: "playbook-input", name: "campaign_id" },
				},
				{
					parameter: "send_at",
					source: { kind: "playbook-input", name: "send_at" },
				},
				{
					parameter: "expected_updated_at",
					source: {
						kind: "step-output",
						stepId: "preflight",
						path: "campaignUpdatedAt",
					},
				},
			],
		},
		{
			id: "verify",
			operation: campaignGetOperationSpec.id,
			approval: "none",
			description: "Verify the campaign entered the scheduled state.",
			dependsOn: ["schedule"],
			input: [
				{
					parameter: "id",
					source: {
						kind: "step-output",
						stepId: "schedule",
						path: "id",
					},
				},
			],
			resultGuard: {
				path: "status",
				operator: "equals",
				expected: "scheduled",
				onFailure: "stop",
				message: "Stop and reconcile if scheduling cannot be verified.",
			},
		},
	],
	recoveryOperation: campaignGetOperationSpec.id,
});

export const templateSafePromotePlaybook = defineOperationPlaybook({
	id: "template.safe-promote",
	title: "Safely promote a template version",
	goal:
		"Inspect remote and stored template state, obtain human approval, promote an expected version, and verify the result.",
	inputs: [
		{
			name: "template_id",
			type: "number",
			required: true,
			description: "Listmonk template ID",
		},
		{
			name: "version_id",
			type: "string",
			required: true,
			description: "Stored registry version ID to promote",
		},
	],
	steps: [
		{
			id: "capture-remote",
			operation:
				opsTemplateRegistrySyncOperationSpec.id,
			approval: "none",
			description:
				"Capture the current Listmonk template and its canonical content hash.",
			dependsOn: [],
			input: [
				{
					parameter: "template_id",
					source: { kind: "playbook-input", name: "template_id" },
				},
			],
			resultGuard: {
				path: "errors.length",
				operator: "equals",
				expected: 0,
				onFailure: "stop",
				message: "Do not promote when the remote template capture fails.",
			},
		},
		{
			id: "inspect-history",
			operation:
				opsTemplateRegistryHistoryOperationSpec.id,
			approval: "none",
			description: "Inspect stored template versions.",
			dependsOn: ["capture-remote"],
			input: [
				{
					parameter: "template_id",
					source: { kind: "playbook-input", name: "template_id" },
				},
			],
		},
		{
			id: "promote",
			operation:
				opsTemplateRegistryPromoteOperationSpec.id,
			approval: "human",
			description: "Promote the selected version after explicit approval.",
			dependsOn: ["inspect-history"],
			input: [
				{
					parameter: "template_id",
					source: { kind: "playbook-input", name: "template_id" },
				},
				{
					parameter: "version_id",
					source: { kind: "playbook-input", name: "version_id" },
				},
				{
					parameter: "expected_remote_hash",
					source: {
						kind: "step-output",
						stepId: "capture-remote",
						path: "templates.0.hash",
					},
				},
			],
		},
		{
			id: "verify",
			operation: templatesGetOperationSpec.id,
			approval: "none",
			description: "Re-read the remote template after promotion.",
			dependsOn: ["promote"],
			input: [
				{
					parameter: "id",
					source: { kind: "playbook-input", name: "template_id" },
				},
			],
		},
	],
	recoveryOperation: templatesGetOperationSpec.id,
});

export const abTestSafeRunPlaybook = defineOperationPlaybook({
	id: "abtest.safe-run",
	title: "Safely advance one A/B test",
	goal:
		"Inspect an experiment, obtain human approval for its next lifecycle action, execute one step, and re-read persisted state.",
	inputs: [
		{
			name: "test_id",
			type: "string",
			required: true,
			description: "Persisted A/B test ID",
		},
	],
	steps: [
		{
			id: "inspect",
			operation: abTestGetOperationSpec.id,
			approval: "none",
			description: "Inspect current experiment status and gates.",
			dependsOn: [],
			input: [
				{
					parameter: "test_id",
					source: { kind: "playbook-input", name: "test_id" },
				},
			],
		},
		{
			id: "run",
			operation: abTestRunOperationSpec.id,
			approval: "human",
			description:
				"Advance exactly one lifecycle step after explicit approval.",
			dependsOn: ["inspect"],
			input: [
				{
					parameter: "test_id",
					source: { kind: "playbook-input", name: "test_id" },
				},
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
			],
		},
		{
			id: "verify",
			operation: abTestGetOperationSpec.id,
			approval: "none",
			description: "Read persisted experiment state after the action.",
			dependsOn: ["run"],
			input: [
				{
					parameter: "test_id",
					source: { kind: "playbook-input", name: "test_id" },
				},
			],
		},
	],
	recoveryOperation: abTestGetOperationSpec.id,
});

export const campaignDeliverabilityGuardPlaybook = defineOperationPlaybook({
	id: "campaign.deliverability-guard",
	title: "Guard campaign deliverability",
	goal:
		"Inspect a live campaign, evaluate deliverability metrics, pause on bounce breach and optionally on mature engagement breach, and verify the resulting state.",
	inputs: [
		{
			name: "campaign_id",
			type: "number",
			required: true,
			description: "Listmonk campaign ID to guard",
		},
		{
			name: "pause_on_engagement_breach",
			type: "boolean",
			required: true,
			description: "Explicitly allow pausing for open/click breaches after the observation gates; false pauses only for bounce breaches",
		},
	],
	steps: [
		{
			id: "inspect",
			operation: campaignGetOperationSpec.id,
			approval: "none",
			description: "Inspect the campaign and its current status.",
			dependsOn: [],
			input: [
				{
					parameter: "id",
					source: { kind: "playbook-input", name: "campaign_id" },
				},
			],
			resultGuard: {
				path: "status",
				operator: "equals",
				expected: "running",
				onFailure: "stop",
				message: "Only guard campaigns that are currently running.",
			},
		},
		{
			id: "evaluate",
			operation: opsDeliverabilityGuardOperationSpec.id,
			approval: "human",
			description:
				"Evaluate deliverability metrics and pause for bounce breaches or approved mature engagement breaches.",
			dependsOn: ["inspect"],
			input: [
				{
					parameter: "campaign_id",
					source: { kind: "playbook-input", name: "campaign_id" },
				},
				{
					parameter: "pause_on_breach",
					source: { kind: "literal", value: true },
				},
				{
					parameter: "pause_on_engagement_breach",
					source: { kind: "playbook-input", name: "pause_on_engagement_breach" },
				},
			],
		},
		{
			id: "verify",
			operation: campaignGetOperationSpec.id,
			approval: "none",
			description: "Verify the campaign state after the guard decision.",
			dependsOn: ["evaluate"],
			input: [
				{
					parameter: "id",
					source: { kind: "playbook-input", name: "campaign_id" },
				},
			],
		},
	],
	recoveryOperation: campaignGetOperationSpec.id,
});

export const providerHealthCheckPlaybook = defineOperationPlaybook({
	id: "provider.health-check",
	title: "Check provider health",
	goal:
		"Inspect provider status, test API access, and verify DNS records without sending mail.",
	inputs: [
		{
			name: "provider_id",
			type: "string",
			required: true,
			description: "Configured provider profile ID",
		},
	],
	steps: [
		{
			id: "status",
			operation: providerStatusOperationSpec.id,
			approval: "none",
			description: "Inspect the provider configuration and credential status.",
			dependsOn: [],
			input: [
				{
					parameter: "provider_id",
					source: { kind: "playbook-input", name: "provider_id" },
				},
			],
		},
		{
			id: "api-test",
			operation: providerTestOperationSpec.id,
			approval: "none",
			description: "Test provider API access without sending mail.",
			dependsOn: ["status"],
			input: [
				{
					parameter: "provider_id",
					source: { kind: "playbook-input", name: "provider_id" },
				},
			],
		},
		{
			id: "dns-check",
			operation: deliverabilityDnsCheckOperationSpec.id,
			approval: "none",
			description: "Verify DMARC, DKIM, and custom MAIL FROM DNS records.",
			dependsOn: ["status"],
			input: [
				{
					parameter: "provider_id",
					source: { kind: "playbook-input", name: "provider_id" },
				},
			],
		},
	],
	recoveryOperation: providerStatusOperationSpec.id,
});

export const webhookRetentionPlaybook = defineOperationPlaybook({
	id: "webhook.retention",
	title: "Prune terminal webhook delivery history",
	goal:
		"Preview the oldest terminal webhook deliveries past a retention window, then delete exactly the previewed set inside the previewed cutoff.",
	inputs: [
		{
			name: "older_than_days",
			type: "number",
			required: true,
			description: "Retention age in days for terminal delivery records",
		},
	],
	steps: [
		{
			id: "preview",
			operation: webhookPruneOperationSpec.id,
			approval: "human",
			description:
				"Preview the bounded oldest terminal batch past the retention window and capture its exact delivery ids and cutoff.",
			dependsOn: [],
			input: [
				{
					parameter: "older_than_days",
					source: { kind: "playbook-input", name: "older_than_days" },
				},
				{ parameter: "dry_run", source: { kind: "literal", value: true } },
			],
			resultGuard: {
				path: "dry_run",
				operator: "equals",
				expected: true,
				onFailure: "stop",
				message: "The retention preview must stay a dry run.",
			},
		},
		{
			id: "delete",
			operation: webhookPruneOperationSpec.id,
			approval: "human",
			description:
				"Delete exactly the previewed delivery ids inside the previewed cutoff; repeating the same request is a no-op.",
			dependsOn: ["preview"],
			input: [
				{
					parameter: "before",
					source: { kind: "step-output", stepId: "preview", path: "before" },
				},
				{
					parameter: "ids",
					source: { kind: "step-output", stepId: "preview", path: "ids" },
				},
				{ parameter: "dry_run", source: { kind: "literal", value: false } },
			],
		},
	],
	recoveryOperation: webhookDeliveryListOperationSpec.id,
});

export const templateReleasePlaybook = defineOperationPlaybook({
	id: "template.release",
	title: "Release templates from a manifest to a typed sender",
	goal:
		"Take versioned templates from a reviewed manifest to application code that sends them: check the manifest for drift, render it locally with sample data, plan and apply it after human approval, verify that nothing is left to change, and resolve the per-environment template IDs that a typed sender binds. Authoring the manifest (step 1 of the template release guide) happens before this playbook; sending through defineTransactionalTemplate (step 6) happens in the application afterwards.",
	inputs: [
		{
			name: "templates",
			type: "string",
			required: true,
			description:
				"The templates array of the versioned template manifest (schema_version 1), with inline body text, passed unchanged as the templates parameter of templates.check and templates.reconcile; CLI body_file entries must be inlined for MCP. Playbook inputs are declared as primitives, so this input carries the structured array.",
		},
		{
			name: "locales",
			type: "string",
			required: true,
			description:
				"The locales array of the locale map, passed unchanged as the locales parameter of templates.resolve. Playbook inputs are declared as primitives, so this input carries the structured array.",
		},
		{
			name: "messages",
			type: "string",
			required: true,
			description:
				"The messages record of the locale map, naming the exact tx template for each message key and locale, passed unchanged as the messages parameter of templates.resolve. Playbook inputs are declared as primitives, so this input carries the structured record.",
		},
	],
	steps: [
		{
			id: "check",
			operation: templatesCheckOperationSpec.id,
			approval: "none",
			description:
				"Compare the manifest with the server using template reads only. No drift means the manifest already matches; drift lists the entries and fields that an apply would create or update.",
			dependsOn: [],
			input: [
				{
					parameter: "schema_version",
					source: { kind: "literal", value: 1 },
				},
				{
					parameter: "templates",
					source: { kind: "playbook-input", name: "templates" },
				},
			],
		},
		{
			id: "render-locally",
			operation: templatesCheckOperationSpec.id,
			approval: "none",
			description:
				"Before applying, render the changed entries with sample data using the repository's local 'bun run test:tx-template' command against the loopback Compose stack and Mailpit. It is a local repository command, not an operations call, so this step repeats the read-only manifest check and does not replace the local render.",
			dependsOn: ["check"],
			input: [
				{
					parameter: "schema_version",
					source: { kind: "literal", value: 1 },
				},
				{
					parameter: "templates",
					source: { kind: "playbook-input", name: "templates" },
				},
			],
		},
		{
			id: "plan",
			operation: templatesReconcileOperationSpec.id,
			approval: "human",
			description:
				"Plan the manifest as a dry run and review which templates would be created or updated.",
			dependsOn: ["render-locally"],
			input: [
				{
					parameter: "schema_version",
					source: { kind: "literal", value: 1 },
				},
				{
					parameter: "templates",
					source: { kind: "playbook-input", name: "templates" },
				},
				{
					parameter: "dry_run",
					source: { kind: "literal", value: true },
				},
			],
			resultGuard: {
				path: "dry_run",
				operator: "equals",
				expected: true,
				onFailure: "stop",
				message: "The release plan must stay a dry run.",
			},
		},
		{
			id: "apply",
			operation: templatesReconcileOperationSpec.id,
			approval: "human",
			description:
				"Apply the reviewed manifest after explicit human approval. Listmonk has no multi-template transaction: if an apply fails part way, inspect the result, fix the cause, and run the same manifest again.",
			dependsOn: ["plan"],
			input: [
				{
					parameter: "schema_version",
					source: { kind: "literal", value: 1 },
				},
				{
					parameter: "templates",
					source: { kind: "playbook-input", name: "templates" },
				},
				{
					parameter: "dry_run",
					source: { kind: "literal", value: false },
				},
			],
		},
		{
			id: "verify",
			operation: templatesCheckOperationSpec.id,
			approval: "none",
			description: "Confirm that the server now matches the manifest.",
			dependsOn: ["apply"],
			input: [
				{
					parameter: "schema_version",
					source: { kind: "literal", value: 1 },
				},
				{
					parameter: "templates",
					source: { kind: "playbook-input", name: "templates" },
				},
			],
			resultGuard: {
				path: "drift",
				operator: "equals",
				expected: false,
				onFailure: "stop",
				message:
					"Stop and inspect the apply result while the server still differs from the manifest.",
			},
		},
		{
			id: "resolve",
			operation: templatesResolveOperationSpec.id,
			approval: "none",
			description:
				"Resolve the locale map to exact tx template IDs for this environment. The application binds each resolved ID with defineTransactionalTemplate and sends through it.",
			dependsOn: ["verify"],
			input: [
				{
					parameter: "locales",
					source: { kind: "playbook-input", name: "locales" },
				},
				{
					parameter: "messages",
					source: { kind: "playbook-input", name: "messages" },
				},
			],
		},
	],
	recoveryOperation: templatesCheckOperationSpec.id,
});
