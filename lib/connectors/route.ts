// Number → connector routing on the inbound call path (B2). PURE.
//
// The rule (VP, binding):
//   - the account has NEVER had a connector row (none at all, soft-deleted
//     included) → "legacy": today's behaviour exactly (the account-level
//     tools_config.clientAgent, as served today).
//   - it has EVER had one (live or soft-deleted): the legacy account-level
//     agent never answers again; over its LIVE rows (deleted ones never serve):
//       the dialed number BELONGS to an ENABLED connector → "connector": that
//         connector's agent (url / mode / secret) and its voice if set;
//       the connector on that number is OFF, or the dialed number is not a
//         connector's (another number of the account, or no number at all:
//         the web LiveTest / call_me) → "reception": Tamara alone, NO
//         clientAgent, EVEN IF the account-level setting is enabled (once the
//         account has rows, the account-level setting no longer applies).
// The caller (lib/connectors/route-load.ts) also gates everything on the
// CLIENT_AGENT site switch: switch off for the account = "legacy", no lookup.
//
// A tamaravox config (voxAgentId) on the same number: the worker gives it
// precedence over the served clientAgent (worker src/brain-mode.ts), so
// nothing here has to arbitrate it.

import { CLIENT_AGENT_MODES, type ClientAgentMode, type ClientAgentStored } from "../tools/contract";
import type { Voice } from "../voice/contract";
import { readStoredVoice, storedVoiceRow, type VoiceV2 } from "../voice/read";
import { followsLatestOpenaiModel } from "../openai-default-model";
import type { RealtimeProvider } from "../realtime-provider";
import { connectorVoiceForCall } from "./voice-engine";

/** The connector columns the call path READS. Every other column is never read nor served. */
export const CONNECTOR_ROUTE_COLUMNS = ["id", "url", "mode", "secret", "voiceConfig", "enabled", "phoneNumberId"] as const;

export type ConnectorRouteRow = {
  id: string;
  url: string;
  mode: string;
  /** As stored: sealed (E1) or plain; opened only to serve. */
  secret: string | null;
  voiceConfig: unknown;
  enabled: boolean;
  phoneNumberId: string | null;
};

export type CallRouteKind = "legacy" | "connector" | "reception";

export type CallRoute = {
  kind: CallRouteKind;
  /** Only for kind "connector". */
  connectorId?: string;
  /** "reception" while the account-level client agent is switched on (it no longer applies). */
  accountAgentIgnored?: true;
};

/**
 * Whether a call on the account's phone_numbers row `phoneRowId` reaches this
 * connector: routing is ONLY by number, so a connector whose number is not one
 * of the account's rows (none, or cleared) can never take a call. Shared with
 * the card's "no_number" state (lib/connectors/serving-checks.ts).
 */
export function connectorOwnsNumber(row: Pick<ConnectorRouteRow, "phoneNumberId">, phoneRowId: string | null): boolean {
  return phoneRowId !== null && row.phoneNumberId === phoneRowId;
}

/** Which route a call takes. Pure; see the rule at the top of this file. */
export function routeForCall(args: {
  connectorRows: ReadonlyArray<Pick<ConnectorRouteRow, "id" | "enabled" | "phoneNumberId">>;
  /** The phone_numbers row of the dialed number (null: no number, e.g. web). */
  dialedPhoneRowId: string | null;
  /** The account-level tools_config.clientAgent (only its switch matters here). */
  accountClientAgent: Pick<ClientAgentStored, "enabled"> | null;
  /**
   * Whether the account has EVER had a connector row (soft-deleted included).
   * `connectorRows` are the LIVE rows only. Omitted = "live rows exist".
   */
  hadAnyRow?: boolean;
}): CallRoute {
  const { connectorRows, dialedPhoneRowId, accountClientAgent } = args;
  const hadAnyRow = args.hadAnyRow ?? connectorRows.length > 0;
  if (connectorRows.length === 0 && !hadAnyRow) return { kind: "legacy" };
  const own = connectorRows.find((r) => connectorOwnsNumber(r, dialedPhoneRowId));
  if (own && own.enabled) return { kind: "connector", connectorId: own.id };
  return accountClientAgent?.enabled === true ? { kind: "reception", accountAgentIgnored: true } : { kind: "reception" };
}

/** What a connector row serves: its agent (as the Tools contract stores it) and its voice. */
/**
 * `voice` is the v1 view every step of the call path uses; `voiceV2` the same
 * stored voice read as v2 (its style and language, applied by
 * lib/voice/engine.ts toEngineSettings). Absent / null = no stored voice.
 */
export type ConnectorServing = { clientAgent: ClientAgentStored; voice: Voice | null; voiceV2?: VoiceV2 | null };

/**
 * The matched row → what it serves. THROWS on a row it can't trust (bad mode,
 * url or secret type, an unparseable voice_config): the caller then fails
 * open (no clientAgent, one admin alert). The error never carries a value.
 */
export function connectorServing(row: ConnectorRouteRow): ConnectorServing {
  if (!(CLIENT_AGENT_MODES as readonly string[]).includes(row.mode)) throw new Error("connector row: bad mode");
  if (typeof row.url !== "string") throw new Error("connector row: bad url");
  if (row.secret !== null && typeof row.secret !== "string") throw new Error("connector row: bad secret");
  let voice: Voice | null = null;
  let voiceV2: VoiceV2 | null = null;
  if (row.voiceConfig !== null && row.voiceConfig !== undefined) {
    const v = readStoredVoice(row.voiceConfig, "connector_route", storedVoiceRow("connector", row));
    if (!v.v1) throw new Error("connector row: bad voice_config");
    voice = v.v1;
    voiceV2 = v.v2;
  }
  return {
    clientAgent: { enabled: true, url: row.url, mode: row.mode as ClientAgentMode, secret: row.secret },
    voice,
    ...(voiceV2 ? { voiceV2 } : {}),
  };
}

/**
 * The voice as served for a connector: the model filled like
 * servedInboundVoice, on the ACCOUNT's engine when the connector has none of
 * its own, the engine's override filled at read time when the stored voice
 * has none (lib/connectors/voice-engine.ts connectorVoiceForCall; an OpenAI
 * call = unchanged).
 * Its advanced.voiceOverrides are served as they are stored
 * (voiceProfile.voiceOverrides, lib/voice/engine.ts toEngineSettings).
 */
export function servedConnectorVoice(v: Voice, defaultModel: string, accountEngine: RealtimeProvider = "openai"): Voice {
  const onEngine = connectorVoiceForCall(v, accountEngine);
  // A stored null / the column default ('gpt-realtime-2') = OpenAI's default: the account's served model.
  return { ...onEngine, advanced: { ...onEngine.advanced, model: followsLatestOpenaiModel(onEngine.advanced.model) ? defaultModel : onEngine.advanced.model } };
}
