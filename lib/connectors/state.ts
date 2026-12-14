// A connector card's state pill (B7). PURE. The inputs come from the loader
// (lib/connectors/page.ts): the static serving checks the call path applies
// (lib/connectors/serving-checks.ts connectorSetupIssue, no DNS), the last
// "Test" and the last call that recorded whether the client agent answered.
//
// Precedence (VP), the first that applies:
//   off > no_number > no_secret > secret_unreadable > unsafe_url > unreachable > online
//   off              enabled false (whatever else);
//   setup_incomplete enabled, but the call path would NOT serve it; setupIssue
//                    = the first failing check: no_number (its number is none
//                    of the account's rows: never routed), no_secret (none
//                    stored), secret_unreadable (a sealed secret that can't
//                    be opened), unsafe_url (the url fails the STATIC
//                    checkAgentUrl shape: no DNS on a page load);
//   unreachable      enabled + servable, and the MORE RECENT of { the last
//                    test, the last call with a recorded outcome
//                    (the calls column "agent reached" not null, read by page.ts) } failed
//                    (last_test_ok false / agent not reached). A tie
//                    on the instant: the test wins (it is explicit);
//   online           otherwise (no signal yet, or the most recent succeeded).
// The card says "Tamara répond seule en attendant." under unreachable (FE).

import type { ConnectorSetupIssue } from "./serving-checks";
import type { ConnectorState } from "./types";

/** One outcome: when it happened and whether the client agent answered. */
export type ConnectorOutcome = { at: Date; ok: boolean } | null;

export type ConnectorStateInput = {
  enabled: boolean;
  setupIssue: ConnectorSetupIssue | null;
  lastTest: ConnectorOutcome;
  lastCall: ConnectorOutcome;
};

export function connectorState(input: ConnectorStateInput): { state: ConnectorState; setupIssue?: ConnectorSetupIssue } {
  if (!input.enabled) return { state: "off" };
  if (input.setupIssue) return { state: "setup_incomplete", setupIssue: input.setupIssue };
  const { lastTest, lastCall } = input;
  const latest = !lastTest ? lastCall : !lastCall ? lastTest : lastCall.at.getTime() > lastTest.at.getTime() ? lastCall : lastTest;
  return latest && !latest.ok ? { state: "unreachable" } : { state: "online" };
}

/** The last test as stored on the row (both columns, or no test). */
export function lastTestOutcome(at: Date | null, ok: boolean | null): ConnectorOutcome {
  return at && ok !== null ? { at, ok } : null;
}

/**
 * A success exists: a passed test, or a call on which the client agent
 * answered. The vox agent page pulses its status dot only for an "online"
 * agent with one (an online agent with no signal yet stays still).
 */
export function connectorSuccessSeen(c: { lastTestOk: boolean | null; lastCallReached?: boolean }): boolean {
  return c.lastTestOk === true || c.lastCallReached === true;
}
