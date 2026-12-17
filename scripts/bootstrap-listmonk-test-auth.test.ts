import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";

const bootstrap = resolve(import.meta.dir, "bootstrap-listmonk-test-auth.ts");

/** The tag of the image docker-compose.yml starts when LISTMONK_IMAGE is unset. */
const composeDefaultTag = /^\$\{LISTMONK_IMAGE:-[^}]*:([^:@}]+)(?:@[^}]*)?\}$/.exec(
	String(
		(
			Bun.YAML.parse(
				readFileSync(resolve(import.meta.dir, "..", "docker-compose.yml"), "utf8"),
			) as { services: { listmonk: { image: unknown } } }
		).services.listmonk.image,
	),
)?.[1];

function ipv6LoopbackAvailable(): boolean {
	try {
		void Bun.serve({ hostname: "::1", port: 0, fetch: () => new Response() }).stop(
			true,
		);
		return true;
	} catch {
		return false;
	}
}

/**
 * Run the bootstrap with a minimal environment: no GITHUB_ENV or operator shell.
 * It runs under the Bun running these tests, not `bun` from PATH: a
 * version-manager shim there reads its trust state from the real HOME.
 */
async function runBootstrap(
	directory: string,
	apiUrl: string,
	env: Record<string, string> = {},
) {
	const child = Bun.spawn([process.execPath, bootstrap], {
		env: {
			PATH: process.env.PATH ?? "",
			HOME: directory,
			LISTMONK_API_URL: apiUrl,
			LISTMONK_USERNAME: "api-admin",
			LISTMONK_API_TOKEN: "test-token",
			LISTMONK_TEST_TOKEN_FILE: join(directory, "token"),
			...env,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, exitCode] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { stdout, stderr, exitCode };
}

describe("local test-auth bootstrap target guard", () => {
	test("refuses a non-local API URL before any request", async () => {
		const directory = await mkdtemp(join(tmpdir(), "listmonk-bootstrap-"));
		try {
			const result = await runBootstrap(
				directory,
				"https://listmonk.example.invalid/api",
			);

			expect(result.exitCode).not.toBe(0);
			expect(result.stderr).toContain(
				"Refusing to bootstrap credentials for non-local URL https://listmonk.example.invalid/api",
			);
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	test.skipIf(!ipv6LoopbackAvailable())(
		"validates a token on a bracketed IPv6 loopback URL",
		async () => {
			const directory = await mkdtemp(join(tmpdir(), "listmonk-bootstrap-"));
			const requests: string[] = [];
			const server = Bun.serve({
				hostname: "::1",
				port: 0,
				fetch(request) {
					const url = new URL(request.url);
					requests.push(`${request.method} ${url.pathname}${url.search}`);
					if (
						request.headers.get("authorization") !==
						"token api-admin:test-token"
					) {
						return Response.json({ message: "Invalid API token" }, { status: 403 });
					}
					return url.pathname === "/api/about"
						? Response.json({ version: composeDefaultTag })
						: Response.json({ data: { results: [] } });
				},
			});
			try {
				const result = await runBootstrap(
					directory,
					`http://[::1]:${server.port}/api`,
				);

				expect(result.exitCode, result.stderr).toBe(0);
				expect(result.stdout).toContain(
					"Validated Listmonk API token for api-admin",
				);
				expect(requests).toEqual([
					"GET /api/lists?page=1&per_page=1",
					"GET /api/about",
				]);
				expect(await readFile(join(directory, "token"), "utf8")).toBe(
					"test-token\n",
				);
			} finally {
				await server.stop(true);
				await rm(directory, { recursive: true, force: true });
			}
		},
	);
});

/**
 * A loopback Listmonk that rejects the supplied token, accepts the admin
 * login, reports `version` from /about, and fails the user listing that
 * follows the version check, so a run stops right after that check.
 */
function startVersionedListmonk(version: string) {
	const requests: string[] = [];
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			const route = `${request.method} ${new URL(request.url).pathname}`;
			requests.push(route);
			switch (route) {
				case "POST /admin/login":
					return new Response(null, {
						status: 302,
						headers: {
							Location: "/admin",
							"Set-Cookie": "session=test; Path=/",
						},
					});
				case "GET /api/about":
					return Response.json({ version });
				case "GET /api/users":
					return Response.json(
						{ message: "stop after the version check" },
						{ status: 500 },
					);
				default:
					return Response.json(
						{ message: "Invalid API token" },
						{ status: 403 },
					);
			}
		},
	});
	return {
		apiUrl: `http://127.0.0.1:${server.port}/api`,
		requests,
		stop: () => server.stop(true),
	};
}

describe("local test-auth bootstrap version check", () => {
	test("docker-compose.yml reads the Listmonk image from LISTMONK_IMAGE with a pinned default", () => {
		expect(composeDefaultTag).toMatch(/^v\d+\.\d+\.\d+/);
	});

	test.each([
		["the compose default image", {}, composeDefaultTag ?? ""],
		[
			"the LISTMONK_IMAGE tag",
			{ LISTMONK_IMAGE: "listmonk/listmonk:v7.0.0-beta.3" },
			"v7.0.0-beta.3",
		],
		[
			"LISTMONK_EXPECTED_VERSION over the image",
			{
				LISTMONK_IMAGE: "registry.example/listmonk:custom",
				LISTMONK_EXPECTED_VERSION: "v7.0.0",
			},
			"v7.0.0",
		],
	] as Array<[string, Record<string, string>, string]>)(
		"expects the release from %s",
		async (_source, env, reportedVersion) => {
			const directory = await mkdtemp(join(tmpdir(), "listmonk-bootstrap-"));
			const listmonk = startVersionedListmonk(reportedVersion);
			try {
				const result = await runBootstrap(directory, listmonk.apiUrl, env);

				expect(result.stderr).not.toContain("Expected Listmonk");
				expect(result.stderr).toContain("GET /users failed (500)");
				expect(listmonk.requests).toContain("GET /api/users");
			} finally {
				await listmonk.stop();
				await rm(directory, { recursive: true, force: true });
			}
		},
	);

	test("checks the release behind a reused token", async () => {
		const directory = await mkdtemp(join(tmpdir(), "listmonk-bootstrap-"));
		const requests: string[] = [];
		const server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch(request) {
				const url = new URL(request.url);
				requests.push(`${request.method} ${url.pathname}`);
				// The supplied token is valid, but the stack runs another release.
				return url.pathname === "/api/about"
					? Response.json({ version: "v99.0.0" })
					: Response.json({ data: { results: [] } });
			},
		});
		try {
			const result = await runBootstrap(
				directory,
				`http://127.0.0.1:${server.port}/api`,
			);

			expect(result.exitCode).not.toBe(0);
			expect(result.stderr).toContain(
				`Expected Listmonk ${composeDefaultTag?.replace(/^v/, "")}, received v99.0.0`,
			);
			expect(requests).toEqual(["GET /api/lists", "GET /api/about"]);
			expect(existsSync(join(directory, "token"))).toBe(false);
		} finally {
			await server.stop(true);
			await rm(directory, { recursive: true, force: true });
		}
	});

	test("names the expected release when the stack runs another one", async () => {
		const directory = await mkdtemp(join(tmpdir(), "listmonk-bootstrap-"));
		const listmonk = startVersionedListmonk("v99.0.0");
		try {
			const result = await runBootstrap(directory, listmonk.apiUrl, {
				LISTMONK_IMAGE: "listmonk/listmonk:v7.0.0-beta.3",
			});

			expect(result.exitCode).not.toBe(0);
			expect(result.stderr).toContain(
				"Expected Listmonk 7.0.0-beta.3, received v99.0.0; recreate the stack with this LISTMONK_IMAGE (docker compose up -d), or set LISTMONK_IMAGE (or LISTMONK_EXPECTED_VERSION) to the release it runs",
			);
			expect(listmonk.requests).not.toContain("GET /api/users");
		} finally {
			await listmonk.stop();
			await rm(directory, { recursive: true, force: true });
		}
	});

	test("asks for LISTMONK_EXPECTED_VERSION when the image tag names no release", async () => {
		const directory = await mkdtemp(join(tmpdir(), "listmonk-bootstrap-"));
		const listmonk = startVersionedListmonk("v7.0.0");
		try {
			const result = await runBootstrap(directory, listmonk.apiUrl, {
				LISTMONK_IMAGE: "listmonk/listmonk:latest",
			});

			expect(result.exitCode).not.toBe(0);
			expect(result.stderr).toContain(
				"Cannot read a Listmonk version from LISTMONK_IMAGE=listmonk/listmonk:latest; set LISTMONK_EXPECTED_VERSION",
			);
			expect(listmonk.requests).not.toContain("GET /api/about");
		} finally {
			await listmonk.stop();
			await rm(directory, { recursive: true, force: true });
		}
	});
});
