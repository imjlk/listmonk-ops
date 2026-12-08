import { type Mock, mock } from "bun:test";

type FetchCall = (
	input: RequestInfo | URL,
	init?: RequestInit,
) => Promise<Response>;

/** A recorded `fetch` replacement accepted wherever `typeof fetch` is. */
export type FetchMock = Mock<FetchCall> & typeof fetch;

/**
 * Wraps a handler as a `fetch` mock that records every call. The handler gets
 * the caller's `Request` unchanged, or one built from a URL input and `init`.
 * Bun's `typeof fetch` also declares `fetch.preconnect`, stubbed as a no-op.
 */
export function mockFetch(
	handler: (request: Request, init?: RequestInit) => Promise<Response>,
): FetchMock {
	const fetchMock = mock<FetchCall>((input, init) =>
		handler(input instanceof Request ? input : new Request(input, init), init),
	);
	return Object.assign(fetchMock, { preconnect() {} });
}
