/**
 * Data of an OpenAPI client result. The client resolves a failed request to
 * an `{ error }` envelope, also from methods whose declared result omits it,
 * so the envelope is checked at runtime.
 */
export function expectData<T>(
	result: { data: T } | { error: unknown },
	operation: string,
): T {
	if ("error" in result) {
		throw new Error(`${operation} failed: ${describeError(result.error)}`);
	}
	return result.data;
}

function describeError(error: unknown): string {
	// A rejected fetch (stack down, timeout, refused redirect) arrives as an
	// Error, which JSON.stringify renders as `{}`.
	if (error instanceof Error) {
		return error.cause instanceof Error
			? `${error.message}: ${error.cause.message}`
			: error.message;
	}
	return JSON.stringify(error) ?? String(error);
}
