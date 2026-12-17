import {
	createOperationAuditExecutionId,
	describeListmonkCredentialError,
	getListmonkDataDirectory,
	type ListmonkConfigurationSummary,
	normalizeListmonkApiUrl,
	type OperationAuditEvent,
	type OperationAuditStoreOptions,
} from "@listmonk-ops/common";
import {
	enqueueSuccessfulOperationLifecycleEvents,
	getOutboundWebhookStoreOptionsFromEnvironment,
	getSequenceRepositoryFromEnvironment,
	resolveSequenceSimulationSource,
	resolveOpsHealthSource,
	recordOperationAuditWithLifecycle,
	sequenceSimulateOperation,
	type OutboundWebhookStoreOptions,
	type OpsHealthContext,
} from "@listmonk-ops/automation";
import type { ListmonkClient } from "@listmonk-ops/openapi";
import { createListmonkClient } from "@listmonk-ops/openapi";
import {
	assertOperationConfirmation,
	describeListmonkCredentialSetup,
	MAX_MEDIA_UPLOAD_BYTES,
	type TransactionalIdempotencyStore,
} from "@listmonk-ops/operations";
import type { Context } from "hono";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { createHash, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { CallToolRequestParamsSchema } from "@modelcontextprotocol/sdk/types.js";
import {
	assertUniqueToolNames,
	handleAbTestTools,
	handleBouncesTools,
	handleDashboardTools,
	handleSystemTools,
	handleSharedSettingsTools,
	handleMaintenanceTools,
	handleCampaignsTools,
	handleDiscoveryTools,
	handleOperationCatalogTools,
	handleListsTools,
	handleMediaTools,
	handleOpsTools,
	handleProviderTools,
	handleSettingsTools,
	handleSubscribersTools,
	handleTemplatesTools,
	handleTransactionalTools,
	handleUserRolesTools,
	createWebhookToolsHandler,
	createSequenceToolsHandler,
	isListsToolName,
	isTransactionalToolName,
	toolNameSets,
	toolRegistrations,
} from "./handlers/index.js";
import type {
	CallToolRequest,
	CallToolResult,
	ListToolsRequest,
	ListToolsResult,
	MCPTool,
} from "./types/mcp.js";
import {
	assertMcpOperationDryRun,
	getMcpOperationExecution,
	type McpOperationExecution,
} from "./operation-execution.js";
import {
	type McpTemplateRoot,
	resolveMcpTemplateRoot,
} from "./template-manifest-files.js";
import { createErrorResult, toErrorMessage } from "./utils/response.js";
import { createMCPProtocolServer, MCP_SERVER_INFO } from "./protocol.js";

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1"]);

function normalizeHostname(hostname: string): string {
	return hostname
		.trim()
		.toLowerCase()
		.replace(/^\[/, "")
		.replace(/\]$/, "")
		.replace(/\.$/, "");
}

function isLoopbackHostname(hostname: string): boolean {
	return LOOPBACK_HOSTNAMES.has(normalizeHostname(hostname));
}

function normalizeAllowedHost(host: string): string {
	const normalized = normalizeHostname(host);
	if (
		!normalized ||
		normalized.includes("/") ||
		normalized.includes("://") ||
		(normalized.includes(":") && isIP(normalized) !== 6)
	) {
		throw new TypeError(
			`Invalid MCP HTTP allowed host: ${host}. Use a hostname without a scheme, path, or port.`,
		);
	}
	return normalized;
}

function parseHttpOrigin(origin: string): URL | undefined {
	let parsed: URL;
	try {
		parsed = new URL(origin.trim());
	} catch {
		return undefined;
	}
	if (
		(parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
		parsed.username !== "" ||
		parsed.password !== "" ||
		parsed.pathname !== "/" ||
		parsed.search !== "" ||
		parsed.hash !== ""
	) {
		return undefined;
	}
	return parsed;
}

function normalizeAllowedOrigin(origin: string): string {
	const parsed = parseHttpOrigin(origin);
	if (!parsed) {
		throw new TypeError(
			`Invalid MCP HTTP allowed origin: ${origin}. Use an exact http(s) origin without a path.`,
		);
	}
	return parsed.origin;
}

function requestHostname(request: Request): string | undefined {
	// Bun exposes a relative request.url when an HTTP/1.0 client omits Host;
	// treat that as an unknown host rather than throwing.
	const host =
		request.headers.get("Host") ??
		(URL.canParse(request.url) ? new URL(request.url).host : "");
	if (
		host.length === 0 ||
		/[\u0000-\u0020\u007f/?#@\\]/u.test(host)
	) {
		return undefined;
	}
	try {
		const parsed = new URL(`http://${host}`);
		if (
			parsed.username !== "" ||
			parsed.password !== "" ||
			parsed.pathname !== "/" ||
			parsed.search !== "" ||
			parsed.hash !== ""
		) {
			return undefined;
		}
		return normalizeHostname(parsed.hostname);
	} catch {
		return undefined;
	}
}

function bearerTokenMatches(
	authorization: string | undefined,
	expectedToken: string,
): boolean {
	if (!authorization) {
		return false;
	}
	const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
	if (!match?.[1]) {
		return false;
	}
	const actual = createHash("sha256").update(match[1], "utf8").digest();
	const expected = createHash("sha256").update(expectedToken, "utf8").digest();
	return timingSafeEqual(actual, expected);
}

// Routes reachable without the HTTP bearer token, compared against the
// percent-decoded path Hono routes on. Every other path, including unknown,
// encoded, case, and trailing-slash variants, requires the token.
const PUBLIC_HTTP_PATHS = new Set(["/", "/health"]);

function requiresHttpAuthentication(
	method: string,
	routedPath: string,
): boolean {
	// CORS preflights carry no credentials; the CORS middleware answers every
	// OPTIONS request before a route handler can run.
	if (method === "OPTIONS") {
		return false;
	}
	return !(
		(method === "GET" || method === "HEAD") &&
		PUBLIC_HTTP_PATHS.has(routedPath)
	);
}

/** Parses a JSON request body; undefined, never a JSON value, means malformed. */
async function readJsonBody(c: Context): Promise<unknown> {
	try {
		return await c.req.json();
	} catch {
		return undefined;
	}
}

/**
 * Validates a legacy REST tools/call body against the params contract the MCP
 * protocol server applies. `method` stays optional for existing REST clients.
 */
function parseLegacyCallToolRequest(
	body: unknown,
): CallToolRequest | undefined {
	if (typeof body !== "object" || body === null || !("params" in body)) {
		return undefined;
	}
	const params = CallToolRequestParamsSchema.safeParse(body.params);
	return params.success
		? { method: "tools/call", params: params.data }
		: undefined;
}

/**
 * Upper bound on one HTTP request body, for `/mcp` and the legacy `/tools/list`
 * and `/tools/call` endpoints alike. The MCP SDK defaults to 4 MiB, which would
 * refuse media uploads that the media tool accepts: it allows
 * `MAX_MEDIA_UPLOAD_BYTES` decoded, which is about 4/3 of that as base64 inside
 * the request envelope. The cap stays finite so an oversized body is still
 * refused with 413 before it is buffered.
 */
export const MCP_HTTP_MAX_REQUEST_BODY_BYTES =
	Math.ceil((MAX_MEDIA_UPLOAD_BYTES * 4) / 3) + 2 * 1024 * 1024;

/**
 * Whether a tool reads the Listmonk credential. Tools that never call
 * Listmonk work without one: local ops health and transactional records, the
 * outbound webhook tools (their handler never receives the client), sequence
 * simulation, the operation catalog, and discovery tools other than
 * `listmonk_status`.
 */
function usesListmonkCredential(name: string): boolean {
	return (
		name !== "listmonk_ops_health" &&
		name !== "listmonk_transactional_records" &&
		name !== "listmonk_reconcile_transactional" &&
		name !== sequenceSimulateOperation.mcp.name &&
		!toolNameSets.webhooks.has(name) &&
		!toolNameSets.catalog.has(name) &&
		(!toolNameSets.discovery.has(name) || name === "listmonk_status")
	);
}

/** The credential for one call, or why none is usable; never a raw error. */
type ListmonkCallCredential =
	| { credential: string; error?: undefined }
	| { credential?: undefined; error?: string };

export class ListmonkMCPServer {
	private app: Hono;
	private tools: Map<string, MCPTool>;
	private client: ListmonkClient;
	private configuration: ListmonkConfigurationSummary;
	private credentialProvider: (() => Promise<string | undefined>) | undefined;
	/** Startup credential used when no provider is configured. */
	private staticCredential: string | undefined;
	private baseUrl: string;
	private username: string;
	private auditStoreOptions: OperationAuditStoreOptions;
	private webhookStoreOptions: OutboundWebhookStoreOptions;
	private httpAuthToken: string | undefined;
	private allowedHttpHosts: Set<string>;
	private allowedHttpOrigins: Set<string>;
	private webhookHandler: ReturnType<typeof createWebhookToolsHandler>;
	private opsHealthContext: OpsHealthContext;
	private sequenceHandler: ReturnType<typeof createSequenceToolsHandler>;
	private transactionalStore: TransactionalIdempotencyStore | undefined;
	private templateRoot: McpTemplateRoot | undefined;

	constructor(config: {
		baseUrl: string;
		username: string;
		password: string;
		apiToken?: string;
		credentialProvider?: () => Promise<string | undefined>;
		configuration?: ListmonkConfigurationSummary;
		auditStorePath?: string;
		auditStoreLimit?: number;
		webhookStorePath?: string;
		webhookDatabaseUrl?: string;
		sequenceStorePath?: string;
		sequenceDatabaseUrl?: string;
		httpAuthToken?: string;
		allowedHttpHosts?: readonly string[];
		allowedHttpOrigins?: readonly string[];
		/**
		 * Directory that manifest body_file paths resolve against. The
		 * constructor resolves it (falling back to
		 * LISTMONK_MCP_TEMPLATE_ROOT); undefined keeps body files disabled.
		 */
		templateRoot?: string;
	}) {
		this.app = new Hono();
		this.templateRoot = resolveMcpTemplateRoot(config.templateRoot);
		this.tools = new Map();
		// Canonicalize baseUrl via the shared utility so the CLI and MCP
		// compute identical idempotency target hashes and send to the same
		// endpoint. The same value feeds both the client and the target
		// namespace — a divergence would let one surface replay the other's
		// result or hash a URL the client never used.
		this.baseUrl = normalizeListmonkApiUrl(config.baseUrl);
		this.username = config.username.trim();
		const explicitSource = { kind: "programmatic" as const };
		let authenticationKind: "token" | "legacy_password" | "none" = "none";
		if (config.apiToken || config.credentialProvider) authenticationKind = "token";
		else if (config.password) authenticationKind = "legacy_password";
		this.configuration = config.configuration ?? {
			availableProfiles: [], baseUrl: this.baseUrl, username: this.username, dataDirectory: getListmonkDataDirectory(),
			sources: { baseUrl: explicitSource, username: explicitSource, dataDirectory: process.env.LISTMONK_OPS_DATA_DIR?.trim() ? { kind: "environment", name: "LISTMONK_OPS_DATA_DIR" } : { kind: "default" } },
			authentication: { kind: authenticationKind, source: explicitSource },
		};
		this.auditStoreOptions = {
			path: config.auditStorePath,
			limit: config.auditStoreLimit,
		};
		this.webhookStoreOptions = getOutboundWebhookStoreOptionsFromEnvironment({
			path: config.webhookStorePath,
			databaseUrl: config.webhookDatabaseUrl,
		});
		this.opsHealthContext = {
 sequenceSource: resolveOpsHealthSource("sequences", { path: config.sequenceStorePath, databaseUrl: config.sequenceDatabaseUrl }),
 webhookSource: resolveOpsHealthSource("webhooks", { path: config.webhookStorePath, databaseUrl: config.webhookDatabaseUrl }),
 };
		this.webhookHandler = createWebhookToolsHandler({
			store: this.webhookStoreOptions,
		});
		const sequenceRepository = getSequenceRepositoryFromEnvironment({
			path: config.sequenceStorePath,
			databaseUrl: config.sequenceDatabaseUrl,
		});
		this.transactionalStore = sequenceRepository.idempotencyStore;
		this.sequenceHandler = createSequenceToolsHandler({
			repository: sequenceRepository,
			// Simulation reads Postgres through the read-only reader, never this repository.
			simulationSource: resolveSequenceSimulationSource({
				path: config.sequenceStorePath,
				databaseUrl: config.sequenceDatabaseUrl,
			}),
			target: {
				baseUrl: this.baseUrl,
				username: this.username,
			},
		});
		this.httpAuthToken = config.httpAuthToken;
		this.allowedHttpHosts = new Set(
			(config.allowedHttpHosts ?? []).map(normalizeAllowedHost),
		);
		this.allowedHttpOrigins = new Set(
			(config.allowedHttpOrigins ?? []).map(normalizeAllowedOrigin),
		);
		if (
			(this.allowedHttpHosts.size > 0 || this.allowedHttpOrigins.size > 0) &&
			!this.httpAuthToken
		) {
			throw new TypeError(
				"MCP HTTP allowed hosts and origins require MCP_HTTP_AUTH_TOKEN",
			);
		}

		// Create ListmonkClient instance. Auth uses the canonical username
		// (this.username) so a value like " alice " authenticates with the
		// same identity used for idempotency namespacing.
		this.credentialProvider = config.credentialProvider;
		this.staticCredential = config.apiToken || config.password || undefined;

		// Without a startup credential the default client sends no
		// Authorization header; callTool refuses tools that need one.
		this.client = createListmonkClient({
			baseUrl: this.baseUrl,
			...(this.staticCredential === undefined
				? {}
				: {
						headers: {
							Authorization: `token ${this.username}:${this.staticCredential}`,
						},
					}),
		});

		this.setupMiddleware();
		this.registerTools();
		this.setupRoutes();
	}

	private isAllowedHttpOrigin(origin: string): boolean {
		const parsed = parseHttpOrigin(origin);
		if (!parsed) {
			return false;
		}
		return (
			isLoopbackHostname(parsed.hostname) ||
			this.allowedHttpOrigins.has(parsed.origin)
		);
	}

	private validateHttpRequest(
		request: Request,
		routedPath: string,
	): Response | undefined {
		const hostname = requestHostname(request);
		if (
			!hostname ||
			(!isLoopbackHostname(hostname) && !this.allowedHttpHosts.has(hostname))
		) {
			return Response.json({ error: "Forbidden host" }, { status: 403 });
		}

		const origin = request.headers.get("Origin");
		if (origin && !this.isAllowedHttpOrigin(origin)) {
			return Response.json({ error: "Forbidden origin" }, { status: 403 });
		}

		if (
			this.httpAuthToken &&
			requiresHttpAuthentication(request.method, routedPath) &&
			!bearerTokenMatches(
				request.headers.get("Authorization") ?? undefined,
				this.httpAuthToken,
			)
		) {
			return Response.json(
				{ error: "Unauthorized" },
				{
					status: 401,
					headers: { "WWW-Authenticate": 'Bearer realm="listmonk-ops-mcp"' },
				},
			);
		}

		return undefined;
	}

	private setupMiddleware() {
		this.app.use("*", logger());
		this.app.use("*", async (c, next) => {
			// Authorize the decoded path the router matches, not the raw URL,
			// so percent-encoded paths cannot reach a handler without the token.
			const rejection = this.validateHttpRequest(c.req.raw, c.req.path);
			if (rejection) {
				return rejection;
			}
			return next();
		});
		this.app.use(
			"*",
			cors({
				origin: (origin) =>
					origin && this.isAllowedHttpOrigin(origin) ? origin : undefined,
				allowMethods: ["GET", "POST", "OPTIONS"],
				allowHeaders: [
					"Accept",
					"Authorization",
					"Content-Type",
					"Last-Event-ID",
					"MCP-Protocol-Version",
					"Mcp-Session-Id",
				],
				exposeHeaders: ["Mcp-Session-Id"],
			}),
		);
	}
	private registerTools() {
		assertUniqueToolNames();
		for (const registration of toolRegistrations) {
			for (const tool of registration.tools) {
				this.tools.set(tool.name, tool);
			}
		}
	}

	private async handleMCPHttpRequest(request: Request): Promise<Response> {
		const transport = new WebStandardStreamableHTTPServerTransport({
			enableJsonResponse: true,
			maxRequestBodySize: MCP_HTTP_MAX_REQUEST_BODY_BYTES,
			sessionIdGenerator: undefined,
		});
		const protocolServer = createMCPProtocolServer(this);
		await protocolServer.connect(transport);

		try {
			return await transport.handleRequest(request);
		} finally {
			await protocolServer.close();
		}
	}

	private setupRoutes() {
		// Health check
		this.app.get("/health", (c: Context) => {
			return c.json({ status: "ok", timestamp: new Date().toISOString() });
		});

		// The legacy endpoints refuse oversized bodies like /mcp: a declared
		// Content-Length over the cap is refused unread, and a streamed body is
		// refused as soon as it passes the cap. Authentication runs first.
		const legacyBodyLimit = bodyLimit({
			maxSize: MCP_HTTP_MAX_REQUEST_BODY_BYTES,
			onError: (c) =>
				c.json(
					{
						error: `Payload Too Large: Request body must not exceed ${MCP_HTTP_MAX_REQUEST_BODY_BYTES} bytes`,
					},
					413,
				),
		});

		// MCP tools/list endpoint
		this.app.post("/tools/list", legacyBodyLimit, async (c: Context) => {
			// listTools() ignores its request; parse only to reject malformed JSON.
			if ((await readJsonBody(c)) === undefined) {
				return c.json({ error: "Invalid JSON request body" }, 400);
			}
			const result = await this.listTools({ method: "tools/list" });
			return c.json(result);
		});

		// MCP tools/call endpoint
		this.app.post("/tools/call", legacyBodyLimit, async (c: Context) => {
			const body = await readJsonBody(c);
			if (body === undefined) {
				return c.json({ error: "Invalid JSON request body" }, 400);
			}
			const request = parseLegacyCallToolRequest(body);
			if (!request) {
				return c.json(
					{
						error:
							"Invalid tools/call request: params.name must be a string; params.arguments, if present, must be an object",
					},
					400,
				);
			}
			const result = await this.callTool(request);
			return c.json(result);
		});

		// Standards-compliant MCP Streamable HTTP endpoint.
		this.app.all("/mcp", async (c: Context) => {
			if (c.req.method !== "POST") {
				return new Response(null, {
					status: 405,
					headers: { Allow: "POST" },
				});
			}
			return this.handleMCPHttpRequest(c.req.raw);
		});

		// Root endpoint
		this.app.get("/", (c: Context) => {
			return c.json({
				name: "Listmonk MCP Server",
				version: MCP_SERVER_INFO.version,
				description: "Model Context Protocol server for Listmonk API",
				endpoints: {
					health: "/health",
					tools_list: "/tools/list",
					tools_call: "/tools/call",
					mcp: "/mcp",
				},
				tools_count: this.tools.size,
			});
		});
	}

	async listTools(_request: ListToolsRequest): Promise<ListToolsResult> {
		return {
			tools: Array.from(this.tools.values()),
		};
	}

	/**
	 * Read the credential for one call. A provider is asked on every call, so a
	 * rotated or newly created token file needs no restart. A provider failure
	 * becomes its path-free reason; the raw error is never returned.
	 */
	private async readListmonkCredential(): Promise<ListmonkCallCredential> {
		if (!this.credentialProvider) {
			return this.staticCredential === undefined
				? {}
				: { credential: this.staticCredential };
		}
		try {
			const credential = await this.credentialProvider();
			return credential ? { credential } : {};
		} catch (error) {
			return { error: describeListmonkCredentialError(error) };
		}
	}

	private async recordMcpOperationAudit(
		execution: McpOperationExecution,
		executionId: string,
		event: OperationAuditEvent,
	): Promise<void> {
		await recordOperationAuditWithLifecycle(
			{
				executionId,
				surface: "mcp",
				operationId: execution.operation.id,
				event,
				confirmationRequired: execution.policy.confirmationRequired,
				confirmed: execution.confirmed,
				dryRun: execution.dryRun,
			},
			{
				audit: this.auditStoreOptions,
				webhook: this.webhookStoreOptions,
				onLifecycleError: (error) =>
					console.error(
						`Unable to enqueue MCP operation lifecycle event for ${execution.operation.id}: ${toErrorMessage(error)}`,
					),
			},
		);
	}

	private async completeMcpOperationExecution(
		execution: McpOperationExecution | undefined,
		executionId: string | undefined,
		result: CallToolResult,
	): Promise<CallToolResult> {
		if (!execution || !executionId) {
			return result;
		}

		const event: OperationAuditEvent = result.isError ? "failed" : "succeeded";
		try {
			await this.recordMcpOperationAudit(execution, executionId, event);
		} catch (error) {
			// The durable started event already prevents a remote mutation from
			// becoming untraceable. Never replace a remote result with an audit
			// write failure, which could cause an unsafe retry.
			console.error(
				`Unable to record MCP operation audit ${event} for ${execution.operation.id}: ${toErrorMessage(error)}`,
			);
		}
		if (!result.isError) {
			try {
				await enqueueSuccessfulOperationLifecycleEvents(
					{
						executionId,
						operationId: execution.operation.id,
						operationInput:
							execution.request.params.arguments ?? {},
						operationOutput: result.structuredContent,
					},
					this.webhookStoreOptions,
				);
			} catch (error) {
				console.error(
					`Unable to enqueue MCP domain lifecycle event for ${execution.operation.id}: ${toErrorMessage(error)}`,
				);
			}
		}

		return result;
	}

	async callTool(request: CallToolRequest): Promise<CallToolResult> {
		const { name } = request.params;

		if (!this.tools.has(name)) {
			return createErrorResult(`Unknown tool: ${name}`);
		}

		const execution = getMcpOperationExecution(request);
		let executionId: string | undefined;
		if (execution?.policy.auditRequired) {
			executionId = createOperationAuditExecutionId();
			try {
				await this.recordMcpOperationAudit(execution, executionId, "started");
			} catch (error) {
				return createErrorResult(
					`Unable to start audit for operation ${execution.operation.id}: ${toErrorMessage(error)}`,
				);
			}
		}

		if (execution) {
			try {
				assertMcpOperationDryRun(execution);
				assertOperationConfirmation(execution.operation, execution.confirmed);
			} catch (error) {
				if (executionId) {
					try {
						await this.recordMcpOperationAudit(
							execution,
							executionId,
							"blocked",
						);
					} catch (auditError) {
						return createErrorResult(
							`${toErrorMessage(error)}; unable to record blocked audit event: ${toErrorMessage(auditError)}`,
						);
					}
				}
				return createErrorResult(toErrorMessage(error));
			}
		}

		const operationRequest = execution?.request ?? request;

		try {
			let client = this.client;
			let discoveryAuth: "token" | "none" =
				this.configuration.authentication.kind === "none" ? "none" : "token";
			let credentialError: string | undefined;
			if (usesListmonkCredential(name)) {
				const { credential, error } = await this.readListmonkCredential();
				if (credential !== undefined) {
					discoveryAuth = "token";
					if (this.credentialProvider) {
						client = createListmonkClient({ baseUrl: this.baseUrl, headers: { Authorization: `token ${this.username}:${credential}` } });
					}
				} else if (name === "listmonk_status") {
					// Status still reports public health and setup guidance.
					discoveryAuth = "none";
					credentialError = error;
					client = createListmonkClient({ baseUrl: this.baseUrl });
				} else {
					// Refuse before any Listmonk request.
					throw new Error(describeListmonkCredentialSetup("mcp", error));
				}
			}
			// Route to appropriate handler based on tool name prefix
			let result: CallToolResult;
			if (isListsToolName(name)) {
				result = await handleListsTools(operationRequest, client, {
					baseUrl: this.baseUrl,
					username: this.username,
				});
			} else if (toolNameSets.subscribers.has(name)) {
				result = await handleSubscribersTools(operationRequest, client);
			} else if (toolNameSets.campaigns.has(name)) {
				result = await handleCampaignsTools(operationRequest, client, {
					baseUrl: this.baseUrl,
					username: this.username,
				});
			} else if (toolNameSets.templates.has(name)) {
				result = await handleTemplatesTools(
					operationRequest,
					client,
					{
						baseUrl: this.baseUrl,
						username: this.username,
					},
					this.templateRoot,
				);
			} else if (toolNameSets.catalog.has(name)) {
				result = await handleOperationCatalogTools(
					operationRequest,
					client,
				);
			} else if (toolNameSets.discovery.has(name)) {
				result = await handleDiscoveryTools(operationRequest, client, {
					url: this.baseUrl,
					auth: discoveryAuth,
					...(credentialError === undefined ? {} : { credentialError }),
					configuration: this.configuration,
				});
			} else if (toolNameSets.dashboard.has(name)) {
				result = await handleDashboardTools(operationRequest, client);
			} else if (toolNameSets.system.has(name)) {
				result = await handleSystemTools(operationRequest, client);
			} else if (toolNameSets.sharedSettings.has(name)) {
				result = await handleSharedSettingsTools(operationRequest, client);
			} else if (toolNameSets.maintenance.has(name)) {
				result = await handleMaintenanceTools(operationRequest, client);
			} else if (toolNameSets.media.has(name)) {
				result = await handleMediaTools(operationRequest, client, {
					baseUrl: this.baseUrl,
					username: this.username,
				});
			} else if (toolNameSets.bounces.has(name)) {
				result = await handleBouncesTools(operationRequest, client);
			} else if (toolNameSets.settings.has(name)) {
				result = await handleSettingsTools(operationRequest, client);
			} else if (isTransactionalToolName(name)) {
				result = await handleTransactionalTools(operationRequest, client, {
					baseUrl: this.baseUrl,
					username: this.username,
					idempotencyStore: this.transactionalStore,
				});
			} else if (toolNameSets.ops.has(name)) {
				result = await handleOpsTools(operationRequest, client, this.opsHealthContext);
			} else if (toolNameSets.providers.has(name)) {
				result = await handleProviderTools(operationRequest, client);
			} else if (toolNameSets.abtest.has(name)) {
				result = await handleAbTestTools(operationRequest, client);
			} else if (toolNameSets.webhooks.has(name)) {
				result = await this.webhookHandler(operationRequest, client);
			} else if (toolNameSets.sequences.has(name)) {
				result = await this.sequenceHandler(operationRequest, client);
			} else if (toolNameSets.userRoles.has(name)) {
				result = await handleUserRolesTools(operationRequest, client);
			} else {
				result = createErrorResult(`No handler found for tool: ${name}`);
			}

			return await this.completeMcpOperationExecution(
				execution,
				executionId,
				result,
			);
		} catch (error) {
			const result = createErrorResult(
				`Error calling tool ${name}: ${toErrorMessage(error)}`,
			);
			return await this.completeMcpOperationExecution(
				execution,
				executionId,
				result,
			);
		}
	}

	getApp() {
		return this.app;
	}

	private assertSecureHttpBinding(hostname: string): void {
		if (isLoopbackHostname(hostname)) {
			return;
		}
		if (!this.httpAuthToken) {
			throw new Error(
				"Refusing non-loopback MCP HTTP binding without MCP_HTTP_AUTH_TOKEN",
			);
		}
		if (
			this.allowedHttpHosts.size === 0 ||
			this.allowedHttpOrigins.size === 0
		) {
			throw new Error(
				"Non-loopback MCP HTTP binding requires MCP_HTTP_ALLOWED_HOSTS and MCP_HTTP_ALLOWED_ORIGINS",
			);
		}
	}

	async listen(port: number, hostname = "localhost") {
		this.assertSecureHttpBinding(hostname);
		if (typeof Bun === "undefined") {
			throw new Error(
				"@listmonk-ops/mcp requires the Bun runtime. Start it with `bun` or the installed `listmonk-mcp` launcher.",
			);
		}

		console.log(
			`🚀 Listmonk MCP Server starting on http://${hostname}:${port}`,
		);
		console.log(`📊 Registered ${this.tools.size} tools`);
		console.log(`🔗 Listmonk API: ${this.baseUrl}`);

		try {
			// Using Bun's built-in server with Hono
			const server = Bun.serve({
				port,
				hostname,
				fetch: this.app.fetch,
			});
			console.log(`✅ Server is running on http://${hostname}:${port}`);
			return server;
		} catch (error) {
			console.error("❌ Failed to start server:", error);
			throw error;
		}
	}
}

/**
 * Factory function to create a Listmonk MCP server instance
 */
export function createListmonkMCPServer(config: {
	baseUrl: string;
	username?: string;
	password?: string;
	apiToken?: string;
	credentialProvider?: () => Promise<string | undefined>;
	configuration?: ListmonkConfigurationSummary;
	auditStorePath?: string;
	auditStoreLimit?: number;
	webhookStorePath?: string;
	webhookDatabaseUrl?: string;
	sequenceStorePath?: string;
	sequenceDatabaseUrl?: string;
	httpAuthToken?: string;
	allowedHttpHosts?: readonly string[];
	allowedHttpOrigins?: readonly string[];
	templateRoot?: string;
}) {
	return new ListmonkMCPServer({
		baseUrl: config.baseUrl,
		username: config.username || "admin",
		password: config.password || "adminpass",
		apiToken: config.apiToken,
		credentialProvider: config.credentialProvider,
		configuration: config.configuration,
		auditStorePath: config.auditStorePath,
		auditStoreLimit: config.auditStoreLimit,
		webhookStorePath: config.webhookStorePath,
		webhookDatabaseUrl: config.webhookDatabaseUrl,
		sequenceStorePath: config.sequenceStorePath,
		sequenceDatabaseUrl: config.sequenceDatabaseUrl,
		httpAuthToken: config.httpAuthToken,
		allowedHttpHosts: config.allowedHttpHosts,
		allowedHttpOrigins: config.allowedHttpOrigins,
		templateRoot: config.templateRoot,
	});
}
