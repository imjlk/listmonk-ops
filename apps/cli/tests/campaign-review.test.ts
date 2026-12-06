import { afterAll, describe, expect, test } from "bun:test";
import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	isolatedCliEnvironment,
	sourceCliCommand,
} from "./support/cli-process";

const cliDirectory = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const directory = mkdtempSync(join(tmpdir(), "campaign-review-cli-"));
const calls: string[] = [];
// Campaign 44's final revision read creates this path, as a concurrent
// writer could after the destination pre-check.
const racedSnapshot = join(directory, "raced.json");
let campaign44Reads = 0;
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(request) {
 const path = new URL(request.url).pathname;
 calls.push(`${request.method} ${path}`);
 if (request.method !== "GET") return new Response("Mutations forbidden", { status: 405 });
 if (/^\/api\/campaigns\/4[234]\/preview$/.test(path)) return new Response("<p>Preview</p>", { headers: { "content-type": "text/html" } });
 if (path === "/api/campaigns/42") return Response.json({ data: { id: 42, uuid: "review-uuid", updated_at: "r1", name: "Review", subject: "Hello", body: "Body", status: "draft", lists: [{ id: 7 }] } });
 if (path === "/api/campaigns/44") {
  if (++campaign44Reads === 2) writeFileSync(racedSnapshot, "raced");
  return Response.json({ data: { id: 44, uuid: "raced-uuid", updated_at: "r1", name: "Review", subject: "Hello", body: "Body", status: "draft", lists: [{ id: 7 }] } });
 }
 // Listmonk 6.2 keeps a deleted target list's name with a null ID.
 if (path === "/api/campaigns/43") return Response.json({ data: { id: 43, uuid: "deleted-list-uuid", updated_at: "r1", name: "Review", subject: "Hello", body: "Body", status: "draft", lists: [{ id: 7, name: "Audience" }, { id: null, name: "Retired list" }] } });
 if (path === "/api/lists/7") return Response.json({ data: { id: 7, name: "Audience", subscriber_count: 10 } });
 return new Response("Not found", { status: 404 });
} });
afterAll(async () => {
	await server.stop(true);
	rmSync(directory, { recursive: true, force: true });
});
async function run(args: string[], campaignId = "42") {
	const child = Bun.spawn(
		sourceCliCommand([
			"ops",
			"campaign-review",
			"--campaign-id",
			campaignId,
			"--format",
			"json",
			...args,
		]),
		{
			cwd: cliDirectory,
			env: isolatedCliEnvironment(join(directory, "home"), {
				BUN_FORCE_COLOR: "0",
				LISTMONK_API_URL: `http://127.0.0.1:${server.port}/api`,
				LISTMONK_USERNAME: "review-test",
				LISTMONK_API_TOKEN: "test-token",
				LISTMONK_OPS_AUDIT_STORE: join(directory, "audit.json"),
			}),
			stdout: "pipe",
			stderr: "pipe",
		},
	);
	const [stdout, stderr, code] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { stdout, stderr, code };
}
describe("campaign review CLI", () => {
	test("exports private snapshot and compares it without sending or overwriting", async () => {
		const path = join(directory, "review.json");
		const first = await run(["--snapshot-output", path]);
		expect(first.code).toBe(0);
		expect(first.stderr).toBe("");
		const result = JSON.parse(first.stdout);
		expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(result.snapshot);
		if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
		const compare = await run(["--compare", path]);
		expect(compare.code).toBe(0);
		expect(JSON.parse(compare.stdout).comparison).toEqual({
			compared: true,
			changed_fields: [],
			messages: [],
		});
		const saved = readFileSync(path, "utf8");
		expect((await run(["--snapshot-output", path])).code).not.toBe(0);
		expect(readFileSync(path, "utf8")).toBe(saved);
		expect(calls.every((call) => call.startsWith("GET "))).toBe(true);
		expect(calls.some((call) => /status|test|subscribers/.test(call))).toBe(
			false,
		);
	}, 20000);
	test("rejects malformed and oversized snapshot files before remote reads", async () => {
		const invalid = join(directory, "invalid.json");
		writeFileSync(invalid, "{secret-invalid");
		const large = join(directory, "large.json");
		writeFileSync(large, "x".repeat(262145));
		const before = calls.length;
		for (const path of [invalid, large]) expect((await run(["--compare", path])).code).not.toBe(0);
		expect(calls.length).toBe(before);
	}, 15000);
	test("rejects an existing or unusable snapshot destination before remote reads", async () => {
		const path = join(directory, "refresh.json");
		expect((await run(["--snapshot-output", path])).code).toBe(0);
		const saved = readFileSync(path, "utf8");
		const before = calls.length;
		// Compare-then-refresh with one path fails fast instead of after the review.
		const refresh = await run(["--compare", path, "--snapshot-output", path]);
		expect(refresh.code).not.toBe(0);
		expect(refresh.stdout).toBe("");
		expect(JSON.parse(refresh.stderr).error.message).toBe(
			`Snapshot output already exists and is never overwritten; choose a new path: ${path}`,
		);
		const missing = join(directory, "missing", "review.json");
		const unusable = await run(["--snapshot-output", missing]);
		expect(unusable.code).not.toBe(0);
		expect(JSON.parse(unusable.stderr).error.message).toBe(
			`Snapshot output directory does not exist: ${join(directory, "missing")}`,
		);
		expect(calls.length).toBe(before);
		expect(readFileSync(path, "utf8")).toBe(saved);
		expect(
			readdirSync(directory).filter((name) => name.startsWith(".campaign-review-")),
		).toEqual([]);
	}, 20000);
	test("keeps the collected review on stdout when publishing finds a new destination", async () => {
		const review = await run(["--snapshot-output", racedSnapshot], "44");
		expect(campaign44Reads).toBe(2);
		expect(review.code).not.toBe(0);
		expect(JSON.parse(review.stdout).snapshot).toMatchObject({
			campaign_id: 44,
			campaign_uuid: "raced-uuid",
		});
		expect(JSON.parse(review.stderr).error.message).toBe(
			`Snapshot output already exists and is never overwritten; choose a new path: ${racedSnapshot}`,
		);
		expect(readFileSync(racedSnapshot, "utf8")).toBe("raced");
		expect(
			readdirSync(directory).filter((name) => name.startsWith(".campaign-review-")),
		).toEqual([]);
	}, 15000);
	test("reports a deleted target list as a warning instead of failing", async () => {
		const before = calls.length;
		const review = await run([], "43");
		expect(review.code).toBe(0);
		expect(review.stderr).toBe("");
		const result = JSON.parse(review.stdout);
		expect(result.snapshot.lists).toEqual([
			{ id: 7, name: "Audience", subscriber_count: 10 },
		]);
		expect(result.preflight.checks).toContainEqual({
			id: "review_deleted_list",
			level: "warn",
			message: 'Target list "Retired list" was deleted and is excluded from the audience estimate',
		});
		expect(
			calls.slice(before).filter((call) => call.startsWith("GET /api/lists/")),
		).toEqual(["GET /api/lists/7"]);
	}, 15000);
});
