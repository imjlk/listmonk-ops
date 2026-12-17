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
import { expectData } from "./support/api-result.js";
import {
	deleteFixture,
	errorMessage,
	FIXTURE_DELETE_ORDER,
	type FixtureKind,
} from "./support/fixtures.js";

const TESTS_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TESTS_DIR, "../../..");
const TEST_ENV_PATH = resolve(TESTS_DIR, ".env.test");
const TEST_ENV_LOCAL_PATH = resolve(TESTS_DIR, ".env.test.local");
// Rows per request of the cleanup sweep, which reads every page.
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

// E2E tests start every managed address with the prefix (`buildTestEmail`, or
// `buildTestName` and a domain), so an address that only contains it elsewhere
// is not a test fixture.
export function isManagedTestEmail(email: string | undefined): boolean {
	return (
		typeof email === "string" && email.startsWith(`${TEST_RESOURCE_PREFIX}-`)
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
/** A client for the E2E target; `timeout` overrides the request timeout. */
export function createTestClient(options: { timeout?: number } = {}) {
	const authString = TEST_CONFIG.apiToken
		? `${TEST_CONFIG.username}:${TEST_CONFIG.apiToken}`
		: `${TEST_CONFIG.username}:${TEST_CONFIG.password}`;

	return createListmonkClient({
		baseUrl: TEST_CONFIG.baseUrl,
		headers: {
			Authorization: `token ${authString}`,
		},
		timeout: options.timeout,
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

// Listmonk reads the subscriber `query` parameter as an SQL expression, so the
// sweep reads only subscribers whose address starts with the managed prefix.
// The prefix has no LIKE wildcard (`%` or `_`).
const MANAGED_SUBSCRIBER_QUERY = `subscribers.email LIKE '${TEST_RESOURCE_PREFIX}-%'`;

type ManagedFixture = { id: number; label: string };

type PageResult<T> =
	| { data: { results: T[]; total: number } }
	| { error: unknown };

// Read a paginated collection to its last page before anything is deleted,
// so that a delete cannot shift a later page.
async function readAllPages<T>(
	collection: string,
	readPage: (page: number) => Promise<PageResult<T>>,
): Promise<T[]> {
	const items: T[] = [];
	for (let page = 1; ; page += 1) {
		const { results, total } = expectData(
			await readPage(page),
			`Reading ${collection} page ${page}`,
		);
		items.push(...results);
		if (results.length === 0 || items.length >= total) {
			return items;
		}
	}
}

function managedFixtures<T extends { id?: number }>(
	items: readonly T[],
	labelOf: (item: T) => string | undefined,
	isManaged: (label: string) => boolean,
): ManagedFixture[] {
	return items.flatMap((item) => {
		const label = labelOf(item);
		return typeof item.id === "number" &&
			label !== undefined &&
			isManaged(label)
			? [{ id: item.id, label }]
			: [];
	});
}

async function readManagedFixtures(
	client: ReturnType<typeof createTestClient>,
	kind: FixtureKind,
): Promise<ManagedFixture[]> {
	switch (kind) {
		case "campaign":
			return managedFixtures(
				await readAllPages("campaigns", (page) =>
					client.campaign.list({
						query: { page, per_page: CLEANUP_PAGE_SIZE },
					}),
				),
				(campaign) => campaign.name,
				isManagedTestName,
			);
		case "subscriber":
			return managedFixtures(
				await readAllPages("subscribers", (page) =>
					client.subscriber.list({
						query: {
							page,
							per_page: CLEANUP_PAGE_SIZE,
							query: MANAGED_SUBSCRIBER_QUERY,
						},
					}),
				),
				(subscriber) => subscriber.email,
				isManagedTestEmail,
			);
		case "list":
			return managedFixtures(
				await readAllPages("lists", (page) =>
					client.list.list({ query: { page, per_page: CLEANUP_PAGE_SIZE } }),
				),
				(list) => list.name,
				isManagedTestName,
			);
		case "template":
			// Listmonk returns every template in one unpaginated response and
			// reads no paging parameters for them.
			return managedFixtures(
				expectData(await client.template.list(), "Reading templates").results,
				(template) => template.name,
				isManagedTestName,
			);
		case "media":
			// Listmonk narrows media to filenames holding the managed prefix.
			return managedFixtures(
				await readAllPages("media", (page) =>
					client.media.list({
						query: {
							page,
							per_page: CLEANUP_PAGE_SIZE,
							query: TEST_RESOURCE_PREFIX,
						},
					}),
				),
				(mediaFile) => mediaFile.filename,
				isManagedTestName,
			);
	}
}

/**
 * Delete every managed (`lmops-e2e-` prefixed) fixture on the stack.
 * Best-effort but visible: a collection that cannot be read or a fixture that
 * cannot be deleted is reported with `console.warn`, and the sweep goes on.
 *
 * The sweep cannot tell a live fixture of another run from an abandoned one,
 * so the suite needs a Listmonk that no other run uses at the same time. It
 * already needs one for other reasons: maintenance-parity deletes every
 * subscriber without a list, and templates-parity changes the default
 * template.
 */
export async function cleanupTestData(): Promise<void> {
	if (!isLoopbackListmonkUrl(TEST_CONFIG.baseUrl) && !allowRemoteE2E) {
		console.warn("⚠️ Skipping cleanup for non-local MCP E2E target");
		return;
	}

	const client = createTestClient();
	const removed: string[] = [];
	for (const kind of FIXTURE_DELETE_ORDER) {
		let fixtures: ManagedFixture[];
		try {
			fixtures = await readManagedFixtures(client, kind);
		} catch (error) {
			console.warn(
				`⚠️ Could not read managed E2E ${kind} fixtures: ${errorMessage(error)}`,
			);
			continue;
		}
		let deleted = 0;
		for (const fixture of fixtures) {
			try {
				await deleteFixture(client, kind, fixture.id);
				deleted += 1;
			} catch (error) {
				console.warn(
					`⚠️ E2E ${kind} ${fixture.id} (${fixture.label}) was not cleaned up: ${errorMessage(error)}`,
				);
			}
		}
		if (deleted > 0) {
			removed.push(`${deleted} ${kind}`);
		}
	}
	if (removed.length > 0) {
		console.log(`🧹 Removed managed E2E fixtures: ${removed.join(", ")}`);
	}
}

// Bun attaches hooks that an imported module registers at module scope to the
// first test file that imports it, so these run around that file only. Their
// sweep removes what an interrupted earlier run left behind; every file
// deletes the fixtures it creates itself (support/fixtures.ts).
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
