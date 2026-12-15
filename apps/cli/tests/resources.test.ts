import type { ListmonkClient } from "@listmonk-ops/openapi";
import { describe, expect, mock, test } from "bun:test";
import {
	renderPreviewCampaign,
	renderTestCampaign,
	renderCancelCampaign,
	renderCloneCampaign,
	renderGetCampaignStats,
	renderPauseCampaign,
	renderUnscheduleCampaign,
	renderScheduleCampaign,
	renderStartCampaign,
	renderCampaigns,
	renderUpdateCampaign,
	type CampaignsCliContext,
} from "../src/commands/campaigns";
import {
	renderAddSubscribersToLists,
	renderBlocklistSubscribers,
	renderCreateSubscriber,
	renderRemoveSubscribersFromLists,
	renderSubscribers,
	renderUnsubscribeSubscribersFromLists,
	renderUnblocklistSubscribers,
	type SubscribersCliContext,
} from "../src/commands/subscribers";
import {
	renderCheckTemplateManifest,
	renderReconcileTemplateManifest,
	renderResolveTemplateLocaleMap,
	renderSetDefaultTemplate,
	renderUpdateTemplate,
	type TemplatesCliContext,
} from "../src/commands/templates";
import {
	renderDeleteMedia,
	renderMedia,
	renderUploadMedia,
	type MediaCliContext,
} from "../src/commands/media";

function output() {
	return {
		info: mock(() => undefined),
		json: mock(() => undefined),
		success: mock(() => undefined),
		table: mock(() => undefined),
		warning: mock(() => undefined),
	};
}

describe("campaign, subscriber, template, and media CLI actions", () => {
	test("renders campaigns through the shared operation", async () => {
		const list = mock(async () => ({
			data: { results: [{ id: 3, name: "Newsletter" }], total: 1 },
		}));
		const cliContext = {
			client: { campaign: { list } } as unknown as Pick<
				ListmonkClient,
				"campaign"
			>,
			output: output(),
		} satisfies CampaignsCliContext;

		await renderCampaigns(cliContext, { page: 2, per_page: 5 });

		expect(list).toHaveBeenCalledWith({
			query: { page: 2, per_page: 5 },
		});
		expect(cliContext.output.table).toHaveBeenCalledWith([
			{ id: 3, name: "Newsletter" },
		]);
	});

	test("passes an explicitly empty media set without requiring a campaign read", async () => {
		const update = mock(async () => ({ data: { id: 9 } }));
		const cliContext = {
			client: { campaign: { update } } as unknown as Pick<
				ListmonkClient,
				"campaign"
			>,
			output: output(),
		} satisfies CampaignsCliContext;

		await renderUpdateCampaign(cliContext, {
			id: 9,
			lists: [1],
			media: [],
			attribs: {},
		});

		expect(update).toHaveBeenCalledWith({
			path: { id: 9 },
			body: { lists: [1], media: [], attribs: {} },
		});
	});

	test("sends the lowercase sort order Listmonk honors from --order", async () => {
		const campaignList = mock(async () => ({
			data: { results: [], total: 0 },
		}));
		const subscriberList = mock(async () => ({
			data: { results: [], total: 0 },
		}));

		await renderCampaigns(
			{
				client: { campaign: { list: campaignList } } as unknown as Pick<
					ListmonkClient,
					"campaign"
				>,
				output: output(),
			},
			{ order: "ASC", order_by: "created_at" },
		);
		await renderSubscribers(
			{
				client: { subscriber: { list: subscriberList } } as unknown as Pick<
					ListmonkClient,
					"subscriber"
				>,
				output: output(),
			},
			{ order: "asc" },
		);

		expect(campaignList).toHaveBeenCalledWith({
			query: { page: 1, per_page: 20, order: "asc", order_by: "created_at" },
		});
		expect(subscriberList).toHaveBeenCalledWith({
			query: { page: 1, per_page: 20, order: "asc" },
		});
	});

	test("renders campaign previews and test sends through the shared operations", async () => {
		const preview = mock(async () => ({
			data: "<p>Hi</p>",
		}));
		const cliContext = {
			client: { campaign: { preview } } as unknown as Pick<
				ListmonkClient,
				"campaign"
			>,
			output: output(),
		} satisfies CampaignsCliContext;

		await renderPreviewCampaign(cliContext, { id: 1 });
		expect(preview).toHaveBeenCalledWith({ path: { id: 1 } });
		expect(cliContext.output.json).toHaveBeenCalledWith({
			html: "<p>Hi</p>",
		});

		const getById = mock(async () => ({
			data: {
				id: 1,
				name: "N",
				subject: "S",
				lists: [{ id: 1 }],
				body: "b",
			},
		}));
		const test = mock(async () => ({ data: true }));
		const testContext = {
			client: {
				campaign: { getById, test },
			} as unknown as Pick<ListmonkClient, "campaign">,
			output: output(),
		} satisfies CampaignsCliContext;

		await renderTestCampaign(testContext, {
			id: 1,
			subscribers: ["reader@example.com"],
		});
		expect(test).toHaveBeenCalledTimes(1);
		expect(testContext.output.json).toHaveBeenCalledWith({
			id: 1,
			subscribers: ["reader@example.com"],
			sent: true,
		});
	});

	test("creates subscribers through the shared operation", async () => {
		const create = mock(async () => ({
			data: { id: 8, email: "user@example.com", name: "User" },
		}));
		const cliContext = {
			client: { subscriber: { create } } as unknown as Pick<
				ListmonkClient,
				"subscriber"
			>,
			output: output(),
		} satisfies SubscribersCliContext;

		await renderCreateSubscriber(cliContext, {
			email: "user@example.com",
			name: "User",
		});

		expect(create).toHaveBeenCalledWith({
			body: {
				email: "user@example.com",
				name: "User",
				status: "enabled",
				lists: [],
				attribs: {},
			},
		});
		expect(cliContext.output.success).toHaveBeenCalledWith("Subscriber created: 8");
		expect(cliContext.output.json).toHaveBeenCalledWith({
			subscriber: { id: 8, email: "user@example.com", name: "User" },
			created: true,
		});
	});

	test("updates templates through the shared merge operation", async () => {
		const getById = mock(async () => ({
			data: {
				id: 5,
				name: "Existing",
				type: "campaign",
				body: "<p>Old</p>",
				subject: "Subject",
			},
		}));
		const update = mock(async () => ({
			data: { id: 5, name: "Existing", type: "campaign", body: "<p>New</p>" },
		}));
		const cliContext = {
			client: { template: { getById, update } } as unknown as Pick<
				ListmonkClient,
				"template"
			>,
			output: output(),
		} satisfies TemplatesCliContext;

		await renderUpdateTemplate(cliContext, { id: 5, body: "<p>New</p>" });

		expect(update).toHaveBeenCalledWith({
			path: { id: 5 },
			body: {
				name: "Existing",
				type: "campaign",
				subject: "Subject",
				body: "<p>New</p>",
				body_source: undefined,
			},
		});
	});

	test("sets a default template through the shared operation", async () => {
		const setAsDefault = mock(async () => ({
			data: [],
		}));
		const cliContext = {
			client: { template: { setAsDefault } } as unknown as Pick<
				ListmonkClient,
				"template"
			>,
			output: output(),
		} satisfies TemplatesCliContext;

		await renderSetDefaultTemplate(cliContext, { id: 5 });

		expect(setAsDefault).toHaveBeenCalledWith({ path: { id: 5 } });
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Default template set: 5",
		);
		expect(cliContext.output.json).toHaveBeenCalledWith(
			{ id: 5, set_default: true },
		);
	});

	test("plans template manifests through the shared operation", async () => {
		const list = mock(async () => ({
			data: { results: [], total: 0 },
		}));
		const create = mock(async ({ body }: { body: Record<string, unknown> }) => ({
			data: { id: 19, ...body },
		}));
		const cliContext = {
			client: { template: { list, create } } as unknown as Pick<
				ListmonkClient,
				"template"
			>,
			output: output(),
		} satisfies TemplatesCliContext;

		await renderReconcileTemplateManifest(cliContext, {
			schema_version: 1,
			templates: [{ name: "Sign-in code", type: "tx", subject: "Your sign-in code", body: "<p>OTP</p>" }],
			dry_run: true,
		});

		expect(list).toHaveBeenCalledWith({ query: { no_body: true } });
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Template manifest planned: 1 entries",
		);
		expect(cliContext.output.json).toHaveBeenCalledWith({
			schema_version: 1,
			dry_run: true,
			results: [
				{ name: "Sign-in code", action: "create", applied: false },
			],
		});

		await renderReconcileTemplateManifest(cliContext, {
			schema_version: 1,
			templates: [{ name: "Sign-in code", type: "tx", subject: "Your sign-in code", body: "<p>OTP</p>" }],
			dry_run: false,
		});

		expect(create).toHaveBeenCalledTimes(1);
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Template manifest applied: 1 changed, 0 unchanged",
		);
	});

	test("checks template manifests and resolves locale maps without writes", async () => {
		const list = mock(async () => ({
			data: {
				results: [
					{ id: 31, name: "Welcome EN", type: "tx" },
					{ id: 32, name: "Welcome FR", type: "tx" },
				],
				total: 2,
			},
		}));
		const getById = mock(async ({ path }: { path: { id: number } }) => ({
			data: { id: path.id, name: "Welcome EN", type: "tx", subject: "Hello", body: "<p>Hi</p>" },
		}));
		const create = mock(async () => {
			throw new Error("check must not write");
		});
		const cliContext = {
			client: { template: { list, getById, create } } as unknown as Pick<ListmonkClient, "template">,
			output: output(),
		} satisfies TemplatesCliContext;

		const entry = { name: "Welcome EN", type: "tx", subject: "Hello", body: "<p>Hi</p>" };
		expect(await renderCheckTemplateManifest(cliContext, { schema_version: 1, templates: [entry] })).toBe(false);
		expect(cliContext.output.json).toHaveBeenLastCalledWith({
			drift: false,
			results: [{ name: "Welcome EN", action: "unchanged", changed_fields: [] }],
		});
		expect(
			await renderCheckTemplateManifest(cliContext, {
				schema_version: 1,
				templates: [{ ...entry, subject: "Changed" }],
			}),
		).toBe(true);
		expect(cliContext.output.json).toHaveBeenLastCalledWith({
			drift: true,
			results: [{ name: "Welcome EN", action: "update", changed_fields: ["subject"] }],
		});
		await expect(
			renderCheckTemplateManifest(cliContext, { schema_version: 1, templates: [entry], dry_run: false }),
		).rejects.toThrow("no apply controls");
		expect(create).not.toHaveBeenCalled();

		await renderResolveTemplateLocaleMap(cliContext, {
			locales: ["en", "fr"],
			messages: { welcome: { en: "Welcome EN", fr: "Welcome FR" } },
		});
		expect(cliContext.output.json).toHaveBeenLastCalledWith({
			messages: { welcome: { en: 31, fr: 32 } },
		});
	});

	test("lists and deletes media through shared operations", async () => {
		const list = mock(async () => ({
			data: {
				results: [{ id: 14, filename: "newsletter.png" }],
				total: 1,
				per_page: 1,
				page: 1,
			},
		}));
		const deleteById = mock(async () => ({ data: true }));
		const cliContext = {
			client: { media: { list, deleteById } } as unknown as Pick<
				ListmonkClient,
				"media"
			>,
			output: output(),
		} satisfies MediaCliContext;

		await renderMedia(cliContext, { page: 3, per_page: 20, query: "news" });
		await renderDeleteMedia(cliContext, { id: 14 });

		expect(list).toHaveBeenCalledTimes(1);
		expect(list).toHaveBeenCalledWith({
			query: { page: 3, per_page: 20, query: "news" },
		});
		expect(cliContext.output.table).toHaveBeenCalledWith([
			{ id: 14, filename: "newsletter.png" },
		]);
		expect(deleteById).toHaveBeenCalledWith({ path: { id: 14 } });
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Media file deleted: 14",
		);
		expect(cliContext.output.json).toHaveBeenCalledWith({
			id: 14,
			deleted: true,
		});
	});

	test("renders campaign lifecycle transitions through the shared renderers", async () => {
		// The renderers delegate to the named shared invokers; the operations
		// package owns the validation logic. We only assert the call edges
		// that anchor the CLI handler → renderer → invoker chain in the graph.
		// State machine is exercised end-to-end: the mock tracks the current
		// status so each transition sees the previous one's effect.
		let currentStatus = "draft";
		const campaign = {
			getById: mock(async () => ({
				data: {
					id: 10,
					status: currentStatus,
					updated_at: "2026-07-30T09:00:00Z",
					// Required create fields so clone's input validation passes.
					subject: "Subject",
					from_email: "sender@example.com",
					body: "<p>Hi</p>",
					type: "regular",
					content_type: "html",
					messenger: "email",
					template_id: 3,
					lists: [{ id: 1 }],
				},
			})),
			update: mock(async () => ({ data: {} })),
			updateStatus: mock(async ({ body }: { body: { status: string } }) => {
				currentStatus = body.status;
				return { data: true };
			}),
			create: mock(async () => ({
				data: { id: 11, name: "Cloned", status: "draft" },
			})),
			// clone snapshots existing same-name campaigns via list before create.
			list: mock(async () => ({
				data: { results: [], total: 0, per_page: 100, page: 1 },
			})),
		};
		const cliContext = {
			client: { campaign } as unknown as Pick<
				ListmonkClient,
				"campaign"
			>,
			output: output(),
		} satisfies CampaignsCliContext;

		await renderScheduleCampaign(cliContext, {
			id: 10,
			send_at: "2026-08-01T09:00:00Z",
			expected_updated_at: "2026-07-30T09:00:00Z",
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Campaign 10 scheduled for 2026-08-01T09:00:00Z",
		);

		// Listmonk's scheduler starts a scheduled campaign itself; unschedule
		// it back to draft to start it now.
		await renderUnscheduleCampaign(cliContext, {
			id: 10,
			expected_updated_at: "2026-07-30T09:00:00Z",
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Campaign 10 unscheduled (draft)",
		);
		await renderStartCampaign(cliContext, {
			id: 10,
			expected_updated_at: "2026-07-30T09:00:00Z",
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Campaign 10 started",
		);

		// Listmonk 6.2.0 cancels running or paused campaigns.
		await renderCancelCampaign(cliContext, {
			id: 10,
			expected_updated_at: "2026-07-30T09:00:00Z",
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Campaign 10 cancelled",
		);

		// Pause is exercised separately: reset to running, then pause.
		currentStatus = "running";
		await renderPauseCampaign(cliContext, {
			id: 10,
			expected_updated_at: "2026-07-30T09:00:00Z",
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Campaign 10 paused",
		);

		await renderCloneCampaign(cliContext, { id: 10, name: "Clone" });
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Campaign 10 cloned as 'Clone'",
		);

		await renderGetCampaignStats(cliContext, { id: 10 });
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Campaign 10 stats",
		);
	});

	test("renders subscriber bulk operations through the shared renderers", async () => {
		// The renderers delegate to the named shared invokers; the operations
		// package owns the chunking and dry-run logic. We assert the call
		// edges that anchor the CLI handler → renderer → invoker chain.
		const subscriber = {
			manageLists: mock(async () => ({ data: true })),
			manageBlocklist: mock(async () => ({ data: true })),
			// Unblocklisting patches each blocklisted subscriber to enabled.
			getById: mock(async ({ path }: { path: { id: number } }) => ({
				data: { id: path.id, status: "blocklisted" },
			})),
			patch: mock(async ({ path }: { path: { id: number } }) => ({
				data: { id: path.id, status: "enabled" },
			})),
		};
		const cliContext = {
			client: { subscriber } as unknown as Pick<
				ListmonkClient,
				"subscriber"
			>,
			output: output(),
		} satisfies SubscribersCliContext;

		await renderAddSubscribersToLists(cliContext, {
			subscriber_ids: [1, 2],
			list_ids: [10],
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Added 2 of 2 subscribers to lists",
		);

		await renderRemoveSubscribersFromLists(cliContext, {
			subscriber_ids: [1, 2],
			list_ids: [10],
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Removed 2 of 2 subscribers from lists",
		);

		await renderUnsubscribeSubscribersFromLists(cliContext, {
			subscriber_ids: [1, 2],
			list_ids: [10],
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Unsubscribed 2 of 2 subscribers from lists",
		);
		expect(subscriber.manageLists).toHaveBeenCalledWith({
			body: { action: "unsubscribe", ids: [1, 2], target_list_ids: [10] },
		});

		await renderBlocklistSubscribers(cliContext, {
			subscriber_ids: [1, 2],
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Blocklisted 2 of 2 subscribers",
		);

		await renderUnblocklistSubscribers(cliContext, {
			subscriber_ids: [1, 2],
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Unblocklisted 2 of 2 subscribers",
		);
		expect(subscriber.patch).toHaveBeenCalledTimes(2);
		expect(subscriber.manageBlocklist).toHaveBeenCalledTimes(1);
	});

	test("renders media uploads through the shared renderer", async () => {
		// 1x1 transparent PNG, base64-encoded.
		const pngBase64 =
			"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const upload = mock(async () => ({
			data: {
				id: 42,
				filename: "pixel.png",
				content_type: "image/png",
			},
		}));
		const cliContext = {
			client: { media: { upload } } as unknown as Pick<
				ListmonkClient,
				"media"
			>,
			output: output(),
		} satisfies MediaCliContext;

		await renderUploadMedia(cliContext, {
			base64: pngBase64,
			filename: "pixel.png",
			content_type: "image/png",
		});
		expect(cliContext.output.success).toHaveBeenCalledWith(
			"Media file uploaded: pixel.png",
		);
		expect(upload).toHaveBeenCalledTimes(1);
	});
});
