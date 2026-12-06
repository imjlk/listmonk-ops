export { normalizeListmonkApiUrl } from "./listmonk-url";
export {
	commitJsonFileStoreUpdate,
	JsonFileLockTimeoutError,
	JsonFileStoreReadError,
	readJsonFileStore,
	updateJsonFileStore,
	writeJsonFileStore,
} from "./json-file-store";
export type {
	JsonFileLockHolder,
	JsonFileLockOptions,
	JsonFileLockTimeoutDiagnostics,
	JsonFileStore,
	JsonFileStoreUpdate,
} from "./json-file-store";
export {
	createOperationAuditExecutionId,
	createOperationAuditStore,
	DEFAULT_OPERATION_AUDIT_LIMIT,
	getOperationAuditStorePath,
	listOperationAuditEntries,
	OPERATION_AUDIT_STORE_VERSION,
	recordOperationAudit,
} from "./operation-audit";
export type {
	OperationAuditEntry,
	OperationAuditEvent,
	OperationAuditStore,
	OperationAuditStoreOptions,
	OperationAuditSurface,
	RecordOperationAuditInput,
} from "./operation-audit";
export {
	claimTransactionalSend,
	commitTransactionalSend,
	computeTransactionalTargetHash,
	createFileBackedTransactionalIdempotencyStore,
	createTransactionalStoreCapacityError,
	DEFAULT_TRANSACTIONAL_TTL_MS,
	getTransactionalStoreMaxRecords,
	getTransactionalStorePath,
	hashTransactionalPayload,
	isStoredTransactionalSendRecord,
	loadStoredTransactionalDocument,
	newTransactionalIdempotencyKey,
	parseStoredTransactionalDocument,
	releaseTransactionalSend,
	reconcileTransactionalSend,
	TransactionalStoreCapacityError,
	TRANSACTIONAL_STORE_MAX_RECORDS,
	TRANSACTIONAL_STORE_MAX_RECORDS_ENV,
	validateStoredTransactionalStore,
} from "./transactional-idempotency-store";
export type {
	StoredTransactionalDocument,
	TransactionalClaimResult,
	TransactionalIdempotencyStore,
	TransactionalSendRecord,
	TransactionalSendStatus,
	TransactionalStoreOccupancy,
	TransactionalReconciliationOptions,
	TransactionalReconciliationResult,
	TransactionalReconciliationEvent,
} from "./transactional-idempotency-store";
export {
	claimResourceCreate,
	commitResourceCreate,
	createFileBackedResourceCreateIdempotencyStore,
	getResourceCreateStoreMaxRecords,
	getResourceCreateStorePath,
	markResourceCreateUnknown,
	RESOURCE_CREATE_CLAIM_STALE_MS,
	RESOURCE_CREATE_STORE_MAX_RECORDS,
	releaseResourceCreate,
} from "./resource-create-idempotency-store";
export type {
	ResourceCreateClaimConflictReason,
	ResourceCreateClaimResult,
	ResourceCreateIdempotencyStore,
	ResourceCreateStatus,
	ResourceCreateStoreDocument,
	StoredResourceCreateRecord,
} from "./resource-create-idempotency-store";

// Common validation utilities
export const ValidationUtils = {
	validateEmail(email: string): boolean {
		return EMAIL_REGEX.test(email);
	},

	validatePercentage(value: number): boolean {
		return value >= 0 && value <= 100;
	},

	validateRequired(
		value: string | undefined | null,
		fieldName: string,
	): string {
		if (!value || value.trim().length === 0) {
			throw new ValidationError(`${fieldName} is required`);
		}
		return value.trim();
	},
} as const;

// Common constants
export const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
export const MAX_VARIANTS = 10;
export const MIN_SAMPLE_SIZE = 100;
export const DEFAULT_CONFIDENCE_LEVEL = 0.95;

// Error classes
export class ValidationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ValidationError";
	}
}

export class ConfigurationError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ConfigurationError";
	}
}

// Date/time utilities
export const DateUtils = {
	formatDate(date: Date): string {
		return date.toISOString().split("T")[0] ?? "";
	},

	formatDateTime(date: Date): string {
		return date.toLocaleString();
	},

	isValidDate(date: unknown): boolean {
		return date instanceof Date && !Number.isNaN(date.getTime());
	},
} as const;

// CLI output utilities
export const OutputUtils = {
	success(message: string): void {
		console.log(`✅ ${message}`);
	},

	error(message: string): void {
		console.error(`❌ ${message}`);
	},

	info(message: string): void {
		console.log(`ℹ️  ${message}`);
	},

	warning(message: string): void {
		console.log(`⚠️  ${message}`);
	},

	table(data: Record<string, unknown>[]): void {
		console.table(data);
	},

	json(data: unknown): void {
		console.log(JSON.stringify(data, null, 2));
	},
} as const;

export {
	createOutputStrategy,
	humanOutput,
	jsonOutput,
	ndjsonOutput,
	quietOutput,
	type OutputFormat,
	type OutputStrategy,
} from "./output-modes";

export {
	describeListmonkCredentialError,
	getListmonkDataDirectory,
	ListmonkCredentialError,
	resolveConfiguredPath,
	resolveListmonkConfiguration,
} from "./configuration";
export type {
	ConfigurationSource,
	ConfiguredPathOptions,
	ListmonkConfigurationSummary,
	ListmonkConfigurationOptions,
	ResolvedListmonkConfiguration,
} from "./configuration";
