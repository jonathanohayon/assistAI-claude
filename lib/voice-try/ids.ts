// The try account's fixed ids (issue #669), import-free so pure modules (the
// mint, the sign-in decision) can use them without the database layer. The
// account itself, its ensure and the SQL predicate: lib/voice-try/account.ts.

/** The try account (users.id). Fixed: every predicate keys on it. */
export const TRY_ACCOUNT_ID = "a2b4859d-a560-4d05-a9c4-d543b61f4f65";
/** Its ONE connector (connectors.id): the sample agent, voice mode. */
export const TRY_CONNECTOR_ID = "265ab4cb-2ebe-4f25-b13f-eeafaa7b51f6";
/**
 * Its agent_configs row. A third fixed id because agent_configs has no unique
 * constraint on user_id: ON CONFLICT (id) is the only idempotent insert.
 */
export const TRY_AGENT_CONFIG_ID = "4a4b8fe3-e70e-4219-aa47-2f638d18898f";

/** True for the try account's id (any case). Never matches on an e-mail. */
export function isTryAccount(id: string | null | undefined): boolean {
  return typeof id === "string" && id.toLowerCase() === TRY_ACCOUNT_ID;
}
