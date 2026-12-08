// OpenAI's "default model" marker, IMPORT-FREE (a policy module: client-safe,
// no cycle). The supplier's latest offered model itself is read server-side
// only, from the catalogue (lib/openai-latest-model.ts); this module only
// says which STORED values mean "the default".

/**
 * The agent_configs.model column default (lib/db/schema.ts, migration 0012
 * `SET DEFAULT 'gpt-realtime-2'`, which also rewrote every row still on the
 * old 'gpt-realtime-mini' default). Every tenant that nobody touched holds it.
 * Since 2026-12-08 it is a MARKER ("OpenAI's default"), served as the latest
 * offered model; it is never offered in an admin picker.
 */
export const CLIENT_DEFAULT_MODEL = "gpt-realtime-2";

/**
 * Does a stored OpenAI model mean "OpenAI's default" (VP 2026-12-08)? Empty /
 * blank, or EXACTLY the column default above: such an account follows the
 * supplier's latest offered model, resolved at read time
 * (lib/openai-latest-model.ts servedOpenaiModel). Any other id (an admin's
 * explicit gpt-realtime-2.1 / mini / 1.5) is KEPT as an explicit choice.
 * Decided by the VP: a stored 'gpt-realtime-2' can't be told apart from an
 * admin who picked 2 explicitly; it is "the default" and follows the latest.
 */
export function followsLatestOpenaiModel(stored: string | null | undefined): boolean {
  const m = (stored ?? "").trim();
  return m === "" || m === CLIENT_DEFAULT_MODEL;
}
