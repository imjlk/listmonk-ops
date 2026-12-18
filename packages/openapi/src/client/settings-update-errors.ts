import type { CrudResult } from "./response";

/**
 * What to change for the settings update 400s whose message does not say.
 * Matching relies on Listmonk's own messages, which it does not translate;
 * both were checked against Listmonk v7.0.0-beta.3.
 */
function settingsUpdateHint(message: string): string | undefined {
	// Listmonk 6.2 names the key of a value it cannot decode; Listmonk 7
	// answers with the bare status text.
	if (message === "Bad Request") {
		return "Listmonk 7 answers a bare Bad Request, naming no key, when a value has the wrong JSON type: it takes `app.from_email` as a list of addresses and `bounce.ses`, `bounce.sendgrid`, `upload.filesystem` and `upload.s3` as objects, where Listmonk 6.2 takes one address and flat keys";
	}
	if (
		message.startsWith(
			"bounce.sendgrid.key: must be a base64-encoded ECDSA public key",
		)
	) {
		return 'Listmonk 7 checks the SendGrid key on every settings update, including a stored key it keeps because `bounce.sendgrid.key` arrived empty, so a key an earlier release saved in another format blocks every update: send a valid key, or clear the stored one with `PUT /api/settings/bounce.sendgrid` and the body `{"enabled": false, "key": ""}`, which replaces the key instead of keeping it';
	}
	return undefined;
}

/**
 * Append what to change to the message of a settings update that Listmonk
 * refused with a 400 that does not say. Every other result passes through
 * unchanged.
 */
export function explainSettingsUpdateError<T>(
	result: CrudResult<T>,
): CrudResult<T> {
	if (!("error" in result) || result.response?.status !== 400) return result;
	const { error } = result;
	if (typeof error !== "object" || error === null) return result;
	const { message } = error as { message?: unknown };
	if (typeof message !== "string") return result;
	const hint = settingsUpdateHint(message);
	return hint === undefined
		? result
		: { ...result, error: { ...error, message: `${message}. ${hint}` } };
}
