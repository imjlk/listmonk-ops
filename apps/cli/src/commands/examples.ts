import { getOutput } from "../lib/output";
import { defineCommand } from "../lib/command";

export default defineCommand({
	name: "examples",
	description: "Show common command examples",
	handler: async () => {
		getOutput().info("Listmonk CLI examples");
		getOutput().json({
			examples: [
				"# Health check",
				"listmonk-cli status",
				"",
				"# Campaigns",
				"listmonk-cli campaigns list",
				"listmonk-cli campaigns get --id 123",
				"",
				"# Lists",
				"listmonk-cli lists list",
				"listmonk-cli lists get --id 456",
				"",
				"# Subscribers",
				"listmonk-cli subscribers list --page 1 --per-page 20",
				'listmonk-cli subscribers create --email user@example.com --name "User" --lists 1,2',
				"",
				"# Templates",
				'listmonk-cli templates create --name "tx-default" --type tx --body "Hello {{ .Subscriber.Email }}"',
				"",
				"# Template releases: check exits 0 on a match, 2 on drift, 1 on failure (docs/template-release.md)",
				"listmonk-cli templates check --manifest-file ./templates.json",
				"listmonk-cli templates reconcile --manifest-file ./templates.json --confirm",
				"listmonk-cli templates reconcile --manifest-file ./templates.json --no-dry-run --confirm",
				"listmonk-cli templates resolve --map-file ./locales.json --format json",
				"",
				"# Transactional",
				'listmonk-cli tx send --template-id 10 --subscriber-email user@example.com --data \'{"name":"User"}\'',
				"",
				"# A/B test",
				"listmonk-cli abtest interactive --interactive",
				'listmonk-cli abtest create --name "Subject test" --campaign-id 100 --lists 1,2 --variants \'[{"name":"A"},{"name":"B"}]\' --confirm',
				"",
				"# Ops automation",
				"listmonk-cli ops preflight --campaign-id 100",
				"listmonk-cli ops guard --campaign-id 100 --pause-on-breach true --confirm",
				"listmonk-cli ops digest --hours 24",
				"",
				"# Shell completion",
				"listmonk-cli complete zsh",
				"source <(listmonk-cli complete zsh)",
			],
		});
	},
});
