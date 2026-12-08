import { afterAll, beforeAll, setDefaultTimeout } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeListmonkApiUrl } from "@listmonk-ops/common";
import { createListmonkClient } from "@listmonk-ops/openapi";
import {
	assertLocalListmonkTarget,
	createIsolatedListmonkEnvironment,
	isLoopbackListmonkUrl,
} from "./local-target.js";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TESTS_DIR, "../../..");
const TEST_ENV_PATH = resolve(TESTS_DIR, ".env.test");
const TEST_ENV_LOCAL_PATH = resolve(TESTS_DIR, ".env.test.local");
const CLEANUP_PAGE_SIZE = 200;
const LOCAL_TOKEN_PATH =
	process.env.LISTMONK_TEST_TOKEN_FILE || "/tmp/listmonk-ops-api-token";
export const MCP_TEST_AUDIT_STORE_PATH = resolve(
	tmpdir(),
	`listmonk-ops-mcp-audit-${process.pid}.json`,
);
export const MCP_TEST_TRANSACTIONAL_STORE_PATH = resolve(
	tmpdir(),
	`listmonk-ops-mcp-transactional-${process.pid}.json`,
);
export const MCP_TEST_RESOURCE_CREATE_STORE_PATH = resolve(
	tmpdir(),
	`listmonk-ops-mcp-resource-creates-${process.pid}.json`,
);

// E2E must not append local test activity to an operator's configured audit
// file, even when their shell loads LISTMONK_OPS_AUDIT_STORE.
process.env.LISTMONK_OPS_AUDIT_STORE = MCP_TEST_AUDIT_STORE_PATH;
// E2E idempotency records must not leak into an operator's configured
// transactional store, and must not collide with a concurrent run.
process.env.LISTMONK_OPS_TRANSACTIONAL_STORE =
	MCP_TEST_TRANSACTIONAL_STORE_PATH;
// Keyed E2E creates must not leak into an operator's configured
// resource-create store either.
process.env.LISTMONK_OPS_RESOURCE_CREATE_STORE =
	MCP_TEST_RESOURCE_CREATE_STORE_PATH;

export const TEST_RESOURCE_PREFIX = "lmops-e2e";

function loadTestEnvironment(): void {
	const loadFile = (path: string): void => {
		if (!existsSync(path)) {
			return;
		}

		const lines = readFileSync(path, "utf8").split(/\r?\n/);
		for (const line of lines) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#")) {
				continue;
			}

			const separatorIndex = trimmed.indexOf("=");
			if (separatorIndex < 0) {
				continue;
			}

			const key = trimmed.slice(0, separatorIndex).trim();
			if (!key) {
				continue;
			}

			let value = trimmed.slice(separatorIndex + 1).trim();
			if (
				(value.startsWith('"') && value.endsWith('"')) ||
				(value.startsWith("'") && value.endsWith("'"))
			) {
				value = value.slice(1, -1);
			}

			if (process.env[key] === undefined) {
				process.env[key] = value;
			}
		}
	};

	// Explicit process env wins, then .env.test.local, then committed defaults.
	for (const envPath of [TEST_ENV_LOCAL_PATH, TEST_ENV_PATH]) {
		loadFile(envPath);
	}
}

function readEnvValue(...keys: string[]): string | undefined {
	for (const key of keys) {
		const value = process.env[key]?.trim();
		if (value) {
			return value;
		}
	}

	return undefined;
}

function formatError(error: unknown): string {
	if (error instanceof Error) {
		return error.message;
	}
	if (error && typeof error === "object" && "message" in error) {
		return String(error.message);
	}
	return String(error);
}

function hasResponseError<T>(response: {
	data?: T;
	error?: unknown;
}): response is { data?: T; error: unknown } {
	return "error" in response && response.error !== undefined;
}

function createResourceSlug(label: string): string {
	const normalized = label
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return normalized.length > 0 ? normalized : "resource";
}

export function buildTestName(label: string): string {
	return `${TEST_RESOURCE_PREFIX}-${createResourceSlug(label)}-${Date.now()}-${Math.random()
		.toString(36)
		.slice(2, 8)}`;
}

export function buildTestEmail(label = "user"): string {
	return `${buildTestName(label)}@example.com`;
}

export function isManagedTestName(name: string | undefined): boolean {
	return (
		typeof name === "string" && name.startsWith(`${TEST_RESOURCE_PREFIX}-`)
	);
}

export function isManagedTestEmail(email: string | undefined): boolean {
	return (
		typeof email === "string" && email.includes(`${TEST_RESOURCE_PREFIX}-`)
	);
}

loadTestEnvironment();

function resolveApiTokenFromLocalStack(): string | undefined {
	if (process.env.LISTMONK_API_TOKEN?.trim()) {
		return process.env.LISTMONK_API_TOKEN.trim();
	}
	if (existsSync(LOCAL_TOKEN_PATH)) {
		const token = readFileSync(LOCAL_TOKEN_PATH, "utf8").trim();
		if (token) {
			return token;
		}
	}

	const dockerCheck = Bun.spawnSync(["docker", "--version"], {
		cwd: REPO_ROOT,
		stdout: "pipe",
		stderr: "pipe",
	});
	if (dockerCheck.exitCode !== 0) {
		return undefined;
	}

	const bootstrapResult = Bun.spawnSync(
		["bun", "run", "stack:bootstrap-auth"],
		{ cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
	);
	if (bootstrapResult.exitCode !== 0 || !existsSync(LOCAL_TOKEN_PATH)) {
		return undefined;
	}

	const token = readFileSync(LOCAL_TOKEN_PATH, "utf8").trim();
	return token.length > 0 ? token : undefined;
}

// Normalize exactly like the shared CLI/MCP resolver, so the resolved-target
// comparison below cannot fail on a normalization difference.
const resolvedBaseUrl = normalizeListmonkApiUrl(
	readEnvValue("LISTMONK_API_URL", "LISTMONK_URL") ||
		"http://localhost:9000/api",
);
const allowRemoteE2E = readEnvValue("LISTMONK_E2E_ALLOW_REMOTE") === "1";

process.env.LISTMONK_API_URL = resolvedBaseUrl;
// CLI and MCP subprocesses spread process.env, so pin them to this target
// rather than an operator's shared connection profile or state directory.
// The directory is left to the OS temp cleanup: Bun registers this shared
// module's hooks only in the first test file that imports it, while later
// files still spawn subprocesses that read this configuration.
Object.assign(
	process.env,
	createIsolatedListmonkEnvironment(
		mkdtempSync(join(tmpdir(), "listmonk-ops-e2e-")),
	),
);
// Assert the resolved target during import instead of in beforeAll: a failing
// hook would stop only the first importing file, whereas a rejected import
// fails every E2E file before any request is sent.
await assertLocalListmonkTarget({
	env: process.env,
	expectedBaseUrl: resolvedBaseUrl,
	allowRemote: allowRemoteE2E,
});

const resolvedUsername = readEnvValue("LISTMONK_USERNAME") || "api-admin";
const resolvedPassword = readEnvValue("LISTMONK_PASSWORD") || "";
const resolvedApiToken =
	readEnvValue("LISTMONK_API_TOKEN") || resolveApiTokenFromLocalStack();

process.env.LISTMONK_USERNAME = resolvedUsername;
process.env.LISTMONK_PASSWORD = resolvedPassword;
process.env.LISTMONK_API_TOKEN = resolvedApiToken || "";

export const TEST_CONFIG = {
	baseUrl: resolvedBaseUrl,
	username: resolvedUsername,
	password: resolvedPassword,
	apiToken: resolvedApiToken,
};

setDefaultTimeout(30000);

// Create test client
export function createTestClient() {
	const authString = TEST_CONFIG.apiToken
		? `${TEST_CONFIG.username}:${TEST_CONFIG.apiToken}`
		: `${TEST_CONFIG.username}:${TEST_CONFIG.password}`;

	return createListmonkClient({
		baseUrl: TEST_CONFIG.baseUrl,
		headers: {
			Authorization: `token ${authString}`,
		},
	});
}

// Test utilities
export async function waitForListmonk(maxRetries = 30) {
	const client = createTestClient();

	for (let i = 0; i < maxRetries; i++) {
		try {
			// Verify authenticated API access, not just process availability.
			const response = await client.list.list({
				query: { page: 1, per_page: 1 },
			});
			if (!("error" in response) && response.data) {
				console.log("✅ Listmonk is ready!");
				return true;
			}
		} catch {
			console.log(`⏳ Waiting for Listmonk... (${i + 1}/${maxRetries})`);
			await new Promise((resolve) => setTimeout(resolve, 1000));
		}
	}

	console.log("❌ Listmonk authenticated readiness check failed.");
	return false;
}

// Clean up test data
export async function cleanupTestData() {
	if (!isLoopbackListmonkUrl(TEST_CONFIG.baseUrl) && !allowRemoteE2E) {
		console.warn("⚠️ Skipping cleanup for non-local MCP E2E target");
		return;
	}

	const client = createTestClient();

	try {
		// Clean up tagged test campaigns.
		const campaigns = await client.campaign.list({
			query: { page: 1, per_page: CLEANUP_PAGE_SIZE },
		});
		if (hasResponseError(campaigns)) {
			throw new Error(formatError(campaigns.error));
		}
		if (campaigns.data?.results) {
			for (const campaign of campaigns.data.results) {
				if (
					isManagedTestName(campaign.name) &&
					typeof campaign.id === "number"
				) {
					try {
						await client.campaign.delete({ path: { id: campaign.id } });
					} catch {
						// Ignore errors when cleaning up
					}
				}
			}
		}

		// Clean up tagged test lists.
		const lists = await client.list.list({
			query: { page: 1, per_page: CLEANUP_PAGE_SIZE },
		});
		if (hasResponseError(lists)) {
			throw new Error(formatError(lists.error));
		}
		if (lists.data?.results) {
			for (const list of lists.data.results) {
				if (isManagedTestName(list.name) && typeof list.id === "number") {
					try {
						await client.list.delete({ path: { list_id: list.id } });
					} catch {
						// Ignore errors when cleaning up
					}
				}
			}
		}

		// Clean up tagged test subscribers.
		const subscribers = await client.subscriber.list({
			query: { page: 1, per_page: CLEANUP_PAGE_SIZE },
		});
		if (hasResponseError(subscribers)) {
			throw new Error(formatError(subscribers.error));
		}
		if (subscribers.data?.results) {
			for (const subscriber of subscribers.data.results) {
				if (
					isManagedTestEmail(subscriber.email) &&
					typeof subscriber.id === "number"
				) {
					try {
						await client.subscriber.delete({ path: { id: subscriber.id } });
					} catch {
						// Ignore errors when cleaning up
					}
				}
			}
		}

		// Clean up tagged test templates. Listmonk returns every template in one
		// unpaginated response and reads no paging parameters for them.
		const templates = await client.template.list();
		if (hasResponseError(templates)) {
			throw new Error(formatError(templates.error));
		}
		if (templates.data?.results) {
			for (const template of templates.data.results) {
				if (
					isManagedTestName(template.name) &&
					typeof template.id === "number"
				) {
					try {
						await client.template.delete({ path: { id: template.id } });
					} catch {
						// Ignore errors when cleaning up
					}
				}
			}
		}

		// Clean up tagged media fixtures. Media is paginated (20 per page by
		// default), so narrow to the managed filename prefix and read one
		// bounded page like the other collections.
		const media = await client.media.list({
			query: {
				page: 1,
				per_page: CLEANUP_PAGE_SIZE,
				query: TEST_RESOURCE_PREFIX,
			},
		});
		if (hasResponseError(media)) {
			throw new Error(formatError(media.error));
		}
		for (const mediaFile of media.data?.results ?? []) {
			if (
				isManagedTestName(mediaFile.filename) &&
				typeof mediaFile.id === "number"
			) {
				try {
					await client.media.deleteById({ path: { id: mediaFile.id } });
				} catch {
					// Ignore errors when cleaning up.
				}
			}
		}
	} catch {
		console.warn("⚠️ Some cleanup operations failed, continuing...");
	}
}

// Setup and teardown for all tests
beforeAll(async () => {
	console.log("🚀 Setting up E2E tests...");
	const ready = await waitForListmonk();
	if (!ready) {
		throw new Error(
			`Listmonk not ready or auth failed (baseUrl=${TEST_CONFIG.baseUrl}, username=${TEST_CONFIG.username})`,
		);
	}
	await cleanupTestData();
});

afterAll(async () => {
	console.log("🧹 Cleaning up after E2E tests...");
	await cleanupTestData();
	await Promise.all([
		rm(MCP_TEST_AUDIT_STORE_PATH, { force: true }),
		rm(`${MCP_TEST_AUDIT_STORE_PATH}.lock`, { force: true }),
		rm(MCP_TEST_TRANSACTIONAL_STORE_PATH, { force: true }),
		rm(`${MCP_TEST_TRANSACTIONAL_STORE_PATH}.lock`, { force: true }),
		rm(MCP_TEST_RESOURCE_CREATE_STORE_PATH, { force: true }),
		rm(`${MCP_TEST_RESOURCE_CREATE_STORE_PATH}.lock`, { force: true }),
	]);
});
