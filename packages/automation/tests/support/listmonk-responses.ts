/**
 * Typed fixtures for the values the Listmonk client facade resolves. They
 * mirror packages/openapi/src/client/response.ts, whose types the
 * `@listmonk-ops/openapi` entry point does not re-export: the generated
 * client resolves an HTTP failure or a failed request as an `{ error }`
 * envelope instead of throwing, and every `list` result carries a normalized
 * page. Stubs are typed with the facade methods they replace, so a field the
 * client adds to or renames in these shapes fails type-checking where a
 * fixture is used; the commented casts below are the exceptions.
 */

const REQUEST_URL = "http://listmonk.test/api";

/** `FlattenedResponse<T>`: a successful read or mutation. */
export interface ListmonkResponse<T> {
	data: T;
	request: Request;
	response: Response;
}

/** `ListPayload<T>`: the normalized page of every `list` result. */
export interface ListmonkListPayload<T> {
	results: T[];
	total: number;
	per_page: number;
	page: number;
}

/**
 * `ErrorEnvelope`: `request` and `response` are optional, and a request that
 * failed before any response has no status.
 */
export interface ListmonkErrorResponse {
	error: unknown;
	request?: Request;
	response?: Response;
}

export function okResponse<T>(data: T, status = 200): ListmonkResponse<T> {
	return {
		data,
		request: new Request(REQUEST_URL),
		response: new Response(null, { status }),
	};
}

export function listResponse<T>(
	results: T[],
): ListmonkResponse<ListmonkListPayload<T>> {
	return okResponse({
		results,
		total: results.length,
		per_page: results.length,
		page: 1,
	});
}

/** An HTTP failure with `status`, or a failed request without one. */
export function errorResponse(
	error: unknown,
	status?: number,
): ListmonkErrorResponse {
	return {
		error,
		request: new Request(REQUEST_URL),
		response:
			status === undefined ? undefined : new Response(null, { status }),
	};
}

/** A failed `list` read: the client still normalizes `data` to an empty page. */
export function listErrorResponse<T = never>(
	error: unknown,
	status?: number,
): ListmonkErrorResponse & { data: ListmonkListPayload<T> } {
	return {
		...errorResponse(error, status),
		data: { results: [], total: 0, per_page: 0, page: 1 },
	};
}

/**
 * The failure envelope from a facade method whose declared type promises only
 * a success, such as `subscriber.manageLists`, for the runtime guards that
 * classify it.
 */
export function undeclaredErrorResponse(
	error: unknown,
	status?: number,
): ListmonkResponse<never> {
	// Runtime reality: the client resolves `{ error }` here although these
	// methods declare only `FlattenedResponse<T>`.
	return errorResponse(error, status) as unknown as ListmonkResponse<never>;
}

/** A success whose `data` is missing, for the empty-payload guards. */
export function missingDataResponse(): ListmonkResponse<never> {
	// No declared payload allows an undefined `data`; the guards handle it anyway.
	return okResponse(undefined as never);
}
