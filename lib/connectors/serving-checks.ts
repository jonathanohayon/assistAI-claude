// The checks that decide whether a client agent is SERVED on a call, shared by
// the call path (lib/agent/session-config/inbound.ts, lib/connectors/route.ts)
// and the connector card's state (B7, lib/connectors/state.ts). SERVER-ONLY
// (opens sealed secrets). Never a copy: scripts/tests/connectors-state-b7-be.test.ts
// guards that both sides use these exact functions.
//
// What the call path requires of an ENABLED connector's agent:
//   - a number: routing is ONLY by number (route.ts connectorOwnsNumber); a
//     connector whose number is none of the account's rows never takes a call;
//   - a secret present (clientAgentSecretMissing): none = NOT served;
//   - the stored secret opened (openClientAgentTools → openClientAgentSecret,
//     E1): a sealed secret that can't be opened = NOT served;
//   - the url's static shape (clientAgentUrlOk → clientAgentUrlShapeOk, the
//     capability's prerequisite, lib/tools/store.ts), then the full
//     checkAgentUrl (with DNS) at call time.
// The card runs every check but the DNS one: NO DNS on a page load. A name
// that stops resolving shows as "unreachable" through the next test or call.
// The issue named is the first failing one in the VP's precedence:
//   no_number > no_secret > secret_unreadable > unsafe_url
// (and above all of them "off"; below them "unreachable" > "online": state.ts).

import { openClientAgentSecret } from "@/lib/tools/client-agent-secret";
import { clientAgentUrlShapeOk } from "@/lib/tools/store";

import { connectorOwnsNumber } from "./route";
import type { ConnectorView } from "./types";

export type ConnectorSetupIssue = NonNullable<ConnectorView["setupIssue"]>;

type Env = Record<string, string | undefined>;

/** Switched on with no usable secret = never an unsigned call (not served). */
export function clientAgentSecretMissing(secret: string | null | undefined): boolean {
  return !secret;
}

/**
 * The static checks (no DNS) on a client agent as STORED (secret sealed or
 * plain): the first failing one (no_secret > secret_unreadable > unsafe_url),
 * or null when it would be served (subject to the call-time DNS check).
 * Nothing is reported (a page load never alerts); the opened secret never
 * leaves this function.
 */
export function clientAgentSetupIssue(agent: { url: string; secret: string | null }, env: Env = process.env): ConnectorSetupIssue | null {
  const opened = openClientAgentSecret(agent.secret, () => {}, env);
  if (!opened.unreadable && clientAgentSecretMissing(opened.secret)) return "no_secret";
  if (opened.unreadable) return "secret_unreadable";
  if (!clientAgentUrlShapeOk(agent.url)) return "unsafe_url";
  return null;
}

/**
 * A connector row's static issue: no_number first (its number must be one of
 * the account's phone_numbers rows: `accountPhoneRowId` is the joined row's
 * id, null when none), then the client agent's checks.
 */
export function connectorSetupIssue(
  row: { phoneNumberId: string | null; accountPhoneRowId: string | null; url: string; secret: string | null },
  env: Env = process.env,
): ConnectorSetupIssue | null {
  if (!connectorOwnsNumber(row, row.accountPhoneRowId)) return "no_number";
  return clientAgentSetupIssue(row, env);
}
