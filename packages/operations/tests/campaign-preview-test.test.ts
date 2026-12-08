import type { Campaign, ListmonkClient } from "@listmonk-ops/openapi";
import { describe, expect, mock, test } from "bun:test";
import {
	invokeArchiveCampaignOperation,
	invokeGetCampaignAnalyticsOperation,
	invokePreviewCampaignOperation,
	invokeTestCampaignOperation,
} from "../src/campaigns";
import { campaignAnalyticsRangeEnd } from "../src/campaign-analytics-date";
import { OperationExecutionError } from "../src/operation";
import { okResponse } from "./helpers/listmonk-responses";

type CampaignClient = Pick<ListmonkClient, "campaign">;
type CampaignMedia = NonNullable<Campaign["media"]>[number];

function campaignContext(
	methods: Partial<CampaignClient["campaign"]>,
): { client: CampaignClient } {
	return { client: { campaign: methods } as CampaignClient };
}

/**
 * Listmonk 6.2 keeps a deleted attachment on a campaign with a null id,
 * which the generated media type does not allow.
 */
function observedMedia(
	media: Omit<CampaignMedia, "id"> & { id: number | null },
): CampaignMedia {
	return media as CampaignMedia;
}

describe("campaign preview and test operations", () => {
	test("renders the stored campaign body through the preview operation", async () => {
		const preview = mock<CampaignClient["campaign"]["preview"]>(async () =>
			okResponse("<p>Hello {{ .Subscriber.Name }}</p>"),
		);

		await expect(
			invokePreviewCampaignOperation(campaignContext({ preview }), {
				id: "1",
			}),
		).resolves.toEqual({ html: "<p>Hello {{ .Subscriber.Name }}</p>" });
		expect(preview).toHaveBeenCalledWith({ path: { id: 1 } });
	});

	test("rejects a preview response that is not rendered HTML", async () => {
		const preview = mock(async () => ({ data: "" }));
		await expect(
			invokePreviewCampaignOperation(
				campaignContext({
					preview: preview as unknown as CampaignClient["campaign"]["preview"],
				}),
				{ id: 1 },
			),
		).rejects.toThrow("did not return rendered HTML");
	});

	test("derives the campaign form and sends the test message", async () => {
		const getById = mock<CampaignClient["campaign"]["getById"]>(async () =>
			okResponse({
				id: 1,
				name: "Test campaign",
				subject: "Welcome",
				lists: [{ id: 1 }, { id: 2 }],
				content_type: "richtext",
				template_id: 1,
				messenger: "email",
				from_email: "No Reply <noreply@yoursite.com>",
				body: "<p>Stored body</p>",
				altbody: "Stored plain-text alternative",
				headers: [{ "X-Campaign": "stored" }],
				// Listmonk 6.2 keeps a deleted attachment with a null id.
				media: [
					{ id: 3, filename: "brochure.pdf" },
					observedMedia({ id: null, filename: "deleted.png" }),
				],
			}),
		);
		const test = mock<CampaignClient["campaign"]["test"]>(async () =>
			okResponse(true),
		);

		await expect(
			invokeTestCampaignOperation(
				campaignContext({ getById, test }),
				{
					id: 1,
					subscribers: ["Reader@Example.com"],
					subject: "Override",
				},
			),
		).resolves.toEqual({
			id: 1,
			subscribers: ["reader@example.com"],
			sent: true,
		});

		expect(test).toHaveBeenCalledTimes(1);
		const request = test.mock.calls[0]?.[0];
		const form = request?.body;
		// The stored campaign supplies the required form fields; the caller
		// only overrides the subject, and the recipients ride the observed
		// `subscribers` key the upstream schema does not model.
		expect(form).toMatchObject({
			name: "Test campaign",
			subject: "Override",
			lists: [1, 2],
			content_type: "richtext",
			template_id: 1,
			messenger: "email",
			from_email: "No Reply <noreply@yoursite.com>",
			body: "<p>Stored body</p>",
			// The endpoint rebinds the campaign form, so the derived form
			// carries the stored plain-text alternative, custom headers, and
			// live attachments the test message must preserve.
			altbody: "Stored plain-text alternative",
			headers: [{ "X-Campaign": "stored" }],
			media: [3],
			subscribers: ["reader@example.com"],
		});
		// Without an override the handler renders the stored template.
		expect(request).not.toHaveProperty("query");
	});

	test("sends a template override as the query parameter 6.2 reads", async () => {
		const getById = mock<CampaignClient["campaign"]["getById"]>(async () =>
			okResponse({
				id: 1,
				name: "Test campaign",
				subject: "Welcome",
				lists: [{ id: 1 }],
				template_id: 1,
				body: "<p>Stored body</p>",
			}),
		);
		const test = mock<CampaignClient["campaign"]["test"]>(async () =>
			okResponse(true),
		);

		await invokeTestCampaignOperation(campaignContext({ getById, test }), {
			id: 1,
			subscribers: ["reader@example.com"],
			template_id: 9,
		});

		// c.FormValue("template_id") sees only the query string of a JSON
		// request, so the body copy alone would render template 1.
		expect(test).toHaveBeenCalledWith({
			path: { id: 1 },
			query: { template_id: 9 },
			body: expect.objectContaining({
				template_id: 9,
				media: [],
				subscribers: ["reader@example.com"],
			}),
		});
	});

	test("rejects invalid recipients before any request is issued", async () => {
		const getById = mock<CampaignClient["campaign"]["getById"]>(async () =>
			okResponse({}),
		);
		const test = mock<CampaignClient["campaign"]["test"]>(async () =>
			okResponse(true),
		);
		await expect(
			invokeTestCampaignOperation(campaignContext({ getById, test }), {
				id: 1,
				subscribers: ["not-an-email"],
			}),
		).rejects.toThrow();
		expect(test).not.toHaveBeenCalled();

		const tooMany = Array.from({ length: 11 }, (_, i) => `r${i}@example.com`);
		await expect(
			invokeTestCampaignOperation(campaignContext({ getById, test }), {
				id: 1,
				subscribers: tooMany,
			}),
		).rejects.toThrow();
		expect(test).not.toHaveBeenCalled();
	});

	test("surfaces a negative test-send acknowledgement", async () => {
		const getById = mock<CampaignClient["campaign"]["getById"]>(async () =>
			okResponse({
				id: 1,
				name: "N",
				subject: "S",
				lists: [{ id: 1 }],
				body: "b",
			}),
		);
		const test = mock<CampaignClient["campaign"]["test"]>(async () =>
			okResponse(false),
		);
		const error = await invokeTestCampaignOperation(
			campaignContext({ getById, test }),
			{ id: 1, subscribers: ["reader@example.com"] },
		).catch((failure: unknown) => failure);
		expect(error).toBeInstanceOf(OperationExecutionError);
		expect((error as Error).message).toContain("negative acknowledgement");
	});
});

describe("campaign analytics operation", () => {
	test("normalizes analytics rows and repeats campaign ids", async () => {
		const getAnalytics = mock(async () => ({
			data: [{ campaign_id: 1, count: 2, timestamp: "2026-09-01T00:00:00Z" }],
		}));

		await expect(
			invokeGetCampaignAnalyticsOperation(
				campaignContext({
					getAnalytics:
						getAnalytics as unknown as CampaignClient["campaign"]["getAnalytics"],
				}),
				{
					type: "views",
					from: "2026-08-01",
					to: "2026-09-01",
					campaign_ids: ["2", "1", "2"],
				},
			),
		).resolves.toEqual({
			type: "views",
			from: "2026-08-01",
			to: "2026-09-01",
			campaign_ids: [1, 2],
			results: [{ campaign_id: 1, count: 2, timestamp: "2026-09-01T00:00:00Z" }],
		});

		expect(getAnalytics).toHaveBeenCalledWith({
			path: { type: "views" },
			query: {
				from: "2026-08-01",
				to: "2026-09-01 23:59:59.999999",
				id: ["1", "2"],
			},
		});
	});

	test("includes the whole end day so a single-day range is not empty", async () => {
		// Listmonk filters `created_at <= to`; a bare end date would mean
		// midnight at the start of the day and drop every row recorded on it.
		expect(campaignAnalyticsRangeEnd("2026-09-26")).toBe(
			"2026-09-26 23:59:59.999999",
		);
		const getAnalytics = mock(async () => ({
			data: [{ url: "https://listmonk.app", count: 1 }],
		}));

		await expect(
			invokeGetCampaignAnalyticsOperation(
				campaignContext({
					getAnalytics:
						getAnalytics as unknown as CampaignClient["campaign"]["getAnalytics"],
				}),
				{
					type: "links",
					from: "2026-09-26",
					to: "2026-09-26",
					campaign_ids: [3],
				},
			),
		).resolves.toMatchObject({ from: "2026-09-26", to: "2026-09-26" });
		expect(getAnalytics).toHaveBeenCalledWith({
			path: { type: "links" },
			query: {
				from: "2026-09-26",
				to: "2026-09-26 23:59:59.999999",
				id: ["3"],
			},
		});
	});

	test("rejects malformed dates and oversized id sets before requests", async () => {
		const getAnalytics = mock(async () => ({ data: [] }));
		const context = campaignContext({
			getAnalytics: getAnalytics as unknown as CampaignClient["campaign"]["getAnalytics"],
		});

		await expect(
			invokeGetCampaignAnalyticsOperation(context, {
				type: "views",
				from: "08/01/2026",
				to: "2026-09-01",
				campaign_ids: [1],
			}),
		).rejects.toThrow();
		await expect(
			invokeGetCampaignAnalyticsOperation(context, {
				type: "views",
				from: "2026-08-01",
				to: "2026-09-01",
				campaign_ids: Array.from({ length: 21 }, (_, i) => i + 1),
			}),
		).rejects.toThrow();
		expect(getAnalytics).not.toHaveBeenCalled();
	});
});

describe("campaign archive operation", () => {
	test("toggles the archive page and echoes the state", async () => {
		const getById = mock(async () => ({
			data: {
				id: 1,
				archive: false,
				archive_slug: "spring-sale",
				archive_template_id: 4,
				archive_meta: { name: "Reader" },
			},
		}));
		const updateArchive = mock(async () => ({
			data: {
				archive: true,
				archive_template_id: 4,
				archive_slug: "spring-sale",
			},
		}));

		await expect(
			invokeArchiveCampaignOperation(
				campaignContext({
					getById: getById as unknown as CampaignClient["campaign"]["getById"],
					updateArchive:
						updateArchive as unknown as CampaignClient["campaign"]["updateArchive"],
				}),
				{ id: 1, archive: true },
			),
		).resolves.toMatchObject({
			id: 1,
			archive: true,
			archive_slug: "spring-sale",
		});
		// Listmonk rewrites the slug and meta on every toggle, so the stored
		// values are resent to keep public archive links working.
		expect(updateArchive).toHaveBeenCalledWith({
			path: { id: 1 },
			body: {
				archive: true,
				archive_slug: "spring-sale",
				archive_template_id: 4,
				archive_meta: { name: "Reader" },
			},
		});
	});

	test("resends empty archive fields for a campaign that never had them", async () => {
		const getById = mock(async () => ({
			data: { id: 2, archive: false, archive_slug: null, archive_meta: null },
		}));
		const updateArchive = mock(async () => ({ data: true }));

		await invokeArchiveCampaignOperation(
			campaignContext({
				getById: getById as unknown as CampaignClient["campaign"]["getById"],
				updateArchive:
					updateArchive as unknown as CampaignClient["campaign"]["updateArchive"],
			}),
			{ id: 2, archive: false },
		);

		expect(updateArchive).toHaveBeenCalledWith({
			path: { id: 2 },
			body: {
				archive: false,
				archive_slug: "",
				archive_template_id: 0,
				archive_meta: {},
			},
		});
	});

	test("uses explicit archive settings without requiring a campaign read", async () => {
		const updateArchive = mock(async () => ({ data: true }));

		await expect(
			invokeArchiveCampaignOperation(
				campaignContext({
					updateArchive:
						updateArchive as unknown as CampaignClient["campaign"]["updateArchive"],
				}),
				{
					id: 4,
					archive: true,
					archive_slug: "spring-sale",
					archive_template_id: 7,
					archive_meta: { heading: "Spring sale" },
				},
			),
		).resolves.toMatchObject({ id: 4, archive: true });
		expect(updateArchive).toHaveBeenCalledWith({
			path: { id: 4 },
			body: {
				archive: true,
				archive_slug: "spring-sale",
				archive_template_id: 7,
				archive_meta: { heading: "Spring sale" },
			},
		});
	});

	test("accepts null fields in Listmonk's normalized archive echo", async () => {
		const getById = mock(async () => ({
			data: {
				id: 3,
				archive: false,
				archive_slug: null,
				archive_template_id: null,
				archive_meta: null,
			},
		}));
		const updateArchive = mock(async () => ({
			data: {
				archive: true,
				archive_slug: null,
				archive_template_id: null,
				archive_meta: null,
			},
		}));

		await expect(
			invokeArchiveCampaignOperation(
				campaignContext({
					getById: getById as unknown as CampaignClient["campaign"]["getById"],
					updateArchive:
						updateArchive as unknown as CampaignClient["campaign"]["updateArchive"],
				}),
				{ id: 3, archive: true },
			),
		).resolves.toEqual({ id: 3, archive: true });
	});
});
