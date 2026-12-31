// The legacy connector card (B1, states B7). Pure (the secret check opens a
// sealed secret with the env's key, nothing else).
//
// ZERO connector rows = today's behaviour exactly: the account-level
// agent_configs.tools_config.clientAgent. Whenever that setting has an
// ADDRESS (a url), ON or OFF, the page shows it as ONE derived card (id
// "legacy", derived: true) riding on the account's main number (its oldest,
// lib/phone/oldest-number.ts): switched off it is an "off" card, it never
// vanishes (B7). Nothing is written here: the card's FIRST edit / save turns
// it into a row (B4). Once the account has EVER had a connector row
// (soft-deleted included) there is no derived card: the rows are the truth
// (none live = the empty state).
// The card's display name is the FE's (localized) when `name` is "".
// State (lib/connectors/state.ts): off / setup_incomplete from the same
// static serving checks as a row; the legacy card has no stored test result
// nor connector-attributed call, so never "unreachable" from them.

import { newResourceRefused } from "../sites-live";
import { parseTools } from "../tools/store";
import { isConnectorAvatar } from "./avatars";
import type { ConnectorCard } from "./deletable";
import { clientAgentSetupIssue, type ConnectorSetupIssue } from "./serving-checks";
import { connectorState, lastTestOutcome, type ConnectorOutcome } from "./state";
import type { ConnectorMode } from "./types";

type Env = Record<string, string | undefined>;

export const LEGACY_CONNECTOR_ID = "legacy" as const;

export type LegacyInput = {
  /** How many connector rows the account has EVER had (soft-deleted included). */
  connectorRowCount: number;
  /** agent_configs.tools_config as stored (NULL = never written). */
  toolsConfig: unknown;
  /** The account's main (oldest) number, or null when it has none. */
  mainNumber: { phoneNumber: string; label: string } | null;
  /**
   * SITE11: the account's users.site and role. Once vox is live (SITES_LIVE),
   * a reception (non-admin) account is no longer offered the legacy card
   * (legacyCardOffered). Omitted = offered (today's card).
   */
  account?: { site: string | null | undefined; role: string | null | undefined };
};

/**
 * SITE11: whether the legacy account-level agent card, and its routes (GET /
 * PATCH / test on id "legacy", the account-level clientAgent writes of PUT
 * /api/dashboard/tools and its test), are offered to this account. False for
 * a reception non-admin account once vox is live (Connect moved to vox,
 * lib/sites-live.ts newResourceRefused): the card is not shown and its routes
 * answer as if there were none. The stored agent_configs.tools_config.
 * clientAgent is NEVER deleted nor changed by this, and the call path still
 * reads it exactly as before (lib/agent/session-config never asks this).
 */
export function legacyCardOffered(
  account: { site: string | null | undefined; role: string | null | undefined },
  env: Env = process.env,
): boolean {
  return !newResourceRefused(account, "connect", env);
}

/** SITE11 (VP): a PUT /api/dashboard/tools clientAgent patch that only switches the agent OFF; allowed even when the card is not offered. The patch is exactly { enabled: false } (a switch-off, nothing else). */
export function clientAgentOffOnly(ca: unknown): boolean {
  if (!ca || typeof ca !== "object" || Array.isArray(ca)) return false;
  const keys = Object.keys(ca);
  return keys.length === 1 && keys[0] === "enabled" && (ca as { enabled: unknown }).enabled === false;
}

// `deletable` is set by the page (lib/connectors/deletable.ts withDeletable).
export function legacyConnectorView(input: LegacyInput, env: Env = process.env): ConnectorCard | null {
  if (input.connectorRowCount > 0) return null;
  if (input.account && !legacyCardOffered(input.account, env)) return null;
  const parsed = parseTools(input.toolsConfig);
  if (!parsed.ok) return null;
  const ca = parsed.value.clientAgent;
  if (!ca.url.trim()) return null;
  const st = connectorState({
    enabled: ca.enabled,
    setupIssue: ca.enabled ? clientAgentSetupIssue({ url: ca.url, secret: ca.secret }, env) : null,
    lastTest: null,
    lastCall: null,
  });
  return {
    id: LEGACY_CONNECTOR_ID,
    name: "",
    numberE164: input.mainNumber?.phoneNumber ?? null,
    ...(input.mainNumber?.label ? { numberLabel: input.mainNumber.label } : {}),
    mode: ca.mode,
    enabled: ca.enabled,
    derived: true,
    ...st,
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: Boolean(ca.secret),
    // The derived card is never deleted: it never releases a number.
    deleteReleasesNumber: false,
  };
}

/**
 * A connector row as the read path hands it on: NEVER the secret itself (the
 * loader opens it for the setup check and drops it, lib/connectors/page.ts).
 */
export type ConnectorRowPick = {
  id: string;
  name: string;
  /** connectors.avatar as stored; absent (older fixtures) = none. */
  avatar?: string | null;
  mode: string;
  enabled: boolean;
  secretSet: boolean;
  lastTestAt: Date | null;
  lastTestOk: boolean | null;
  phoneNumber: string | null;
  phoneLabel: string | null;
  /** The static serving checks' first failure (clientAgentSetupIssue), or null. */
  setupIssue: ConnectorSetupIssue | null;
  /** B7: deleting it would release its number (the delete's own test, number-claims.ts). */
  deleteReleasesNumber: boolean;
  /** Its address is the demo agent's (the page's loader compares it, then drops the address). */
  demo?: true;
};

/** The connector's calls, as attributed to it (lib/connectors/page.ts loadConnectorCalls). */
export type ConnectorCallSummary = {
  /** The newest call on this connector. */
  lastCallAt: Date | null;
  /** The newest call with a recorded outcome (the "agent reached" column not null). */
  lastOutcome: ConnectorOutcome;
};

export function connectorRowView(row: ConnectorRowPick, calls: ConnectorCallSummary | null): ConnectorCard {
  const lastCallAt = calls?.lastCallAt ?? null;
  return {
    id: row.id,
    name: row.name,
    // Only a known one (absent otherwise: payloads without an avatar unchanged).
    ...(isConnectorAvatar(row.avatar) ? { avatar: row.avatar } : {}),
    numberE164: row.phoneNumber,
    ...(row.phoneLabel ? { numberLabel: row.phoneLabel } : {}),
    // The CHECK constraint holds mode to lead | voice.
    mode: row.mode as ConnectorMode,
    enabled: row.enabled,
    derived: false,
    ...connectorState({
      enabled: row.enabled,
      setupIssue: row.setupIssue,
      lastTest: lastTestOutcome(row.lastTestAt, row.lastTestOk),
      lastCall: calls?.lastOutcome ?? null,
    }),
    lastCallAt: lastCallAt ? lastCallAt.toISOString() : null,
    lastTestAt: row.lastTestAt ? row.lastTestAt.toISOString() : null,
    lastTestOk: row.lastTestOk,
    // Only when a call recorded the outcome (absent otherwise: older payloads unchanged).
    ...(calls?.lastOutcome ? { lastCallReached: calls.lastOutcome.ok } : {}),
    secretSet: row.secretSet,
    ...(row.demo ? { demo: row.demo } : {}),
    deleteReleasesNumber: row.deleteReleasesNumber,
  };
}
