import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createListmonkRuntimeClient,
	sendExternalTransactionalEmail,
} from "@listmonk-ops/openapi/runtime";
import { LISTMONK_USER_ROLE_PERMISSION_PRESETS } from "@listmonk-ops/operations";
import { findMailpitMessage } from "./mailpit.js";
import {
	buildTestEmail,
	buildTestName,
	createTestClient,
	TEST_CONFIG,
} from "../setup.js";
import { expectData } from "../support/api-result.js";

const CLI_DIRECTORY = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../../apps/cli",
);
const CLI_ENTRY = resolve(CLI_DIRECTORY, "src/index.ts");

// Credential sources the CLI prefers over LISTMONK_API_TOKEN. They are
// dropped so that each send runs as the restricted API user under test.
const PREFERRED_CREDENTIAL_ENV = [
	"LISTMONK_API_TOKEN_FILE",
	"LISTMONK_OPS_CONFIG",
	"LISTMONK_OPS_PROFILE",
	"LISTMONK_PASSWORD",
] as const;

type ApiUser = { id: number; username: string; token: string };

type Fixtures = {
	listmonkMajor: number;
	subscriberId: number;
	subscriberEmail: string;
	templateId: number;
	/** The preset user role plus a list role with list:get on the list. */
	presetWithListRole: ApiUser;
	/** The preset user role without a list role. */
	presetOnly: ApiUser;
	/** A user role with tx:send alone. */
	txSendOnly: ApiUser;
};

type CliResult = { exitCode: number; stdout: string; output: string };

function apiUrl(path: string): string {
	return `${TEST_CONFIG.baseUrl.replace(/\/+$/, "")}${path}`;
}

/** Calls the Listmonk API as the admin test user. */
async function adminRequest<T>(
	method: string,
	path: string,
	body?: unknown,
): Promise<T> {
	const response = await fetch(apiUrl(path), {
		method,
		headers: {
			Authorization: `token ${TEST_CONFIG.username}:${TEST_CONFIG.apiToken || TEST_CONFIG.password}`,
			...(body === undefined ? {} : { "Content-Type": "application/json" }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await response.text();
	if (!response.ok) {
		throw new Error(`${method} ${path} failed: ${response.status} ${text}`);
	}
	return (text ? JSON.parse(text) : {}) as T;
}

async function readListmonkMajorVersion(): Promise<number> {
	// Listmonk returns /about without the usual `data` envelope.
	const about = await adminRequest<{
		version?: string;
		data?: { version?: string };
	}>("GET", "/about");
	const version = about.version ?? about.data?.version ?? "";
	const major = Number(/^v?(\d+)\./.exec(version)?.[1]);
	if (!Number.isInteger(major)) {
		throw new Error(`Listmonk /about reported no version: ${version}`);
	}
	return major;
}

function requireId(value: { id?: number } | undefined, label: string): number {
	if (!value?.id) throw new Error(`${label} returned no ID`);
	return value.id;
}

function runCliSendToSubscriber(
	user: ApiUser,
	fixtures: Fixtures,
	subject: string,
): CliResult {
	const env: Record<string, string | undefined> = { ...process.env };
	for (const name of PREFERRED_CREDENTIAL_ENV) delete env[name];
	const result = Bun.spawnSync(
		[
			"bun",
			CLI_ENTRY,
			"--format",
			"ndjson",
			"tx",
			"send",
			"--template-id",
			String(fixtures.templateId),
			"--subscriber-id",
			String(fixtures.subscriberId),
			"--subject",
			subject,
		],
		{
			cwd: CLI_DIRECTORY,
			env: {
				...env,
				BUN_FORCE_COLOR: "0",
				LISTMONK_API_URL: TEST_CONFIG.baseUrl,
				LISTMONK_USERNAME: user.username,
				LISTMONK_API_TOKEN: user.token,
			},
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const stdout = result.stdout.toString();
	return {
		exitCode: result.exitCode,
		stdout,
		output: `${stdout}\n${result.stderr.toString()}`.trim(),
	};
}

function expectCliSent(result: CliResult): void {
	if (result.exitCode !== 0) {
		throw new Error(
			`CLI transactional send failed with exit ${result.exitCode}: ${result.output}`,
		);
	}
	// The structured result is the last stdout line.
	const lastLine = result.stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean)
		.at(-1);
	expect(JSON.parse(lastLine ?? "null")).toMatchObject({ sent: true });
}

async function expectDelivered(recipient: string, subject: string) {
	const deadline = Date.now() + 20_000;
	while (Date.now() < deadline) {
		try {
			if (await findMailpitMessage(recipient, subject)) return;
		} catch {
			// Mailpit may not have stored the message yet.
		}
		await Bun.sleep(250);
	}
	throw new Error(`Mailpit has no message to ${recipient} titled ${subject}`);
}

describe("Transactional sends with least-privilege API users", () => {
	const api = createTestClient();
	const prefix = buildTestName("tx-least-privilege");
	// Undo steps in creation order; cleanup runs them in reverse.
	const undo: Array<() => Promise<unknown>> = [];
	let fixtures: Fixtures;

	async function cleanUp(): Promise<void> {
		const failures: string[] = [];
		for (const step of undo.splice(0).reverse()) {
			try {
				const result = await step();
				if (result && typeof result === "object" && "error" in result) {
					failures.push(JSON.stringify(result.error));
				}
			} catch (error) {
				failures.push(error instanceof Error ? error.message : String(error));
			}
		}
		if (failures.length > 0) {
			throw new Error(`Fixture cleanup failed: ${failures.join("; ")}`);
		}
	}

	async function createUserRole(
		label: string,
		permissions: readonly string[],
	): Promise<number> {
		const created = await adminRequest<{ data?: { id?: number } }>(
			"POST",
			"/roles/users",
			{ name: `${prefix}-${label}`, permissions },
		);
		const id = requireId(created.data, `User role ${label}`);
		undo.push(() => adminRequest("DELETE", `/roles/${id}`));
		return id;
	}

	async function createApiUser(
		label: string,
		userRoleId: number,
		listRoleId?: number,
	): Promise<ApiUser> {
		const username = `${prefix}-${label}`;
		const created = await adminRequest<{
			data?: { id?: number; password?: string };
		}>("POST", "/users", {
			username,
			name: username,
			type: "api",
			status: "enabled",
			user_role_id: userRoleId,
			...(listRoleId === undefined ? {} : { list_role_id: listRoleId }),
		});
		const id = requireId(created.data, `API user ${label}`);
		undo.push(() => adminRequest("DELETE", `/users/${id}`));
		const token = created.data?.password;
		if (!token) throw new Error(`Listmonk returned no token for ${label}`);
		return { id, username, token };
	}

	beforeAll(async () => {
		try {
			const listmonkMajor = await readListmonkMajorVersion();
			const listId = requireId(
				expectData(
					await api.list.create({
						body: { name: prefix, type: "private", optin: "single" },
					}),
					"List fixture",
				),
				"List fixture",
			);
			undo.push(() => api.list.delete({ path: { list_id: listId } }));
			const subscriberEmail = buildTestEmail("tx-least-privilege");
			const subscriberId = requireId(
				expectData(
					await api.subscriber.create({
						body: {
							email: subscriberEmail,
							name: "Least-privilege recipient",
							status: "enabled",
							lists: [listId],
							preconfirm_subscriptions: true,
						},
					}),
					"Subscriber fixture",
				),
				"Subscriber fixture",
			);
			undo.push(() => api.subscriber.delete({ path: { id: subscriberId } }));
			const templateId = requireId(
				expectData(
					await api.template.create({
						body: {
							name: prefix,
							type: "tx",
							subject: prefix,
							body: "<p>Least-privilege transactional delivery.</p>",
						},
					}),
					"Template fixture",
				),
				"Template fixture",
			);
			undo.push(() => api.template.delete({ path: { id: templateId } }));

			const presetRoleId = await createUserRole(
				"runtime",
				LISTMONK_USER_ROLE_PERMISSION_PRESETS.transactionalSubscriberRuntime,
			);
			const txSendRoleId = await createUserRole("tx-send", ["tx:send"]);
			const listRole = await adminRequest<{ data?: { id?: number } }>(
				"POST",
				"/roles/lists",
				{
					name: `${prefix}-list-get`,
					lists: [{ id: listId, permissions: ["list:get"] }],
				},
			);
			const listRoleId = requireId(listRole.data, "List role");
			undo.push(() => adminRequest("DELETE", `/roles/${listRoleId}`));

			fixtures = {
				listmonkMajor,
				subscriberId,
				subscriberEmail,
				templateId,
				presetWithListRole: await createApiUser(
					"listed",
					presetRoleId,
					listRoleId,
				),
				presetOnly: await createApiUser("unlisted", presetRoleId),
				txSendOnly: await createApiUser("tx-send", txSendRoleId),
			};
		} catch (error) {
			await cleanUp().catch(() => undefined);
			throw error;
		}
	});

	afterAll(cleanUp);

	test("the preset with a list role sends to a subscriber by ID through the CLI", async () => {
		const subject = buildTestName("tx-least-privilege-listed");
		expectCliSent(
			runCliSendToSubscriber(fixtures.presetWithListRole, fixtures, subject),
		);
		await expectDelivered(fixtures.subscriberEmail, subject);
	});

	test("an external-recipient send needs only tx:send", async () => {
		const recipient = buildTestEmail("tx-least-privilege-external");
		const subject = buildTestName("tx-least-privilege-external");
		const client = createListmonkRuntimeClient({
			baseUrl: TEST_CONFIG.baseUrl,
			username: fixtures.txSendOnly.username,
			accessToken: fixtures.txSendOnly.token,
			allowLoopbackHttp: true,
		});
		await expect(
			sendExternalTransactionalEmail({
				client,
				templateId: fixtures.templateId,
				recipient,
				subject,
			}),
		).resolves.toMatchObject({ sent: true });
		await expectDelivered(recipient, subject);
	});

	// Listmonk 6.2 checks only tx:send on a transactional send. Listmonk 7 also
	// requires subscribers:get and read access to one of the subscriber's lists,
	// and the error then names the missing grant.
	test.each([
		{
			user: "presetOnly" as const,
			denial: (f: Fixtures) => `Permission denied: subscriber: ${f.subscriberId}`,
			hint: "a list role with list:get",
		},
		{
			user: "txSendOnly" as const,
			denial: () => "Permission denied: subscribers:get",
			hint: "requires subscribers:get (or subscribers:get_all)",
		},
	])("a subscriber send as $user follows the Listmonk release's permission check", async ({
		user,
		denial,
		hint,
	}) => {
		const subject = buildTestName("tx-least-privilege-denied");
		const result = runCliSendToSubscriber(fixtures[user], fixtures, subject);
		if (fixtures.listmonkMajor >= 7) {
			expect(result.exitCode).not.toBe(0);
			expect(result.output).toContain(denial(fixtures));
			expect(result.output).toContain(hint);
		} else {
			expectCliSent(result);
			await expectDelivered(fixtures.subscriberEmail, subject);
		}
	});
});
