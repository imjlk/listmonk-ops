import { createClient, getLists, transactWithSubscriber } from "../sdk";

/**
 * Compile-time contract for the per-request `errorBody` option: generated
 * calls accept it in an object literal and reject an unknown mode.
 */
export async function errorBodyContract() {
	const client = createClient({ baseUrl: "https://example.com/api" });
	const sent = await transactWithSubscriber({
		client,
		body: { template_id: 1 },
		errorBody: "discard",
		parseAs: "stream",
	});
	const listed = await getLists({
		client,
		query: { page: 1 },
		errorBody: "auto",
	});
	client.setConfig({ errorBody: "discard" });

	await getLists({
		client,
		// @ts-expect-error errorBody is "auto" or "discard".
		errorBody: "drop",
	});

	return [sent.response?.status, listed.response?.status];
}
