import { type Mock, mock } from "bun:test";

/** A fetch handler with fetch's full parameter list. */
export type FetchHandler = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

export type FetchStub = Mock<FetchHandler> & typeof fetch;

/**
 * Records `handler` calls as a `typeof fetch`. Bun's fetch type also carries
 * `preconnect`, which webhook delivery never calls, so it is a no-op here.
 * Outbound delivery calls `fetcher(url, init)`, so recorded calls keep the
 * endpoint URL and the request init.
 */
export function fetchStub(handler: FetchHandler): FetchStub {
	return Object.assign(mock(handler), { preconnect() {} });
}
