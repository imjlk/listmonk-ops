import type { CrudResult } from "../../index";

/**
 * The `data` of a successful client result. Client methods resolve a failure
 * as an `{ error }` result instead of rejecting, so a test that expects
 * success fails here with the error it got.
 */
export function successData<T>(result: CrudResult<T>): T {
	if ("error" in result) {
		throw new Error(
			`Expected a successful result, got an error: ${Bun.inspect(result.error)}`,
		);
	}
	return result.data;
}
