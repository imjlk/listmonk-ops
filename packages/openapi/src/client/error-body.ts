import { createClient as createGeneratedClient } from "../../generated/client/client.gen";
import type {
	Client,
	ClientOptions,
	Config,
} from "../../generated/client/types.gen";

/**
 * How the SDK client treats the body of a non-success response.
 *
 * - `auto` (default): the generated client reads the whole body and returns it
 *   as `error`, parsed as JSON when possible.
 * - `discard`: the body is cancelled without being read and `error` becomes
 *   `{ status }`. The `response` still carries the status and headers, so a
 *   large or stalled error page cannot use memory or delay the status.
 */
export type ErrorBodyMode = "auto" | "discard";

/** Client-level and per-request option added by this package's `createClient`. */
export interface ErrorBodyConfig {
	errorBody?: ErrorBodyMode;
}

// The generated option types are augmented rather than edited, so
// `bun run generate` cannot undo this. Every generated call's options and
// `client.setConfig` extend `Config`, so an object literal such as
// `getLists({ client, errorBody: "discard" })` type-checks. Only clients made
// by this package's `createClient` act on the option.
declare module "../../generated/client/types.gen" {
	interface Config<T extends ClientOptions = ClientOptions> {
		/**
		 * How a non-success response body is handled: `"auto"` (default) or
		 * `"discard"`. Honored only by clients from `@listmonk-ops/openapi/sdk`'s
		 * `createClient`.
		 */
		errorBody?: ErrorBodyMode;
	}
}

/** The value `error` takes for a response whose body was discarded. */
export interface DiscardedErrorBody {
	status: number;
}

// Headers that describe the discarded body would be wrong on the placeholder.
const BODY_HEADERS = [
	"content-encoding",
	"content-length",
	"content-type",
	"transfer-encoding",
];
// Keyed by the request, which every interceptor of one call receives
// unchanged, so a later interceptor that clones or replaces the response does
// not lose the record.
const discardedStatuses = new WeakMap<Request, number>();

function assertErrorBodyMode(value: unknown): void {
	if (value !== undefined && value !== "auto" && value !== "discard") {
		throw new TypeError('errorBody must be "auto" or "discard".');
	}
}

function discardsErrorBody(options: unknown): boolean {
	return (
		typeof options === "object" &&
		options !== null &&
		(options as ErrorBodyConfig).errorBody === "discard"
	);
}

function discardResponseBody(response: Response, request: Request): Response {
	// Statuses outside 200-599 cannot be rebuilt, and success needs its body.
	if (response.ok || response.status < 200 || response.status > 599) {
		return response;
	}
	try {
		void response.body?.cancel().catch(() => undefined);
	} catch {
		// A locked or non-standard stream must not hide the status.
	}
	const headers = new Headers(response.headers);
	for (const name of BODY_HEADERS) headers.delete(name);
	const placeholder = new Response(null, {
		headers,
		status: response.status,
		statusText: response.statusText,
	});
	discardedStatuses.set(request, response.status);
	return placeholder;
}

/**
 * Creates the generated SDK client with an `errorBody` option.
 *
 * `errorBody: "discard"` (client-level, or per request through the options of
 * a call) cancels the body of every non-success response before the generated
 * parser reads it, even with `parseAs: "stream"`. `error` is then
 * `{ status }` and `response.status` keeps the HTTP status. The default,
 * `"auto"`, keeps the generated behavior unchanged. Success bodies are never
 * touched.
 */
export function createClient(config: Config & ErrorBodyConfig = {}): Client {
	assertErrorBodyMode(config.errorBody);
	const client = createGeneratedClient(config);
	client.interceptors.response.use((response, request, options) =>
		discardsErrorBody(options)
			? discardResponseBody(response, request)
			: response,
	);
	client.interceptors.error.use((error, _response, request) => {
		// The generated client throws the empty text of the placeholder. Any
		// other value is a failure of a later interceptor and passes through.
		const status = request === undefined ? undefined : discardedStatuses.get(request);
		return error === "" && status !== undefined
			? ({ status } satisfies DiscardedErrorBody)
			: error;
	});
	return client;
}
