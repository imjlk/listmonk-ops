/**
 * Typed builders for the results the handwritten Listmonk client resolves
 * (packages/openapi/src/client/response.ts), so mocks can be typed with the
 * client method they replace instead of being cast to it. Because the mocks
 * are typed that way, a field the client adds to or renames in these shapes
 * fails type-checking at the mock; the commented casts below are the
 * exceptions.
 */

/**
 * Mirrors the client's `FlattenedResponse<T>`, which the
 * `@listmonk-ops/openapi` entry point does not re-export.
 */
export interface FlattenedResponse<T> {
	data: T;
	request: Request;
	response: Response;
}

/**
 * Mirrors the client's normalized `ListPayload<T>`, which the
 * `@listmonk-ops/openapi` entry point does not re-export.
 */
export interface ListPayload<T> {
	results: T[];
	total: number;
	per_page: number;
	page: number;
}

const TEST_API_URL = "http://listmonk.test/api";

function transport(status: number): Omit<FlattenedResponse<never>, "data"> {
	return {
		request: new Request(TEST_API_URL),
		response: new Response(null, { status }),
	};
}

export function okResponse<T>(data: T): FlattenedResponse<T> {
	return { data, ...transport(200) };
}

/**
 * A successful list result. Pagination fields left out default to what the
 * client's normalizeListResult fills in when Listmonk omits them: the result
 * count for `total` and `per_page`, and the first page.
 */
export function listResponse<T>(
	results: T[],
	pagination: Partial<Omit<ListPayload<T>, "results">> = {},
): FlattenedResponse<ListPayload<T>> {
	return okResponse({
		results,
		total: pagination.total ?? results.length,
		per_page: pagination.per_page ?? results.length,
		page: pagination.page ?? 1,
	});
}

/**
 * A list result whose payload lacks pagination fields. The client always
 * normalizes them, so only hand-built clients produce this shape; tests use
 * it to exercise the operations' own pagination fallbacks.
 */
export function unnormalizedListResponse<T>(
	payload: Partial<ListPayload<T>>,
): FlattenedResponse<ListPayload<T>> {
	// Deliberately narrower than the declared, normalized list payload.
	return okResponse(payload) as FlattenedResponse<ListPayload<T>>;
}

/**
 * A rejection as the generated client resolves it instead of throwing: the
 * parsed error body and the transport response, without data. Methods such
 * as `create` declare only a successful result, so production code checks
 * for `error` at runtime; the result is typed to fit any method.
 */
export function undeclaredErrorResponse(
	error: unknown,
	status: number,
): FlattenedResponse<never> {
	const envelope = { error, ...transport(status) };
	// The declared result types of these methods omit the error envelope.
	return envelope as unknown as FlattenedResponse<never>;
}

/**
 * A successful result without `data`, for the fallback that create
 * operations take when `data` is undefined. The declared result types require
 * `data`, and the generated transport resolves an empty 2xx body as
 * `data: {}`, so this models a defensive path.
 */
export function responseWithoutData(): FlattenedResponse<never> {
	return { data: undefined, ...transport(200) } as FlattenedResponse<never>;
}
