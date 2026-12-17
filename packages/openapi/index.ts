/**
 * Listmonk TypeScript Client
 *
 * A fully type-safe TypeScript client for the Listmonk newsletter and mailing list manager API.
 * Features automatic response flattening, complete type safety, and excellent developer experience.
 */

// ===== IMPORTS =====

import type {
	About,
	Campaign,
	CrudResult,
	ErrorEnvelope,
	FlattenedResponse,
	List,
	ListmonkClient,
	ListPayload,
	ListResult,
	Subscriber,
	Template,
	UserRole,
	UserRoleInput,
	UserRoleOperations,
} from "./src/client/index";
// Client imports
import {
	createClient,
	createListmonkClient,
	createListmonkClientFromEnv,
	ListmonkRedirectError,
	transformResponse,
} from "./src/client/index";

// Configuration imports
import type { ListmonkConfig } from "./src/config";

// ===== EXPORTS =====

/**
 * Main client function
 */
export {
	createClient,
	createListmonkClient,
	createListmonkClientFromEnv,
	ListmonkRedirectError,
	transformResponse,
};

/**
 * Core types
 */
export type {
	ListmonkClient,
	ListmonkConfig,
	UserRole,
	UserRoleInput,
	UserRoleOperations,
};

/**
 * Core entity types
 */
export type { About, Campaign, List, Subscriber, Template };

/**
 * Client results. Methods resolve failures instead of rejecting, so narrow a
 * `CrudResult` or `ListResult` with `"error" in result` before reading `data`.
 */
export type {
	CrudResult,
	ErrorEnvelope,
	FlattenedResponse,
	ListPayload,
	ListResult,
};

export {
	assertNoRedactedSettingsPlaceholders,
	isSettingsCredentialQueryParameter,
	RedactedSettingsPlaceholderError,
	SETTINGS_REDACTED_VALUE,
} from "./src/client/settings-redaction";
export type { RedactedSettingsWrite } from "./src/client/settings-redaction";

export type {
	ListmonkReadiness,
	ReadinessResource,
	ReadinessProbeResult,
	ReadinessProbeState,
} from "./src/client/readiness";
