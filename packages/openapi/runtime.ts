import { createClient } from "./generated/client/client.gen";
import type { Client } from "./generated/client/types.gen";
import {
	transactWithSubscriber,
	getSubscriberById,
	getSubscribers,
	getListById,
	createSubscriber,
	manageSubscriberLists,
} from "./generated/sdk.gen";
import {
	executeMembershipInspection,
	executeMembershipReconciliation,
	MISSING_SUBSCRIBER,
	MembershipReconciliationError,
	validateMembershipDecision,
	validateMembershipLookup,
	type MembershipReadTransport,
	type MembershipTransport,
	type SubscriberMembershipDecision,
	type SubscriberMembershipInspectionResult,
	type SubscriberMembershipLookup,
	type SubscriberMembershipReconciliationResult,
} from "./src/runtime/subscriber-membership";
export type {
	SubscriberMembershipInspectionResult,
	SubscriberMembershipLookup,
	SubscriberMembershipReconciliationResult,
	SubscriberMembershipStatus,
} from "./src/runtime/subscriber-membership";

// Local domains such as `trainer@mailpit` are intentionally supported for
// private deployments and the repository's Mailpit test environment.
const EMAIL_DOMAIN_LABEL_PATTERN =
	/^(?:[\p{L}\p{N}]|[\p{L}\p{N}][\p{L}\p{N}-]{0,61}[\p{L}\p{N}])$/u;
const DOT_ATOM_LOCAL_PART_PATTERN = /^[^\s@\\",:;<>()[\]]+$/u;
const QUOTED_LOCAL_PART_PATTERN = /^"(?:[^"\\]|\\.)+"$/u;
const UNSAFE_DISPLAY_NAME_CHARACTER_PATTERN = /[\\",:;<>()[\]]/u;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f-\u009f]/u;
const PLAIN_TEXT_CONTROL_CHARACTER_PATTERN =
	/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/u;
const PRINTABLE_ASCII_PATTERN = /^[\u0020-\u007e]+$/u;
const INVISIBLE_IDENTIFIER_PATTERN = /\p{Default_Ignorable_Code_Point}/u;
const UNSAFE_URL_CHARACTER_PATTERN =
	/[%\\\u0000-\u001f\u007f-\u009f\u3002\uff0e\uff61]|\p{Default_Ignorable_Code_Point}/u;
const DEFAULT_TIMEOUT_MS = 30_000;
// Avoid the 32-bit timer overflow behavior used by Node-compatible runtimes.
const MAX_TIMEOUT_MS = 2_147_483_647;
const MAX_RECIPIENT_BYTES = 254;
const MAX_FROM_EMAIL_LENGTH = 512;
const MAX_MESSENGER_BYTES = 128;
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;
const LOOPBACK_HTTP_HOSTNAMES: ReadonlySet<string> = new Set([
	"127.0.0.1",
	"[::1]",
	"localhost",
]);
const MAX_SUBJECT_BYTES = 256;
const MAX_ALT_BODY_BYTES = 48 * 1024;
const MAX_ACKNOWLEDGEMENT_BYTES = 64 * 1024;
const MAX_TRANSACTIONAL_BODY_BYTES = 64 * 1024;
const MAX_TRANSACTIONAL_DATA_DEPTH = 32;
const MAX_TRANSACTIONAL_DATA_NODES = 2_048;
const MAX_TRANSACTIONAL_TEXT_UNITS = 64 * 1024;
const TRANSACTIONAL_REQUEST_FAILED_MESSAGE = "Listmonk request failed.";
const UTF8_ENCODER = new TextEncoder();

declare const runtimeClientBrand: unique symbol;

export interface ListmonkRuntimeClient {
	readonly [runtimeClientBrand]: true;
}

interface RegisteredRuntimeClientConfiguration {
	readonly apiBaseUrl: string;
	readonly authorization: string;
	readonly client: Client;
	readonly fetch: typeof globalThis.fetch;
}

const runtimeClientConfigurations = new WeakMap<
	ListmonkRuntimeClient,
	RegisteredRuntimeClientConfiguration
>();

export type ListmonkRuntimeErrorCode =
	| "aborted"
	| "delivery_rejected"
	| "invalid_configuration"
	| "invalid_inspection"
	| "invalid_message"
	| "invalid_reconciliation"
	| "provider_state_unknown"
	| "membership_rejected"
	| "request_failed"
	| "timed_out";

export type ListmonkRuntimeFailureReason =
	| "aborted"
	| "client_exception"
	| "http_error"
	| "invalid_acknowledgement"
	| "missing_response"
	| "network_error"
	| "negative_acknowledgement"
	| "response_parse_failed"
	| "timed_out";

export class ListmonkRuntimeError extends Error {
	public readonly code: ListmonkRuntimeErrorCode;
	public readonly reason: ListmonkRuntimeFailureReason | undefined;
	public readonly status: number | undefined;
	/**
	 * Set only on errors from `sendExternalTransactionalEmail`:
	 * `not_started` when this call never invoked Fetch, `rejected` for an
	 * explicit `data: false` acknowledgement, and `unknown` for every other
	 * failure after Fetch started, where the message may have been delivered.
	 */
	public readonly sendOutcome: ListmonkSendOutcome | undefined;

	public constructor(
		code: ListmonkRuntimeErrorCode,
		message: string,
		options: {
			status?: number;
			reason?: ListmonkRuntimeFailureReason;
			sendOutcome?: ListmonkSendOutcome;
		} = {},
	) {
		super(message);
		this.name = "ListmonkRuntimeError";
		this.code = code;
		this.reason = options.reason;
		this.status = options.status;
		this.sendOutcome = options.sendOutcome;
	}
}

/** HTTP authorization scheme used for the Listmonk API credentials. */
export type ListmonkRuntimeAuthScheme = "basic" | "token";

export interface ListmonkApiBaseUrlOptions {
	/**
	 * Accept `http:` for the exact loopback hosts `localhost`, `127.0.0.1` and
	 * `[::1]`. Intended for local test servers; HTTPS stays the default and
	 * every other host must still use HTTPS.
	 */
	allowLoopbackHttp?: boolean;
}

export interface ListmonkRuntimeClientOptions extends ListmonkApiBaseUrlOptions {
	/** Listmonk origin or mount path. `/api` is appended when absent. */
	baseUrl: string;
	username: string;
	accessToken: string;
	/**
	 * Authorization scheme. `token` (the default) sends Listmonk's
	 * `token username:token` value; `basic` sends HTTP Basic credentials built
	 * from the same username and access token.
	 */
	authScheme?: ListmonkRuntimeAuthScheme;
	fetch?: typeof globalThis.fetch;
}

export interface ExternalTransactionalEmailInput {
	client: ListmonkRuntimeClient;
	templateId: number;
	recipient: string;
	/** Optional rendered message format. Listmonk defaults to HTML when omitted. */
	contentType?: "html" | "markdown" | "plain";
	/** Optional plain-text alternative for multipart HTML email. */
	altBody?: string;
	/** Optional Listmonk From override, as an address or `Display Name <address>`. */
	fromEmail?: string;
	/** Optional exact Listmonk messenger name. */
	messenger?: string;
	subject?: string;
	data?: Record<string, unknown>;
	signal?: AbortSignal;
	/** Positive timeout in milliseconds. Defaults to 30 seconds. */
	timeoutMs?: number;
	/**
	 * Optional value for the HTTP `Idempotency-Key` request header, 1 to 255
	 * printable ASCII characters. It applies to this call only, so reuse the same
	 * key when retrying one send and use a new key for each distinct message.
	 * Whether duplicates are suppressed depends on the receiving server or
	 * gateway; Listmonk itself ignores the header.
	 */
	idempotencyKey?: string;
	/**
	 * Optional diagnostics callback, called once when this call has its final
	 * result. It receives only bounded fields, never message content,
	 * credentials, URLs, raw headers or exception text. Its return value is
	 * ignored: a callback that throws, rejects or never settles cannot change or
	 * delay the send result. Attach trace context through the closure.
	 */
	onComplete?: (completion: ExternalTransactionalEmailCompletion) => unknown;
}

/** Whether a failed send can have reached Listmonk. */
export type ListmonkSendOutcome = "not_started" | "rejected" | "unknown";

export interface ExternalTransactionalEmailCompletion {
	/** `accepted` on success, otherwise the `ListmonkRuntimeError` code. */
	readonly code: "accepted" | ListmonkRuntimeErrorCode;
	/** HTTP status when a response was received. */
	readonly status?: number;
	/** Set on failures, with the same value as the error's `sendOutcome`. */
	readonly sendOutcome?: ListmonkSendOutcome;
	/** Whole milliseconds from the call to its final result. */
	readonly elapsedMs: number;
	/**
	 * The response's `X-Request-ID` when it is 1 to 128 characters of
	 * `A-Z a-z 0-9 . _ -`, from a non-redirect response of the configured
	 * origin. Omitted otherwise.
	 */
	readonly requestId?: string;
}

export interface ExternalTransactionalEmailResult {
	readonly sent: true;
	readonly status: number;
}

/**
 * Normalizes a Listmonk origin or mount path to its API base URL.
 *
 * Credentials, query strings, and fragments are rejected so a caller cannot
 * accidentally place secrets or request-specific state in every SDK URL.
 */
export function normalizeListmonkApiBaseUrl(
	baseUrl: string,
	options?: ListmonkApiBaseUrlOptions,
): string {
	const allowLoopbackHttp = readAllowLoopbackHttp(options);
	const value = exactNonEmpty(
		baseUrl,
		"Listmonk base URL",
		"invalid_configuration",
	);
	const authority = /^[a-z][a-z\d+.-]*:\/\/([^/?#]+)/iu.exec(value)?.[1];
	if (authority === undefined) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk base URL must use a standard absolute URL authority.",
		);
	}
	if (
		!value.isWellFormed() ||
		UNSAFE_URL_CHARACTER_PATTERN.test(value) ||
		/(?:^|\/)\.{1,2}(?:\/|[?#]|$)/u.test(value)
	) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk base URL contains unsupported characters or path segments.",
		);
	}
	let parsed: URL;
	try {
		parsed = new URL(value);
	} catch {
		// Do not chain the URL parser error: its message may repeat an input
		// that accidentally contained credentials.
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk base URL must be an absolute HTTPS URL.",
		);
	}
	if (
		parsed.protocol !== "https:" &&
		!(
			allowLoopbackHttp &&
			parsed.protocol === "http:" &&
			LOOPBACK_HTTP_HOSTNAMES.has(parsed.hostname)
		)
	) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			allowLoopbackHttp
				? "Listmonk base URL must use HTTPS, or HTTP on a loopback host."
				: "Listmonk base URL must use HTTPS for token-authenticated traffic.",
		);
	}
	// `URL.search`/`URL.hash` are empty for a bare trailing `?` or `#`, which
	// would otherwise survive serialization and produce `/api?/tx`.
	if (
		parsed.username !== "" ||
		parsed.password !== "" ||
		parsed.search !== "" ||
		parsed.hash !== "" ||
		/[?#]/u.test(value)
	) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk base URL must not include credentials, a query, or a fragment.",
		);
	}

	const path = parsed.pathname.replace(/\/+$/u, "");
	parsed.pathname = path.endsWith("/api") ? path : `${path}/api`;
	return parsed.toString().replace(/\/$/u, "");
}

function readAllowLoopbackHttp(
	options: ListmonkApiBaseUrlOptions | undefined,
): boolean {
	if (options === undefined) return false;
	let allowLoopbackHttp: unknown;
	try {
		if (typeof options !== "object" || options === null) throw new TypeError();
		allowLoopbackHttp = options.allowLoopbackHttp;
	} catch {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk base URL options could not be read.",
		);
	}
	if (allowLoopbackHttp !== undefined && typeof allowLoopbackHttp !== "boolean") {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk allowLoopbackHttp must be a boolean.",
		);
	}
	return allowLoopbackHttp === true;
}

/** Creates Listmonk's API-token authorization value without logging secrets. */
export function createListmonkTokenAuthorization(
	username: string,
	accessToken: string,
): string {
	return `token ${validatedCredentialPair(username, accessToken)}`;
}

function createListmonkBasicAuthorization(
	username: string,
	accessToken: string,
): string {
	// Both parts are printable ASCII, so `btoa` cannot see a wider character.
	return `Basic ${btoa(validatedCredentialPair(username, accessToken))}`;
}

function validatedCredentialPair(username: string, accessToken: string): string {
	const safeUsername = exactNonEmpty(
		username,
		"Listmonk username",
		"invalid_configuration",
	);
	const safeToken = exactNonEmpty(
		accessToken,
		"Listmonk access token",
		"invalid_configuration",
	);
	if (safeUsername.includes(":")) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk username must not contain a colon.",
		);
	}
	if (
		CONTROL_CHARACTER_PATTERN.test(safeUsername) ||
		CONTROL_CHARACTER_PATTERN.test(safeToken) ||
		INVISIBLE_IDENTIFIER_PATTERN.test(safeUsername) ||
		INVISIBLE_IDENTIFIER_PATTERN.test(safeToken)
	) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk credentials must not contain control or invisible formatting characters.",
		);
	}
	if (
		!PRINTABLE_ASCII_PATTERN.test(safeUsername) ||
		!PRINTABLE_ASCII_PATTERN.test(safeToken)
	) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Listmonk credentials must contain only printable ASCII characters.",
		);
	}
	return `${safeUsername}:${safeToken}`;
}

/**
 * Creates an opaque handle around the minimal generated SDK client for
 * Fetch-compatible runtimes. This entrypoint does not import the Node/Bun
 * enhanced client or file stores.
 */
export function createListmonkRuntimeClient(
	options: ListmonkRuntimeClientOptions,
): ListmonkRuntimeClient {
	if (typeof options !== "object" || options === null) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Runtime client options are required.",
		);
	}
	const clientOptions = snapshotRuntimeClientOptions(options);
	const apiBaseUrl = normalizeListmonkApiBaseUrl(clientOptions.baseUrl, {
		allowLoopbackHttp: clientOptions.allowLoopbackHttp,
	});
	const authScheme = clientOptions.authScheme ?? "token";
	if (authScheme !== "token" && authScheme !== "basic") {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			'Listmonk authScheme must be "token" or "basic".',
		);
	}
	const authorization = (
		authScheme === "basic"
			? createListmonkBasicAuthorization
			: createListmonkTokenAuthorization
	)(clientOptions.username, clientOptions.accessToken);
	const runtimeFetch = clientOptions.fetch ?? globalThis.fetch;
	if (typeof runtimeFetch !== "function") {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Runtime client requires Fetch.",
		);
	}
	let client: Client;
	try {
		client = createClient({
			baseUrl: apiBaseUrl,
			headers: {
				Authorization: authorization,
			},
			fetch: runtimeFetch,
		});
	} catch {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Runtime client initialization failed.",
		);
	}
	const runtimeHandle = Object.freeze({}) as ListmonkRuntimeClient;
	runtimeClientConfigurations.set(runtimeHandle, {
		apiBaseUrl,
		authorization,
		client,
		fetch: runtimeFetch,
	});
	return runtimeHandle;
}

/**
 * Sends one transactional email without creating or updating a subscriber.
 *
 * The helper fails closed unless Listmonk returns an explicit `data: true`
 * acknowledgement. Remote response bodies and recipient data are never copied
 * into the stable error surface.
 *
 * This operation is non-idempotent: a retry after a transient failure may
 * send a duplicate email. Callers own retry and idempotency decisions. Pass
 * `idempotencyKey` to send an `Idempotency-Key` header for a gateway that
 * suppresses duplicates; Listmonk itself does not. An
 * `aborted` or `timed_out` result is also ambiguous and does not prove the
 * message was unsent. Requests time out after 30 seconds unless overridden.
 */
export async function sendExternalTransactionalEmail(
	input: ExternalTransactionalEmailInput,
): Promise<ExternalTransactionalEmailResult> {
	return sendExternalTransactionalEmailWith(input, undefined);
}

/** Input of a sender made by `defineTransactionalTemplate`. */
export type TransactionalTemplateEmailInput<TData extends Record<string, unknown>> =
	Omit<ExternalTransactionalEmailInput, "data" | "templateId"> & {
		/** Required template data, checked by the template's validator. */
		data: TData;
		/** The template ID is bound by the definition and cannot be overridden. */
		templateId?: never;
	};

export interface TransactionalTemplateDefinition<
	TData extends Record<string, unknown>,
> {
	/** Positive Listmonk template ID that this sender always uses. */
	templateId: number;
	/**
	 * Type guard for the data that the template reads. It runs on a snapshot of
	 * the caller's data, and that same snapshot is what is sent.
	 */
	validate: (data: Record<string, unknown>) => data is TData;
}

interface TransactionalTemplateBinding {
	readonly templateId: number;
	readonly validate: (data: Record<string, unknown>) => boolean;
}

/**
 * Binds a template ID to a caller-supplied type guard and returns a sender
 * whose `data` type is inferred from the guard.
 *
 * Each call snapshots the data once, runs the guard on that snapshot and sends
 * the same values, so a getter that changes between reads cannot change the
 * validated payload. Data that fails the guard, or a guard that throws, is an
 * `invalid_message` error before Fetch (`sendOutcome: "not_started"`), with no
 * data values or guard exception text in it. All checks of
 * `sendExternalTransactionalEmail` (JSON structure, size and the other fields)
 * still apply, even to data the guard accepts.
 */
export function defineTransactionalTemplate<TData extends Record<string, unknown>>(
	definition: TransactionalTemplateDefinition<TData>,
): (
	input: TransactionalTemplateEmailInput<TData>,
) => Promise<ExternalTransactionalEmailResult> {
	let templateId: unknown;
	let validate: unknown;
	try {
		templateId = definition.templateId;
		validate = definition.validate;
	} catch {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Transactional template definition could not be read.",
		);
	}
	if (!Number.isSafeInteger(templateId) || (templateId as number) <= 0) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Transactional template ID must be a positive safe integer.",
		);
	}
	if (typeof validate !== "function") {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Transactional template validate must be a function.",
		);
	}
	const binding: TransactionalTemplateBinding = Object.freeze({
		templateId: templateId as number,
		validate: validate as TransactionalTemplateBinding["validate"],
	});
	return (input) =>
		sendExternalTransactionalEmailWith(
			// The bound template ID is filled in after the input is snapshotted.
			input as unknown as ExternalTransactionalEmailInput,
			binding,
		);
}

async function sendExternalTransactionalEmailWith(
	input: ExternalTransactionalEmailInput,
	binding: TransactionalTemplateBinding | undefined,
): Promise<ExternalTransactionalEmailResult> {
	const startedAt = monotonicNow();
	const tracker: TransactionalSendTracker = {
		fetchStarted: false,
		requestId: undefined,
		responseStatus: undefined,
		settled: false,
	};
	let onComplete: ExternalTransactionalEmailInput["onComplete"];
	try {
		if (typeof input !== "object" || input === null) {
			throw new ListmonkRuntimeError(
				"invalid_message",
				"Transactional input is required.",
			);
		}
		const message = snapshotTransactionalInput(input);
		// Keep a valid callback before any later validation, so a rejection such
		// as a bound sender's template ID override still reports completion.
		if (typeof message.onComplete === "function") {
			onComplete = message.onComplete;
		}
		if (binding !== undefined) {
			if (message.templateId !== undefined) {
				throw new ListmonkRuntimeError(
					"invalid_message",
					"Transactional template ID is bound by the template definition.",
				);
			}
			message.templateId = binding.templateId;
		}
		if (message.onComplete !== undefined && typeof message.onComplete !== "function") {
			throw new ListmonkRuntimeError(
				"invalid_message",
				"Transactional onComplete must be a function.",
			);
		}
		onComplete = message.onComplete;
		const result = await sendTransactionalSnapshot(
			message,
			tracker,
			binding?.validate,
		);
		tracker.settled = true;
		notifyTransactionalCompletion(onComplete, {
			code: "accepted",
			status: result.status,
			elapsedMs: elapsedSince(startedAt),
			...(tracker.requestId === undefined ? {} : { requestId: tracker.requestId }),
		});
		return result;
	} catch (error: unknown) {
		tracker.settled = true;
		const failure = withSendOutcome(error, tracker);
		// A timeout or abort while reading the body has no error status, but a
		// response was received; report its status to the hook.
		const completionStatus = failure.status ?? tracker.responseStatus;
		notifyTransactionalCompletion(onComplete, {
			code: failure.code,
			...(completionStatus === undefined ? {} : { status: completionStatus }),
			...(failure.sendOutcome === undefined
				? {}
				: { sendOutcome: failure.sendOutcome }),
			elapsedMs: elapsedSince(startedAt),
			...(tracker.requestId === undefined ? {} : { requestId: tracker.requestId }),
		});
		throw failure;
	}
}

interface TransactionalSendTracker {
	/** Set immediately before this call invokes the caller's Fetch. */
	fetchStarted: boolean;
	requestId: string | undefined;
	/** Status of a received, non-redirect response of the configured origin. */
	responseStatus: number | undefined;
	/** Once set, a late generated request can no longer reach Fetch. */
	settled: boolean;
}

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/u;

function withSendOutcome(
	error: unknown,
	tracker: TransactionalSendTracker,
): ListmonkRuntimeError {
	const runtimeError =
		error instanceof ListmonkRuntimeError
			? error
			: new ListmonkRuntimeError(
					"request_failed",
					TRANSACTIONAL_REQUEST_FAILED_MESSAGE,
					{ reason: "client_exception" },
				);
	const sendOutcome: ListmonkSendOutcome = !tracker.fetchStarted
		? "not_started"
		: runtimeError.code === "delivery_rejected"
			? "rejected"
			: "unknown";
	return new ListmonkRuntimeError(
		runtimeError.code,
		runtimeError.code === "aborted" && sendOutcome === "not_started"
			? TRANSACTIONAL_ABORTED_NOT_STARTED_MESSAGE
			: runtimeError.message,
		{
			...(runtimeError.reason === undefined ? {} : { reason: runtimeError.reason }),
			...(runtimeError.status === undefined ? {} : { status: runtimeError.status }),
			sendOutcome,
		},
	);
}

function notifyTransactionalCompletion(
	callback: ExternalTransactionalEmailInput["onComplete"],
	completion: ExternalTransactionalEmailCompletion,
): void {
	if (callback === undefined) return;
	try {
		const returned: unknown = callback(Object.freeze(completion));
		if (
			(typeof returned === "object" || typeof returned === "function") &&
			returned !== null &&
			typeof (returned as PromiseLike<unknown>).then === "function"
		) {
			// Observe a rejection without waiting for the callback.
			Promise.resolve(returned).catch(() => undefined);
		}
	} catch {
		// Diagnostics must not change the outcome of a non-idempotent send.
	}
}

function readRequestId(response: Response): string | undefined {
	try {
		const value = response.headers.get("X-Request-ID");
		return value !== null && REQUEST_ID_PATTERN.test(value) ? value : undefined;
	} catch {
		return undefined;
	}
}

function monotonicNow(): number {
	return typeof performance === "object" && typeof performance?.now === "function"
		? performance.now()
		: Date.now();
}

function elapsedSince(startedAt: number): number {
	const elapsed = Math.round(monotonicNow() - startedAt);
	return Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0;
}

async function sendTransactionalSnapshot(
	message: ExternalTransactionalEmailInput,
	tracker: TransactionalSendTracker,
	validateData?: (data: Record<string, unknown>) => boolean,
): Promise<ExternalTransactionalEmailResult> {
	const {
		altBody: inputAltBody,
		client,
		contentType: inputContentType,
		data: inputData,
		fromEmail: inputFromEmail,
		idempotencyKey: inputIdempotencyKey,
		messenger: inputMessenger,
		recipient: inputRecipient,
		signal,
		subject: inputSubject,
		templateId,
		timeoutMs: inputTimeoutMs,
	} = message;
	if (signal !== undefined && !isAbortSignalLike(signal)) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional signal must be an AbortSignal.",
		);
	}
	if (signalIsAborted(signal)) {
		throw transactionalAbortedError();
	}
	const runtimeConfiguration = resolveRuntimeClientConfiguration(client);
	const timeoutMs = inputTimeoutMs ?? DEFAULT_TIMEOUT_MS;
	if (
		!Number.isSafeInteger(timeoutMs) ||
		timeoutMs <= 0 ||
		timeoutMs > MAX_TIMEOUT_MS
	) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			`Transactional timeout must be an integer between 1 and ${MAX_TIMEOUT_MS} milliseconds.`,
		);
	}
	if (!Number.isSafeInteger(templateId) || templateId <= 0) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional template ID must be a positive safe integer.",
		);
	}
	const recipient = exactNonEmpty(
		inputRecipient,
		"Transactional recipient",
		"invalid_message",
	);
	if (!isValidEmailAddress(recipient)) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional recipient must be one well-formed email address.",
		);
	}
	const fromEmail = optionalFromEmailValue(inputFromEmail);
	const messenger = optionalMessengerValue(inputMessenger);
	const idempotencyKey = optionalIdempotencyKeyValue(inputIdempotencyKey);
	const subject = optionalSubjectValue(inputSubject, "Transactional subject");
	const contentType = optionalContentTypeValue(inputContentType);
	const altBody = optionalAltBodyValue(inputAltBody);
	const data = snapshotTransactionalData(inputData);
	if (validateData !== undefined) {
		let valid = false;
		try {
			valid = data !== undefined && validateData(data) === true;
		} catch {
			// The guard's exception text may quote the data; drop it.
		}
		if (!valid) {
			throw new ListmonkRuntimeError(
				"invalid_message",
				"Transactional data does not match the template's type.",
			);
		}
		// The guard ran on this snapshot, so check that it left it serializable
		// within the same limits before the snapshot is sent.
		validateTransactionalDataStructure(data);
	}
	const abortContext = createTransactionalAbortContext(signal, timeoutMs);

	const result = await (async () => {
		try {
			const preflightAbortError = classifyTransactionalAbortError(
				undefined,
				abortContext,
				timeoutMs,
			);
			if (preflightAbortError !== undefined) throw preflightAbortError;
			const body = {
			template_id: templateId,
			subscriber_mode: "external" as const,
			subscriber_emails: [recipient],
			...(contentType === undefined ? {} : { content_type: contentType }),
			...(altBody === undefined ? {} : { altbody: altBody }),
			...(fromEmail === undefined ? {} : { from_email: fromEmail }),
			...(messenger === undefined ? {} : { messenger }),
			...(subject === undefined ? {} : { subject }),
			...(data === undefined ? {} : { data }),
			};
			// Validate locally before the SDK can wrap serialization failures as transport errors.
			const serializedBody = serializeTransactionalBody(body);
			return await Promise.race([
				transactWithSubscriber({
					baseUrl: runtimeConfiguration.apiBaseUrl,
					bodySerializer: () => serializedBody,
					client: runtimeConfiguration.client,
					fetch: normalizeRuntimeResponseBody(runtimeConfiguration.fetch, tracker),
					headers: {
						Authorization: runtimeConfiguration.authorization,
						...(idempotencyKey === undefined
							? {}
							: { "Idempotency-Key": idempotencyKey }),
					},
					// Redirects must never replay this non-idempotent body outside the
					// validated Listmonk origin. Parse as text so malformed successful
					// responses can be projected without losing their HTTP status.
					// Workerd rejects RequestInit.redirect="error" while constructing
					// the generated Request. Manual mode is the portable fail-closed
					// equivalent because the response boundary below rejects redirects.
					redirect: "manual",
					parseAs: "text",
					requestValidator: undefined,
					responseStyle: "fields",
					responseTransformer: undefined,
					responseValidator: undefined,
					signal: abortContext.signal,
					throwOnError: false,
					body,
				}),
				abortContext.interruption,
			]);
		} catch (error: unknown) {
			if (error instanceof ListmonkRuntimeError) throw error;
			const abortError = classifyTransactionalAbortError(
				error,
				abortContext,
				timeoutMs,
			);
			if (abortError !== undefined) throw abortError;
			// Generated response handling and interceptors can throw values that
			// include a remote body. Do not copy or chain them into the stable error.
			throw new ListmonkRuntimeError(
				"request_failed",
				TRANSACTIONAL_REQUEST_FAILED_MESSAGE,
				{ reason: "client_exception" },
			);
		} finally {
			abortContext.cleanup();
		}
	})();
	const completedAbortError = classifyTransactionalAbortError(
		undefined,
		abortContext,
		timeoutMs,
	);
	if (completedAbortError !== undefined) throw completedAbortError;
	const status = result.response?.status;
	if (result.error !== undefined) {
		if (status === undefined) {
			const abortError = classifyTransactionalAbortError(
				result.error,
				abortContext,
				timeoutMs,
			);
			if (abortError !== undefined) throw abortError;
		}
		throw new ListmonkRuntimeError(
			"request_failed",
			TRANSACTIONAL_REQUEST_FAILED_MESSAGE,
			{
				...(status === undefined ? {} : { status }),
				reason: status === undefined ? "network_error" : "http_error",
			},
		);
	}
	if (status === undefined) {
		throw new ListmonkRuntimeError(
			"request_failed",
			TRANSACTIONAL_REQUEST_FAILED_MESSAGE,
			{ reason: "missing_response" },
		);
	}
	const acknowledgement = parseTransactionalAcknowledgement(
		result.data,
		status,
	);
	if (typeof acknowledgement !== "boolean") {
		throw new ListmonkRuntimeError(
			"request_failed",
			"Listmonk response had no valid acknowledgement.",
			{ status, reason: "invalid_acknowledgement" },
		);
	}
	if (!acknowledgement) {
		throw new ListmonkRuntimeError(
			"delivery_rejected",
			"Listmonk rejected the transactional message.",
			{ status, reason: "negative_acknowledgement" },
		);
	}
	return { sent: true, status };
}

function parseTransactionalAcknowledgement(
	responseData: unknown,
	status: number,
): unknown {
	let parsed: unknown;
	try {
		if (typeof responseData !== "string") throw new TypeError();
		parsed = responseData.length === 0 ? {} : JSON.parse(responseData);
	} catch {
		throw new ListmonkRuntimeError(
			"request_failed",
			TRANSACTIONAL_REQUEST_FAILED_MESSAGE,
			{ status, reason: "response_parse_failed" },
		);
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return undefined;
	}
	return (parsed as { data?: unknown }).data;
}

function optionalIdempotencyKeyValue(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	const key = exactNonEmpty(
		value,
		"Transactional idempotency key",
		"invalid_message",
	);
	if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH || !PRINTABLE_ASCII_PATTERN.test(key)) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			`Transactional idempotency key must be 1 to ${MAX_IDEMPOTENCY_KEY_LENGTH} printable ASCII characters.`,
		);
	}
	return key;
}

function resolveRuntimeClientConfiguration(
	client: ListmonkRuntimeClient,
): RegisteredRuntimeClientConfiguration {
	const registered = runtimeClientConfigurations.get(client);
	if (registered === undefined) {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Transactional email requires a runtime client.",
		);
	}
	return registered;
}

const TRANSACTIONAL_ABORTED_NOT_STARTED_MESSAGE =
	"Request was aborted before it was sent.";

function transactionalAbortedError(): ListmonkRuntimeError {
	return new ListmonkRuntimeError(
		"aborted",
		"Request was aborted; delivery is unknown.",
		{ reason: "aborted" },
	);
}

function transactionalTimeoutError(timeoutMs: number): ListmonkRuntimeError {
	return new ListmonkRuntimeError(
		"timed_out",
		`Request timed out after ${timeoutMs} ms; delivery is unknown.`,
		{ reason: "timed_out" },
	);
}

type TransactionalAbortKind = "caller" | "timeout";

interface TransactionalAbortContext {
	readonly signal: AbortSignal;
	readonly kind: () => TransactionalAbortKind | undefined;
	readonly interruption: Promise<never>;
	readonly cleanup: () => void;
}

function classifyTransactionalAbortError(
	error: unknown,
	context: TransactionalAbortContext,
	timeoutMs: number,
): ListmonkRuntimeError | undefined {
	const kind = context.kind();
	if (kind === "timeout") {
		return transactionalTimeoutError(timeoutMs);
	}
	if (kind === "caller") {
		return transactionalAbortedError();
	}
	const name = safeErrorName(error);
	if (name === "TimeoutError") return transactionalTimeoutError(timeoutMs);
	if (name === "AbortError") return transactionalAbortedError();
	return undefined;
}

function normalizeRuntimeResponseBody(
	fetchImplementation: typeof globalThis.fetch,
	tracker?: TransactionalSendTracker,
): typeof globalThis.fetch {
	return (async (request, init) => {
		if (tracker !== undefined) {
			// Never start a send after this call settled or was interrupted, so
			// "not_started" stays a guarantee that Fetch was not invoked.
			if (request instanceof Request && request.signal.aborted) {
				throw abortReason(request.signal);
			}
			if (tracker.settled) throw new TypeError();
			tracker.fetchStarted = true;
		}
		const response = await fetchImplementation(request, {
			...init,
			redirect: "manual",
		});
		const requestUrl = request instanceof Request
			? request.url
			: String(request);
		// An opaque or already followed redirect hides where the request went,
		// so it stays a transport failure without a status.
		if (
			response.type === "opaqueredirect" ||
			response.redirected ||
			(response.url && response.url !== requestUrl)
		) {
			void response.body?.cancel().catch(() => undefined);
			throw new TypeError();
		}
		// Any other non-success status, including a visible 3xx under
		// `redirect: "manual"`, keeps its status and drops its body and Location.
		// A refused redirect is then an HTTP error, not a connection failure that
		// a caller might retry by replaying a write.
		if (
			tracker !== undefined &&
			!tracker.settled &&
			(response.status < 300 || response.status >= 400)
		) {
			tracker.requestId = readRequestId(response);
			tracker.responseStatus = response.status;
		}
		if (!response.ok) {
			void response.body?.cancel().catch(() => undefined);
			return new Response(null, { status: response.status });
		}
		if (response.status === 204 || response.status === 205) {
			return new Response(null, { status: response.status });
		}
		try {
			const body = await readBoundedAcknowledgementBody(
				response,
				request instanceof Request ? request.signal : undefined,
			);
			return new Response(body ?? "{", { status: response.status });
		} catch {
			if (request instanceof Request && request.signal.aborted) {
				throw abortReason(request.signal);
			}
			// A local malformed sentinel lets acknowledgement parsing preserve the
			// accepted-but-unreadable HTTP status without exposing a remote body.
			return new Response("{", { status: response.status });
		}
	}) as typeof globalThis.fetch;
}

async function readBoundedAcknowledgementBody(
	response: Response,
	signal: AbortSignal | undefined,
): Promise<string | undefined> {
	if (response.body === null) return "";

	const reader = response.body.getReader();
	// Damaged bytes must not be replaced with U+FFFD and read as a valid
	// acknowledgement: a fatal decoder rejects them (and a truncated final
	// character), which the caller maps to an unreadable response.
	const decoder = new TextDecoder("utf-8", { fatal: true });
	let removeAbortListener: (() => void) | undefined;
	const interruption =
		signal === undefined
			? undefined
			: new Promise<never>((_resolve, reject) => {
					const onAbort = () => reject(abortReason(signal));
					if (signal.aborted) {
						onAbort();
						return;
					}
					signal.addEventListener("abort", onAbort, { once: true });
					removeAbortListener = () =>
						signal.removeEventListener("abort", onAbort);
				});
	let byteLength = 0;
	let text = "";
	let drained = false;
	try {
		while (true) {
			const pendingRead = reader.read();
			const chunk =
				interruption === undefined
					? await pendingRead
					: await Promise.race([pendingRead, interruption]);
			if (chunk.done) {
				drained = true;
				return text + decoder.decode();
			}
			byteLength += chunk.value.byteLength;
			if (byteLength > MAX_ACKNOWLEDGEMENT_BYTES) return undefined;
			text += decoder.decode(chunk.value, { stream: true });
		}
	} finally {
		try {
			removeAbortListener?.();
		} catch {
			// Cleanup must not replace the bounded acknowledgement outcome.
		}
		if (!drained) {
			try {
				void reader
					.cancel()
					.catch(() => undefined)
					.then(() => releaseReaderLock(reader));
			} catch {
				// Cleanup must not replace an unreadable acknowledgement outcome.
			}
		}
		releaseReaderLock(reader);
	}
}

function releaseReaderLock(reader: ReadableStreamDefaultReader<Uint8Array>): void {
	try {
		reader.releaseLock();
	} catch {
		// A pending or non-standard stream must not escape the error surface.
	}
}

function createTransactionalAbortContext(
	callerSignal: AbortSignal | undefined,
	timeoutMs: number,
): TransactionalAbortContext {
	if (signalIsAborted(callerSignal)) throw transactionalAbortedError();
	const controller = new AbortController();
	let abortKind: TransactionalAbortKind | undefined;
	let rejectInterruption: (reason: unknown) => void = () => undefined;
	const interruption = new Promise<never>((_resolve, reject) => {
		rejectInterruption = reject;
	});
	void interruption.catch(() => undefined);
	const abortOnce = (kind: TransactionalAbortKind, reason: unknown) => {
		if (abortKind !== undefined) return;
		abortKind = kind;
		controller.abort(reason);
		rejectInterruption(reason);
	};
	const timeoutHandle = setTimeout(() => {
		abortOnce(
			"timeout",
			new DOMException("Listmonk request timed out", "TimeoutError"),
		);
	}, timeoutMs);
	let removeCallerAbortListener: (() => void) | undefined;

	try {
		if (callerSignal !== undefined) {
			const onCallerAbort = () => {
				abortOnce("caller", abortReason(callerSignal));
			};
			callerSignal.addEventListener("abort", onCallerAbort, { once: true });
			removeCallerAbortListener = () => {
				callerSignal.removeEventListener("abort", onCallerAbort);
			};
		}
	} catch {
		clearTimeout(timeoutHandle);
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional signal could not be observed.",
		);
	}
	return {
		signal: controller.signal,
		kind: () => abortKind,
		interruption,
		cleanup: () => {
			clearTimeout(timeoutHandle);
			try {
				removeCallerAbortListener?.();
			} catch {
				// Cleanup must not replace the outcome of a non-idempotent send.
			}
		},
	};
}

function abortReason(signal: AbortSignal): unknown {
	try {
		return signal.reason ?? new DOMException("Request aborted", "AbortError");
	} catch {
		return new DOMException("Request aborted", "AbortError");
	}
}

function signalIsAborted(signal: AbortSignal | undefined): boolean {
	try {
		return signal?.aborted === true;
	} catch {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional signal could not be read.",
		);
	}
}

function safeErrorName(error: unknown): unknown {
	if (typeof error !== "object" || error === null) return undefined;
	try {
		return Reflect.get(error, "name");
	} catch {
		return undefined;
	}
}

function isValidEmailAddress(email: string): boolean {
	return (
		email.isWellFormed() &&
		utf8ByteLength(email) <= MAX_RECIPIENT_BYTES &&
		hasValidEmailAddressParts(email) &&
		!CONTROL_CHARACTER_PATTERN.test(email) &&
		!INVISIBLE_IDENTIFIER_PATTERN.test(email)
	);
}

function hasValidEmailAddressParts(email: string): boolean {
	const separatorIndex = email.lastIndexOf("@");
	if (separatorIndex <= 0 || separatorIndex === email.length - 1) return false;
	const localPart = email.slice(0, separatorIndex);
	if (utf8ByteLength(localPart) > 64) {
		return false;
	}
	const isQuotedLocalPart = QUOTED_LOCAL_PART_PATTERN.test(localPart);
	if (
		!isQuotedLocalPart &&
		(!DOT_ATOM_LOCAL_PART_PATTERN.test(localPart) ||
			localPart.startsWith(".") ||
			localPart.endsWith(".") ||
			localPart.includes(".."))
	) {
		return false;
	}
	const domain = email.slice(separatorIndex + 1);
	if (
		!domain
			.split(".")
			.every((label) => EMAIL_DOMAIN_LABEL_PATTERN.test(label))
	) {
		return false;
	}
	try {
		const encodedDomain = new URL(`https://${domain}`).hostname;
		return (
			encodedDomain.length <= 253 &&
			encodedDomain.split(".").every((label) => label.length <= 63)
		);
	} catch {
		return false;
	}
}

function exactNonEmpty(
	value: unknown,
	label: string,
	code: "invalid_configuration" | "invalid_message",
): string {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		value !== value.trim()
	) {
		throw new ListmonkRuntimeError(
			code,
			`${label} must be non-empty and must not contain surrounding whitespace.`,
		);
	}
	return value;
}

function snapshotRuntimeClientOptions(
	options: ListmonkRuntimeClientOptions,
): ListmonkRuntimeClientOptions {
	try {
		return {
			accessToken: options.accessToken,
			allowLoopbackHttp: options.allowLoopbackHttp,
			authScheme: options.authScheme,
			baseUrl: options.baseUrl,
			fetch: options.fetch,
			username: options.username,
		};
	} catch {
		throw new ListmonkRuntimeError(
			"invalid_configuration",
			"Runtime client options could not be read.",
		);
	}
}

function snapshotTransactionalInput(
	input: ExternalTransactionalEmailInput,
): ExternalTransactionalEmailInput {
	try {
		return {
			altBody: input.altBody,
			client: input.client,
			contentType: input.contentType,
			data: input.data,
			fromEmail: input.fromEmail,
			idempotencyKey: input.idempotencyKey,
			messenger: input.messenger,
			recipient: input.recipient,
			signal: input.signal,
			subject: input.subject,
			templateId: input.templateId,
			timeoutMs: input.timeoutMs,
			onComplete: input.onComplete,
		};
	} catch {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional fields could not be read.",
		);
	}
}

function serializeTransactionalBody(body: unknown): string {
	let serialized: unknown;
	try {
		serialized = JSON.stringify(body);
	} catch {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional body must be JSON-serializable.",
		);
	}
	if (typeof serialized !== "string") {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional body must serialize to JSON.",
		);
	}
	if (utf8ByteLength(serialized) > MAX_TRANSACTIONAL_BODY_BYTES) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			`Transactional body must not exceed ${MAX_TRANSACTIONAL_BODY_BYTES} UTF-8 bytes.`,
		);
	}
	return serialized;
}

function utf8ByteLength(value: string): number {
	return UTF8_ENCODER.encode(value).byteLength;
}

function unicodeCharacterLength(value: string): number {
	return Array.from(value).length;
}

function snapshotTransactionalData(
	data: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
	validateTransactionalDataStructure(data);
	if (data === undefined) return undefined;
	let snapshot: unknown;
	try {
		snapshot = structuredClone(data);
	} catch {
		throw transactionalDataStructureError();
	}
	validateTransactionalDataStructure(snapshot as Record<string, unknown>);
	return snapshot as Record<string, unknown>;
}

function validateTransactionalDataStructure(
	data: Record<string, unknown> | undefined,
): void {
	if (
		hasToJSONHook(Object.prototype) ||
		hasToJSONHook(Array.prototype)
	) {
		throw transactionalDataStructureError();
	}
	if (data === undefined) return;
	if (typeof data !== "object" || data === null || Array.isArray(data)) {
		throw transactionalDataStructureError();
	}
	const stack: Array<{ depth: number; exit?: boolean; value: unknown }> = [
		{ depth: 0, value: data },
	];
	const ancestors = new WeakSet<object>();
	let nodes = 0;
	let textUnits = 0;
	try {
		while (stack.length > 0) {
			const current = stack.pop();
			if (current === undefined) break;
			if (current.exit === true) {
				ancestors.delete(current.value as object);
				continue;
			}
			nodes += 1;
			if (
				nodes > MAX_TRANSACTIONAL_DATA_NODES ||
				current.depth > MAX_TRANSACTIONAL_DATA_DEPTH
			) {
				throw transactionalDataStructureError();
			}
			if (typeof current.value === "string") {
				if (!current.value.isWellFormed()) {
					throw transactionalDataStructureError();
				}
				textUnits += current.value.length;
				if (textUnits > MAX_TRANSACTIONAL_TEXT_UNITS) {
					throw transactionalDataStructureError();
				}
				continue;
			}
			if (
				current.value === undefined ||
				typeof current.value === "bigint" ||
				typeof current.value === "function" ||
				typeof current.value === "symbol" ||
				(typeof current.value === "number" &&
					!Number.isFinite(current.value))
			) {
				throw transactionalDataStructureError();
			}
			if (typeof current.value !== "object" || current.value === null) {
				continue;
			}
			if (ancestors.has(current.value)) throw transactionalDataStructureError();
			ancestors.add(current.value);
			stack.push({
				depth: current.depth,
				exit: true,
				value: current.value,
			});
			const objectValue = current.value as object;
			const isArray = Array.isArray(objectValue);
			const prototype = Object.getPrototypeOf(objectValue);
			if (
				isArray
					? prototype !== Array.prototype ||
						(objectValue as Array<unknown>).length >
							MAX_TRANSACTIONAL_DATA_NODES
					: prototype !== Object.prototype && prototype !== null
			) {
				throw transactionalDataStructureError();
			}
			if (hasToJSONHook(objectValue)) {
				throw transactionalDataStructureError();
			}
			if (isArray) {
				const arrayValue = objectValue as Array<unknown>;
				if (Reflect.ownKeys(arrayValue).length !== arrayValue.length + 1) {
					throw transactionalDataStructureError();
				}
				for (let index = arrayValue.length - 1; index >= 0; index -= 1) {
					if (!Object.hasOwn(arrayValue, index)) {
						throw transactionalDataStructureError();
					}
					stack.push({
						depth: current.depth + 1,
						value: Object.getOwnPropertyDescriptor(arrayValue, index)?.value,
					});
				}
				continue;
			}
			for (const key of Reflect.ownKeys(objectValue)) {
				if (typeof key !== "string") throw transactionalDataStructureError();
				if (!key.isWellFormed()) throw transactionalDataStructureError();
				const descriptor = Object.getOwnPropertyDescriptor(objectValue, key);
				if (descriptor?.enumerable !== true) {
					throw transactionalDataStructureError();
				}
				textUnits += key.length;
				if (textUnits > MAX_TRANSACTIONAL_TEXT_UNITS) {
					throw transactionalDataStructureError();
				}
				stack.push({
					depth: current.depth + 1,
					value: descriptor.value,
				});
			}
		}
	} catch (error: unknown) {
		if (error instanceof ListmonkRuntimeError) throw error;
		throw transactionalDataStructureError();
	}
}

function hasToJSONHook(value: object): boolean {
	let current: object | null = value;
	for (
		let depth = 0;
		current !== null && depth <= MAX_TRANSACTIONAL_DATA_DEPTH;
		depth += 1
	) {
		const descriptor = Object.getOwnPropertyDescriptor(current, "toJSON");
		if (
			descriptor !== undefined &&
			(!("value" in descriptor) || typeof descriptor.value === "function")
		) {
			return true;
		}
		current = Object.getPrototypeOf(current);
	}
	return current !== null;
}

function transactionalDataStructureError(): ListmonkRuntimeError {
	return new ListmonkRuntimeError(
		"invalid_message",
		"Transactional data exceeds limits or contains unsupported values.",
	);
}

function isAbortSignalLike(signal: unknown): signal is AbortSignal {
	try {
		const candidate = signal as Partial<AbortSignal>;
		return (
			typeof signal === "object" &&
			signal !== null &&
			typeof candidate.aborted === "boolean" &&
			typeof candidate.addEventListener === "function" &&
			typeof candidate.removeEventListener === "function"
		);
	} catch {
		return false;
	}
}

function optionalFromEmailValue(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const normalized = exactNonEmpty(
		value,
		"Transactional From address",
		"invalid_message",
	);
	if (
		!normalized.isWellFormed() ||
		unicodeCharacterLength(normalized) > MAX_FROM_EMAIL_LENGTH ||
		CONTROL_CHARACTER_PATTERN.test(normalized) ||
		INVISIBLE_IDENTIFIER_PATTERN.test(normalized)
	) {
		throw transactionalFromAddressError();
	}
	if (isValidEmailAddress(normalized)) return normalized;

	const mailboxSeparator = normalized.lastIndexOf("<");
	if (mailboxSeparator <= 0 || !normalized.endsWith(">")) {
		throw transactionalFromAddressError();
	}
	const displayName = normalized
		.slice(0, mailboxSeparator)
		.replace(/ +$/u, "");
	const address = normalized.slice(mailboxSeparator + 1, -1);
	if (!isValidFromDisplayName(displayName) || !isValidEmailAddress(address)) {
		throw transactionalFromAddressError();
	}
	return normalized;
}

function isValidFromDisplayName(value: string): boolean {
	// Accept a conservative single-mailbox display-name subset. Any edge quote
	// routes through the quoted-string grammar so partial quoting is rejected;
	// unquoted names exclude address-list/structural characters through the
	// shared unsafe pattern and exclude `@` to avoid bare-address ambiguity.
	if (value.startsWith('"') || value.endsWith('"')) {
		return /^"(?:[^"\\]|\\.)+"$/u.test(value);
	}
	return (
		value.length > 0 &&
		value === value.trim() &&
		!UNSAFE_DISPLAY_NAME_CHARACTER_PATTERN.test(value) &&
		!value.includes("@")
	);
}

function transactionalFromAddressError(): ListmonkRuntimeError {
	return new ListmonkRuntimeError(
		"invalid_message",
		"Transactional From address must be one well-formed mailbox.",
	);
}

function optionalMessengerValue(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	const normalized = exactNonEmpty(
		value,
		"Transactional messenger",
		"invalid_message",
	);
	if (
		!normalized.isWellFormed() ||
		utf8ByteLength(normalized) > MAX_MESSENGER_BYTES ||
		CONTROL_CHARACTER_PATTERN.test(normalized) ||
		INVISIBLE_IDENTIFIER_PATTERN.test(normalized)
	) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional messenger must be a bounded well-formed name.",
		);
	}
	return normalized;
}

function optionalSubjectValue(
	value: string | undefined,
	label: string,
): string | undefined {
	if (value === undefined) return undefined;
	const normalized = exactNonEmpty(value, label, "invalid_message");
	// Subject is RFC 5322 unstructured text: punctuation that is unsafe in an
	// addr-spec remains valid here. JSON transport plus the control-character
	// guard prevents header injection without rejecting normal subject lines.
	if (
		!normalized.isWellFormed() ||
		CONTROL_CHARACTER_PATTERN.test(normalized) ||
		INVISIBLE_IDENTIFIER_PATTERN.test(normalized)
	) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			`${label} must not contain control or invisible formatting characters.`,
		);
	}
	if (utf8ByteLength(normalized) > MAX_SUBJECT_BYTES) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			`${label} must not exceed ${MAX_SUBJECT_BYTES} UTF-8 bytes.`,
		);
	}
	return normalized;
}

function optionalContentTypeValue(
	value: ExternalTransactionalEmailInput["contentType"],
): ExternalTransactionalEmailInput["contentType"] {
	if (value === undefined) return undefined;
	if (value !== "html" && value !== "markdown" && value !== "plain") {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional content type must be html, markdown, or plain.",
		);
	}
	return value;
}

function optionalAltBodyValue(value: string | undefined): string | undefined {
	if (value === undefined) return undefined;
	// Keep the runtime type guard even though TypeScript narrows the public
	// contract: JavaScript callers and cast values still cross this boundary.
	if (typeof value !== "string") {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional alternate body must be well-formed plain text.",
		);
	}
	if (value.length === 0) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional alternate body must be non-empty.",
		);
	}
	if (
		!value.isWellFormed() ||
		PLAIN_TEXT_CONTROL_CHARACTER_PATTERN.test(value)
	) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			"Transactional alternate body must be well-formed plain text.",
		);
	}
	if (utf8ByteLength(value) > MAX_ALT_BODY_BYTES) {
		throw new ListmonkRuntimeError(
			"invalid_message",
			`Transactional alternate body must not exceed ${MAX_ALT_BODY_BYTES} UTF-8 bytes.`,
		);
	}
	return value;
}

export interface SubscriberMembershipReconciliationInput extends SubscriberMembershipDecision {
	client: ListmonkRuntimeClient;
	signal?: AbortSignal;
	/** Timeout for the entire reconciliation, not each request. Defaults to 30 seconds. */
	timeoutMs?: number;
}

export interface SubscriberMembershipInspectionInput extends SubscriberMembershipLookup {
	client: ListmonkRuntimeClient;
	signal?: AbortSignal;
	/** Timeout for the entire inspection, not each request. Defaults to 30 seconds. */
	timeoutMs?: number;
	/** Inspection takes no application decision. */
	eligible?: never;
	/** Inspection takes no application decision. */
	consented?: never;
}

function invalidMembershipInput(operation: "reconciliation" | "inspection"): ListmonkRuntimeError {
	return new ListmonkRuntimeError(
		operation === "inspection" ? "invalid_inspection" : "invalid_reconciliation",
		`Invalid subscriber membership ${operation} input.`,
	);
}

/**
 * Reconcile one application-owned list without restoring suppression or sending mail.
 * Deactivation unsubscribes rather than deleting the suppression record. Re-consent
 * is deliberately outside routine reconciliation. Failures may follow partial effects;
 * applications own durable ordering and email-change/account-deletion cleanup.
 */
export async function reconcileSubscriberMembership(
	input: SubscriberMembershipReconciliationInput,
): Promise<SubscriberMembershipReconciliationResult> {
	let snapshot: SubscriberMembershipReconciliationInput;
	try {
		snapshot = {
			client: input.client,
			email: input.email,
			ownedListId: input.ownedListId,
			eligible: input.eligible,
			consented: input.consented,
			cachedSubscriberId: input.cachedSubscriberId,
			signal: input.signal,
			timeoutMs: input.timeoutMs,
		};
	} catch {
		throw invalidMembershipInput("reconciliation");
	}
	try {
		validateMembershipDecision(snapshot);
	} catch {
		throw invalidMembershipInput("reconciliation");
	}
	return runMembershipRequests(
		snapshot,
		"reconciliation",
		(request, options, email) =>
			executeMembershipReconciliation(
				{
					...membershipReadTransport(request, options),
					...membershipWriteTransport(request, options),
				},
				{ ...snapshot, email },
			),
	);
}

/**
 * Read one subscriber's state on one list with GET requests only. It never creates
 * a subscriber, changes a membership or sends mail, and takes no consent decision.
 * The result describes a single point in time; whether the application has consent
 * and whether to send a message remain separate decisions. Absence is reported only
 * after an exact email lookup; ambiguous, inaccessible or malformed responses throw.
 */
export async function inspectSubscriberMembership(
	input: SubscriberMembershipInspectionInput,
): Promise<SubscriberMembershipInspectionResult> {
	let snapshot: SubscriberMembershipInspectionInput;
	let hasDecision: boolean;
	try {
		hasDecision = input.eligible !== undefined || input.consented !== undefined;
		snapshot = {
			client: input.client,
			email: input.email,
			ownedListId: input.ownedListId,
			cachedSubscriberId: input.cachedSubscriberId,
			signal: input.signal,
			timeoutMs: input.timeoutMs,
		};
	} catch {
		throw invalidMembershipInput("inspection");
	}
	try {
		if (hasDecision) throw new MembershipReconciliationError("invalid_reconciliation");
		validateMembershipLookup(snapshot);
	} catch {
		throw invalidMembershipInput("inspection");
	}
	// Only the GET transport is reachable here, so bundles of this helper contain no
	// write endpoint.
	return runMembershipRequests(
		snapshot,
		"inspection",
		(request, options, email) =>
			executeMembershipInspection(membershipReadTransport(request, options), {
				...snapshot,
				email,
			}),
	);
}

type MembershipRequest = (
	invoke: () => Promise<{ response?: Response; data?: unknown; error?: unknown }>,
) => Promise<unknown>;

type MembershipRequestOptions = {
	baseUrl: string;
	client: Client;
	fetch: typeof globalThis.fetch;
	headers: { Authorization: string };
	redirect: "manual";
	parseAs: "text";
	responseStyle: "fields";
	throwOnError: false;
	signal: AbortSignal;
};

function membershipReadTransport(
	request: MembershipRequest,
	options: MembershipRequestOptions,
): MembershipReadTransport {
	return {
		async getSubscriber(id) {
			try {
				return await request(() => getSubscriberById({ ...options, path: { id } }));
			} catch (error) {
				// Listmonk 6.2 returns 400 for a missing ID. A bounded exact-email
				// lookup must still succeed before absence is accepted by the caller.
				if (error instanceof ListmonkRuntimeError && error.reason === "http_error" &&
					(error.status === 400 || error.status === 404)) return MISSING_SUBSCRIBER;
				throw error;
			}
		},
		findSubscriber(email) {
			return request(() => getSubscribers({ ...options, query: {
				page: 1, per_page: 2, query: `subscribers.email = E'${email.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`,
			} }));
		},
		getList(id) {
			return request(() => getListById({ ...options, path: { list_id: id } }));
		},
	};
}

function membershipWriteTransport(
	request: MembershipRequest,
	options: MembershipRequestOptions,
): Omit<MembershipTransport, keyof MembershipReadTransport> {
	return {
		createSubscriber(email) {
			return request(() => createSubscriber({ ...options, body: {
				email, name: "", status: "enabled", lists: [], preconfirm_subscriptions: false,
			} }));
		},
		manageMembership(id, listId, action) {
			// Never send status: an add must preserve a concurrent unsubscribe.
			return request(() => manageSubscriberLists({ ...options, body: {
				ids: [id], target_list_ids: [listId], action,
			} }));
		},
	};
}

async function runMembershipRequests<T>(
	snapshot: {
		client: ListmonkRuntimeClient;
		email: string;
		signal?: AbortSignal;
		timeoutMs?: number;
	},
	operation: "reconciliation" | "inspection",
	run: (request: MembershipRequest, options: MembershipRequestOptions, email: string) => Promise<T>,
): Promise<T> {
	const timeoutMs = snapshot.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	if (
		typeof snapshot.email !== "string" || snapshot.email.length > MAX_RECIPIENT_BYTES ||
		snapshot.email !== snapshot.email.trim() || !isValidEmailAddress(
			snapshot.email,
		) ||
		!Number.isSafeInteger(
			timeoutMs,
		) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS ||
		(snapshot.signal !== undefined && !isAbortSignalLike(snapshot.signal))
	) throw invalidMembershipInput(operation);
	const configuration = resolveRuntimeClientConfiguration(snapshot.client);
	let abortContext: TransactionalAbortContext | undefined;
	try {
		abortContext = createTransactionalAbortContext(snapshot.signal, timeoutMs);
		const context = abortContext;
		const options: MembershipRequestOptions = {
			baseUrl: configuration.apiBaseUrl,
			client: configuration.client,
			fetch: normalizeRuntimeResponseBody(configuration.fetch),
			headers: { Authorization: configuration.authorization },
			redirect: "manual" as const,
			parseAs: "text" as const,
			responseStyle: "fields" as const,
			throwOnError: false as const,
			signal: context.signal,
		};
		async function request(
			invoke: () => Promise<{ response?: Response; data?: unknown; error?: unknown }>,
		): Promise<unknown> {
			const aborted = classifyTransactionalAbortError(
				undefined,
				context,
				timeoutMs,
			);
			if (aborted !== undefined) throw aborted;
			const result = await Promise.race([invoke(), context.interruption]);
			const status = result.response?.status;
			if (result.error !== undefined || status === undefined || status < 200 || status >= 300) {
				throw new ListmonkRuntimeError(
					"request_failed",
					"Listmonk membership request failed.",
					{
						status,
						reason: status === undefined ? "network_error" : "http_error",
					},
				);
			}
			try {
				return parseTransactionalAcknowledgement(result.data, status);
			} catch {
				throw new ListmonkRuntimeError(
					"provider_state_unknown",
					"Listmonk subscriber membership state is unknown.",
					{
						status,
						reason: "response_parse_failed",
					},
				);
			}
		}
		const result = await run(request, options, snapshot.email.toLowerCase());
		const aborted = classifyTransactionalAbortError(
			undefined,
			context,
			timeoutMs,
		);
		if (aborted !== undefined) throw aborted;
		return result;
	} catch (error) {
		if (error instanceof MembershipReconciliationError) {
			throw new ListmonkRuntimeError(error.code, error.message);
		}
		let abortError: ListmonkRuntimeError | undefined;
		if (abortContext !== undefined) {
			abortError = classifyTransactionalAbortError(
				error,
				abortContext,
				timeoutMs,
			);
		} else if (error instanceof ListmonkRuntimeError) {
			abortError = error;
		}
		if (abortError?.code === "aborted" || abortError?.code === "timed_out") {
			throw new ListmonkRuntimeError(
				abortError.code,
				"Membership request interrupted; provider state is unknown.",
				{
					reason: abortError.reason,
				},
			);
		}
		if (error instanceof ListmonkRuntimeError) throw error;
		throw new ListmonkRuntimeError(
			"request_failed",
			"Listmonk membership request failed.",
			{ reason: "client_exception" },
		);
	} finally {
		abortContext?.cleanup();
	}
}
