/**
 * Postgres schema versions that this release's runtime stores create and
 * migrate to. They live in this leaf module so the read-only reader can import
 * them without importing the runtime stores, which import the reader.
 */

/** Schema version of the sequence runtime's Postgres store. */
export const SEQUENCE_POSTGRES_SCHEMA_VERSION = 3;

/** Schema version of the outbound webhook runtime's Postgres store. */
export const OUTBOUND_WEBHOOK_POSTGRES_SCHEMA_VERSION = 3;
