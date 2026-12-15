import type { ListmonkRuntimeClient } from "../runtime";
import { defineTransactionalTemplate } from "../runtime";

/**
 * Compile-time contract for defineTransactionalTemplate: the sender's data
 * type comes from the validator, and the template ID cannot be overridden.
 */
export async function transactionalTemplateContract(client: ListmonkRuntimeClient) {
	const sendCode = defineTransactionalTemplate({
		templateId: 42,
		validate: (data: Record<string, unknown>): data is { code: string } =>
			typeof data.code === "string" && data.code.length > 0,
	});
	const recipient = "reader@example.com";
	await sendCode({ client, recipient, data: { code: "1234" } });

	// @ts-expect-error data is required.
	await sendCode({ client, recipient });
	await sendCode({
		client,
		recipient,
		// @ts-expect-error the required key is missing.
		data: { token: "1234" },
	});
	await sendCode({
		client,
		recipient,
		data: {
			// @ts-expect-error the value has the wrong type.
			code: 1234,
		},
	});
	await sendCode({
		client,
		recipient,
		data: { code: "1234" },
		// @ts-expect-error the template ID is bound by the definition.
		templateId: 7,
	});
}
