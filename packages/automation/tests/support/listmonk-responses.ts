import type {
	ErrorEnvelope,
	FlattenedResponse,
	ListPayload,
} from "@listmonk-ops/openapi";

/**
 * Typed fixtures for the values the Listmonk client facade resolves: the
 * generated client resolves an HTTP failure or a failed request as an
 * `{ error }` result instead of throwing, and every `list` result carries a
 * normalized page. Stubs are typed with the facade methods they replace, so a
 * field the client adds to or renames in these shapes fails type-checking
 * where a fixture is used; the commented cast below is the exception.
 */

const REQUEST_URL = "http://listmonk.test/api";

export function okResponse<T>(data: T, status = 200): FlattenedResponse<T> {
	return {
		data,
		request: new Request(REQUEST_URL),
		response: new Response(null, { status }),
	};
}

export function listResponse<T>(
	results: T[],
): FlattenedResponse<ListPayload<T>> {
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
): ErrorEnvelope {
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
): ErrorEnvelope & { data: ListPayload<T> } {
	return {
		...errorResponse(error, status),
		data: { results: [], total: 0, per_page: 0, page: 1 },
	};
}

/** A success whose `data` is missing, for the empty-payload guards. */
export function missingDataResponse(): FlattenedResponse<never> {
	// No declared payload allows an undefined `data`; the guards handle it anyway.
	return okResponse(undefined as never);
}
