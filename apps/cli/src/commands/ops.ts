import { mkdir, writeFile, readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import {
	invokeCampaignReviewOperation,
	invokeCampaignPreflightOperation,
	invokeOpsHealthOperation,
	invokeDailyDigestOperation,
	invokeDeliverabilityGuardOperation,
	invokeSegmentDriftOperation,
	invokeSubscriberHygieneOperation,
	invokeTemplateRegistryHistoryOperation,
	invokeTemplateRegistryPromoteOperation,
	invokeTemplateRegistryRollbackOperation,
	invokeTemplateRegistrySyncOperation,
} from "@listmonk-ops/automation";
import { getOutput } from "../lib/output";
import { z } from "zod";
import { defineCommand, defineGroup, option } from "../lib/command";
import {
	parseCsvNumbersStrict,
	positiveIntegerIdSchema,
	toErrorMessage,
} from "../lib/command-utils";
import { getListmonkClient } from "../lib/listmonk";
import {
	assertNewPrivateSnapshotDestination,
	writeNewPrivateSnapshot,
} from "../lib/private-snapshot";

async function writeTextFile(path: string, content: string) {
	await mkdir(dirname(path), { recursive: true });
	await writeFile(path, content, "utf8");
}

export default defineGroup({
	name: "ops",
	description: "Operational automation and safety tooling",
	commands: [
 defineCommand({
  name: "campaign-review", operationId: "ops.campaign.review",
  description: "Collect read-only review evidence and compare a saved snapshot; never sends",
  options: {
   "campaign-id": option(positiveIntegerIdSchema, { description: "Campaign ID" }),
   "max-audience": option(z.coerce.number().int().positive().optional(), { description: "Audience warning threshold" }),
   compare: option(z.string().min(1).optional(), { description: "Previous snapshot JSON file (at most 256 KiB)" }),
   "snapshot-output": option(z.string().min(1).optional(), { description: "Save snapshot JSON to a new private local file (never overwrite)" }),
  },
  handler: async ({ flags, ...args }) => {
   // Reject an unusable destination before any remote read instead of
   // after the review.
   if (flags["snapshot-output"]) await assertNewPrivateSnapshotDestination(flags["snapshot-output"]);
   let previous: unknown;
   if (flags.compare) {
    if ((await stat(flags.compare)).size > 262_144) throw new Error("Review snapshot file exceeds 256 KiB");
    const source = await readFile(flags.compare, "utf8");
    if (Buffer.byteLength(source) > 262_144) throw new Error("Review snapshot file exceeds 256 KiB");
    try { previous = JSON.parse(source); } catch { throw new Error("Invalid review snapshot JSON"); }
   }
   const client = await getListmonkClient(args);
   const result = await invokeCampaignReviewOperation({ client }, {
    campaign_id: flags["campaign-id"], max_audience: flags["max-audience"], previous_snapshot: previous,
   });
   // Print first so a failure that only publishing can detect, such as a
   // destination created during the review, still keeps the review and
   // exits nonzero.
   getOutput().json(result);
   if (flags["snapshot-output"]) {
    // Publish complete bytes atomically; never replace existing files or symlinks.
    await writeNewPrivateSnapshot(flags["snapshot-output"], `${JSON.stringify(result.snapshot, null, 2)}\n`);
   }
  },
 }),
 defineCommand({
 name: "health", operationId: "ops.health",
 description: "Inspect bounded read-only sequence and webhook health; never recover or send",
 options: {
 scope: option(z.enum(["all", "sequences", "webhooks"]).default("all"), { description: "Components to inspect (file- or Postgres-backed sequences and webhooks)" }),
 at: option(z.iso.datetime({ offset: true }).optional(), { description: "Fixed observation clock (ISO timestamp)" }),
 "worker-stale-ms": option(z.coerce.number().int().min(1000).max(86400000).default(90000), { description: "Heartbeat staleness threshold" }),
 "scan-limit": option(z.coerce.number().int().min(1).max(10000).default(1000), { description: "Maximum rows inspected per collection (4 MiB file cap)" }),
 check: option(z.coerce.boolean().default(false), { description: "Exit 1 unless all scoped evidence is complete and healthy; still emit the report" }),
 },
 handler: async ({ flags }) => {
 const report = await invokeOpsHealthOperation({}, { scope: flags.scope, at: flags.at, worker_stale_ms: flags["worker-stale-ms"], scan_limit: flags["scan-limit"] });
 getOutput().json(report);
 if (flags.check && !report.check_passed) process.exitCode = 1;
 },
 }),
		defineCommand({
			name: "preflight",
			operationId: "ops.campaign.preflight",
			description: "Run pre-send campaign preflight checks",
			options: {
				"campaign-id": option(positiveIntegerIdSchema, {
					description: "Campaign ID",
				}),
				"max-audience": option(z.coerce.number().int().positive().optional(), {
					description: "Warning threshold for audience size",
				}),
				"check-links": option(z.coerce.boolean().default(false), {
					description: "Check outbound links in campaign body",
				}),
				"fail-on-warn": option(z.coerce.boolean().default(false), {
					description: "Treat warnings as failures",
				}),
			},
			handler: async ({ flags, ...args }) => {
				try {
					const client = await getListmonkClient(args);
					const result = await invokeCampaignPreflightOperation(
						{ client },
						{
							campaign_id: flags["campaign-id"],
							max_audience: flags["max-audience"],
							check_links: flags["check-links"],
						},
					);
					getOutput().json(result);

					if (
						result.summary.fail > 0 ||
						(flags["fail-on-warn"] && result.summary.warn > 0)
					) {
						throw new Error(
							`Preflight failed (fail=${result.summary.fail}, warn=${result.summary.warn})`,
						);
					}
				} catch (error) {
					throw new Error(`Preflight check failed: ${toErrorMessage(error)}`);
				}
			},
		}),
		defineCommand({
			name: "guard",
			operationId: "ops.campaign.deliverability-guard",
			description:
				"Evaluate deliverability guard and optionally pause campaign",
			options: {
				"campaign-id": option(positiveIntegerIdSchema, {
					description: "Campaign ID",
				}),
				"bounce-threshold": option(
					z.coerce.number().min(0).max(1).default(0.05),
					{
						description: "Max allowed bounce rate",
					},
				),
				"open-threshold": option(
					z.coerce.number().min(0).max(1).default(0.08),
					{
						description: "Min required open rate",
					},
				),
				"click-threshold": option(
					z.coerce.number().min(0).max(1).default(0.01),
					{
						description: "Min required click rate",
					},
				),
				"pause-on-breach": option(z.coerce.boolean().default(false), {
					description: "Pause a running campaign on bounce breaches",
				}),
				"minimum-observation-seconds": option(z.coerce.number().int().min(1).max(31_536_000).default(3_600), {
					description: "Minimum campaign age before evaluating engagement",
				}),
				"pause-on-engagement-breach": option(z.coerce.boolean().default(false), {
					description: "Also pause on engagement breaches; requires --pause-on-breach",
				}),
				"minimum-sent": option(z.coerce.number().int().positive().default(100), {
					description: "Minimum sent count before engagement breaches",
				}),
			},
			handler: async ({ flags, ...args }) => {
				try {
					const client = await getListmonkClient(args);
					const result = await invokeDeliverabilityGuardOperation(
						{ client },
						{
							campaign_id: flags["campaign-id"],
							bounce_threshold: flags["bounce-threshold"],
							open_threshold: flags["open-threshold"],
							click_threshold: flags["click-threshold"],
							minimum_sent: flags["minimum-sent"],
							minimum_observation_seconds: flags["minimum-observation-seconds"],
							pause_on_engagement_breach: flags["pause-on-engagement-breach"],
							pause_on_breach: flags["pause-on-breach"],
						},
					);

					getOutput().json(result);
				} catch (error) {
					throw new Error(
						`Deliverability guard failed: ${toErrorMessage(error)}`,
					);
				}
			},
		}),
		defineCommand({
			name: "hygiene",
			operationId: "ops.subscribers.hygiene",
			description:
				"Run subscriber hygiene (winback/sunset) for profiles unmodified for N days; updated_at ignores sends, opens, and clicks, and a sunset blocklist irreversibly unsubscribes every list membership",
			options: {
				mode: option(z.enum(["winback", "sunset"]).default("winback"), {
					description: "Hygiene mode",
				}),
				"inactivity-days": option(
					z.coerce.number().int().positive().default(90),
					{
						description:
							"Minimum days since the profile's updated_at (moved by profile edits and blocklisting, not by sends, opens, or clicks)",
					},
				),
				"source-list-ids": option(z.string().trim().optional(), {
					description:
						"Only count memberships on these list IDs (csv); a candidate needs one Listmonk would deliver to (confirmed, or unconfirmed on a single opt-in list)",
				}),
				"target-list-id": option(
					positiveIntegerIdSchema.optional(),
					{
						description:
							"List to add candidates to (required for winback with --no-dry-run); new memberships start unconfirmed",
					},
				),
				blocklist: option(z.coerce.boolean().default(false), {
					description:
						"Blocklist sunset candidates (irreversible: every list membership becomes unsubscribed)",
				}),
				"dry-run": option(z.coerce.boolean().default(true), {
					description: "Preview candidates without mutating subscribers",
				}),
				"subscriber-ids": option(z.string().trim().min(1).optional(), {
					description:
						"Comma-separated exact candidate ids a dry run reported; required with --no-dry-run",
				}),
				"max-subscribers": option(
					z.coerce
						.number()
						.int()
						.positive()
						.max(10_000)
						.default(500),
					{
						description: "Max candidates to process in one run",
					},
				),
				"subscriber-guards": option(z.string().optional(), {
					description:
						"Generation guard (JSON array of subscriber_id and expected_updated_at pairs — pair a dry run's subscriberIds and subscriberUpdatedAt arrays in order): a guarded destructive retry skips subscribers whose raw updated_at moved — its own first attempt's blocklist advances it, and so does any external profile edit — while untouched members of the echoed set still run; a list add does not move it, so an existing target membership is skipped instead",
				}),
			},
			handler: async ({ flags, ...args }) => {
				try {
					const client = await getListmonkClient(args);
					const sourceListIds = flags["source-list-ids"]
						? parseCsvNumbersStrict(
								flags["source-list-ids"],
								"source list IDs",
							)
						: undefined;
					let subscriberGuards:
						| Array<{ subscriber_id: number; expected_updated_at: string }>
						| undefined;
					if (flags["subscriber-guards"] !== undefined) {
						try {
							subscriberGuards = JSON.parse(flags["subscriber-guards"]);
						} catch (error) {
							throw new Error(
								`--subscriber-guards must be valid JSON: ${error instanceof Error ? error.message : String(error)}`,
							);
						}
					}
					const result = await invokeSubscriberHygieneOperation(
						{ client },
						{
							mode: flags.mode,
							inactivity_days: flags["inactivity-days"],
							source_list_ids: sourceListIds,
							target_list_id: flags["target-list-id"],
							blocklist: flags.blocklist,
							subscriber_ids: flags["subscriber-ids"]
								? parseCsvNumbersStrict(flags["subscriber-ids"], "subscriber ids")
								: undefined,
							subscriber_guards: subscriberGuards,
							dry_run: flags["dry-run"],
							max_subscribers: flags["max-subscribers"],
						},
					);

					getOutput().json(result);
				} catch (error) {
					throw new Error(
						`Subscriber hygiene failed: ${toErrorMessage(error)}`,
					);
				}
			},
		}),
		defineCommand({
			name: "segment-drift",
			operationId: "ops.segments.drift",
			description: "Snapshot list sizes and detect segment drift",
			options: {
				"list-ids": option(z.string().trim().optional(), {
					description: "Specific list IDs to monitor (csv)",
				}),
				threshold: option(z.coerce.number().min(0).default(0.2), {
					description: "Relative drift threshold (0.2 = 20%)",
				}),
				"min-absolute-change": option(
					z.coerce.number().int().min(0).default(50),
					{
						description: "Minimum absolute subscriber delta for alert",
					},
				),
				"lookback-days": option(
					z.coerce.number().int().positive().default(14),
					{
						description: "Baseline lookback window (days)",
					},
				),
				"baseline-mode": option(
					z
						.enum(["previous", "lookback-mean", "lookback-median"])
						.default("previous"),
					{
						description: "How to compute the alert baseline",
					},
				),
				"sample-key": option(z.string().trim().min(1).max(200).optional(), {
					description:
						"Sampling period key; re-running with the same key replaces that period's snapshot instead of appending a duplicate",
				}),
			},
			handler: async ({ flags, ...args }) => {
				try {
					const client = await getListmonkClient(args);
					const listIds = flags["list-ids"]
						? parseCsvNumbersStrict(flags["list-ids"], "list IDs")
						: undefined;
					const result = await invokeSegmentDriftOperation(
						{ client },
						{
							list_ids: listIds,
							threshold: flags.threshold,
							min_absolute_change: flags["min-absolute-change"],
							lookback_days: flags["lookback-days"],
							baseline_mode: flags["baseline-mode"],
							sample_key: flags["sample-key"],
						},
					);
					getOutput().json(result);
				} catch (error) {
					throw new Error(
						`Segment drift snapshot failed: ${toErrorMessage(error)}`,
					);
				}
			},
		}),
		defineCommand({
			name: "templates-sync",
			operationId: "ops.templates.registry-sync",
			description: "Sync Listmonk templates into local version registry",
			options: {
				"template-ids": option(z.string().trim().optional(), {
					description: "Template IDs to sync (csv). Omit for all templates",
				}),
				note: option(z.string().trim().optional(), {
					description: "Optional note stored with this snapshot",
				}),
			},
			handler: async ({ flags, ...args }) => {
				try {
					const client = await getListmonkClient(args);
					const templateIds = flags["template-ids"]
						? parseCsvNumbersStrict(flags["template-ids"], "template IDs")
						: undefined;
					const result = await invokeTemplateRegistrySyncOperation(
						{ client },
						{
							template_ids: templateIds,
							note: flags.note,
						},
					);
					getOutput().json(result);
				} catch (error) {
					throw new Error(
						`Template registry sync failed: ${toErrorMessage(error)}`,
					);
				}
			},
		}),
		defineCommand({
			name: "templates-history",
			operationId: "ops.templates.registry-history",
			description: "Show template version history from local registry",
			options: {
				"template-id": option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
			},
			handler: async ({ flags }) => {
				try {
					const result = await invokeTemplateRegistryHistoryOperation(
						{},
						{ template_id: flags["template-id"] },
					);
					getOutput().json(result);
				} catch (error) {
					throw new Error(
						`Template registry history failed: ${toErrorMessage(error)}`,
					);
				}
			},
		}),
		defineCommand({
			name: "templates-promote",
			operationId: "ops.templates.registry-promote",
			description: "Promote a stored template version to active content",
			options: {
				"template-id": option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
				"version-id": option(z.string().trim().min(1), {
					description: "Stored version ID",
				}),
				"expected-remote-hash": option(
					z.string().trim().min(1).optional(),
					{
						description:
							"Expected remote template hash (registry-sync's per-template hash output, or a stored version's hash from templates-history); blank values are rejected so a guarded retry cannot silently degrade to the unpinned path",
					},
				),
				force: option(z.coerce.boolean().default(false), {
					description: "Override hash mismatch check",
				}),
			},
			handler: async ({ flags, ...args }) => {
				try {
					const client = await getListmonkClient(args);
					const result = await invokeTemplateRegistryPromoteOperation(
						{ client },
						{
							template_id: flags["template-id"],
							version_id: flags["version-id"],
							expected_remote_hash: flags["expected-remote-hash"],
							force: flags.force,
						},
					);
					getOutput().json(result);
				} catch (error) {
					throw new Error(`Template promote failed: ${toErrorMessage(error)}`);
				}
			},
		}),
		defineCommand({
			name: "templates-rollback",
			operationId: "ops.templates.registry-rollback",
			description: "Rollback template to previous stored version",
			options: {
				"template-id": option(positiveIntegerIdSchema, {
					description: "Template ID",
				}),
				"to-version-id": option(z.string().trim().min(1).optional(), {
					description:
						"Explicit rollback target from templates-history; pins the rollback so a retry after an intervening change fails instead of rolling to a different version",
				}),
				"from-version-id": option(z.string().trim().min(1).optional(), {
					description:
						"Active registry version the caller observed (the templates-history activeVersionId output); a retry conflicts whenever the active version moved elsewhere. A cycle promoting the original back restores this pin's match — pair it with --expected-head-revision to catch it",
				}),
				"expected-head-revision": option(
					z.coerce.number().int().nonnegative().optional(),
					{
						description:
							"Registry head revision the caller observed (the templates-history headRevision output, or the headRevision a prior rollback returned); every registry-managed write — a same-version re-promotion included — advances it, so a pinned retry conflicts",
					},
				),
				"expected-remote-hash": option(
					z.string().trim().min(1).optional(),
					{
						description:
							"Remote template hash the caller observed (the per-template hash from a fresh registry-sync, or a stored version's hash from templates-history); a template mutated outside the registry conflicts instead of being rolled back over, and blank values are rejected",
					},
				),
			},
			handler: async ({ flags, ...args }) => {
				try {
					const client = await getListmonkClient(args);
					const result = await invokeTemplateRegistryRollbackOperation(
						{ client },
						{
							template_id: flags["template-id"],
							to_version_id: flags["to-version-id"],
							from_version_id: flags["from-version-id"],
							expected_head_revision: flags["expected-head-revision"],
							expected_remote_hash: flags["expected-remote-hash"],
						},
					);
					getOutput().success(
						result.rolledBack
							? `Template ${flags["template-id"]} rolled back to ${result.versionId}`
							: `Template ${flags["template-id"]} already rolled back to ${result.versionId}`,
					);
					getOutput().json(result);
				} catch (error) {
					throw new Error(`Template rollback failed: ${toErrorMessage(error)}`);
				}
			},
		}),
		defineCommand({
			name: "digest",
			operationId: "ops.digest.daily",
			description: "Generate daily operations digest",
			options: {
				hours: option(z.coerce.number().int().positive().default(24), {
					description: "Lookback window in hours",
				}),
				output: option(z.string().trim().optional(), {
					description: "Optional output path for markdown digest",
				}),
				"markdown-only": option(z.coerce.boolean().default(false), {
					description: "Print markdown only (no JSON envelope)",
				}),
			},
			handler: async ({ flags, ...args }) => {
				try {
					if (flags["markdown-only"] && flags.format && flags.format !== "human") {
						throw new Error("--markdown-only requires --format human.");
					}
					const client = await getListmonkClient(args);
					const digest = await invokeDailyDigestOperation(
						{ client },
						{ hours: flags.hours },
					);

					if (flags.output) {
						await writeTextFile(flags.output, `${digest.markdown}\n`);
					}

					if (flags["markdown-only"]) {
						console.log(digest.markdown);
						return;
					}

					getOutput().json({ ...digest, output: flags.output });
				} catch (error) {
					throw new Error(`Digest generation failed: ${toErrorMessage(error)}`);
				}
			},
		}),
	],
});
