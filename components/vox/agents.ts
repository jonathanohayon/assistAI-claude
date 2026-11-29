// V5: what the vox customer space shows of the account's agents, ONE pure
// decision from the page the server reads (ConnectorsPageView, the same
// reader as GET /api/dashboard/connectors) and two booleans the server
// decided (`write`, `clientAgent`). Pure and client-safe: type imports and
// the pure list rules only (lib/connectors/list-view.ts: the pill and the
// setup line), no env var, no database, no amount of its own.
//
// The projection is EXPLICIT, field by field: the admin-written number label
// (ConnectorView.numberLabel) and anything else the card does not draw never
// reach the page's props, so they never reach the browser either.
import { cardPillOf, setupLineOf, type CardPill, type SetupLine } from "@/lib/connectors/list-view";
import type { CanAddConnectorReason, ConnectorMode, ConnectorPrice, ConnectorsPageView, ConnectorView } from "@/lib/connectors/types";

/** One agent as the vox pages draw it. No secret, no admin label. */
export type VoxAgent = {
  id: string;
  /** "" = the localized default name (the derived legacy card). */
  name: string;
  derived: boolean;
  /** E.164 of the agent's own number; null for the derived card (main number) or no number yet. */
  number: string | null;
  numberLine: "own" | "main" | "none";
  /** The derived card rides on the main number: shown in its own words, never as a label. */
  mainNumber: string | null;
  /** The server's state as it was sent: a newer server may send a value this build does not know (the Pill shows "À vérifier"). */
  state: ConnectorView["state"];
  pill: CardPill;
  setupIssue?: ConnectorView["setupIssue"];
  /** The one line under the pill (setup_incomplete / unknown), else null. "no_number": V6, an agent left before its number. */
  setupLine: SetupLine | "no_number" | null;
  /** V6: a real agent with no number yet: "Reprendre" resumes the wizard at its number step. */
  resume: boolean;
  unreachable: boolean;
  mode: ConnectorMode;
  enabled: boolean;
  secretSet: boolean;
  deletable: boolean;
  lastCallAt: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
};

export function voxAgentOf(c: ConnectorView): VoxAgent {
  const numberLine = c.derived ? "main" : c.numberE164 ? "own" : "none";
  // V6 (VP): a real agent without a number is NEVER "En ligne": it is "À
  // terminer" with its own line, whatever state the server sent, and the
  // wizard resumes at its number step. The number's attach is what lets it
  // go online.
  const numberless = numberLine === "none";
  const pill = numberless ? "setup_incomplete" : cardPillOf(c.state);
  return {
    id: c.id,
    name: c.name,
    derived: c.derived,
    number: numberLine === "own" ? c.numberE164 : null,
    numberLine,
    mainNumber: c.derived ? c.numberE164 : null,
    state: numberless ? "setup_incomplete" : c.state,
    pill,
    ...(c.setupIssue ? { setupIssue: c.setupIssue } : {}),
    setupLine: numberless ? "no_number" : pill === "setup_incomplete" ? setupLineOf(c.setupIssue) : pill === "unknown" ? "generic" : null,
    resume: numberless,
    unreachable: pill === "unreachable",
    mode: c.mode,
    enabled: c.enabled,
    secretSet: c.secretSet,
    // The server's one rule (#444); the derived card never.
    deletable: !c.derived && c.deletable === true,
    lastCallAt: c.lastCallAt,
    lastTestAt: c.lastTestAt,
    lastTestOk: c.lastTestOk,
  };
}

/** The account facts the server decided. Booleans only: no env name reaches the client. */
export type VoxAccess = {
  /** CONNECTORS_WRITE lets this session write (and CLIENT_AGENT lets this account use its agent). */
  write: boolean;
};

/**
 * The add line under the list:
 *   add   = write open AND canAdd.ok: the "Connecter un agent" button (to the
 *           V6 wizard's path) + the price of the next agent from the server's
 *           catalogue read (canAdd.price; null = included, no amount);
 *   trial / max / soon = canAdd refused: one plain line, no button;
 *   info  = write closed: no button at all, only the price line when the
 *           server has one (read-only state).
 */
export type VoxAddView =
  | { kind: "add"; price: ConnectorPrice | null }
  | { kind: "info"; price: ConnectorPrice | null }
  | { kind: "trial"; max: number }
  | { kind: "max"; max: number }
  | { kind: "soon" };

function addOf(page: ConnectorsPageView, access: VoxAccess): VoxAddView {
  const price = page.canAdd.price ?? null;
  if (!access.write) return { kind: "info", price };
  if (page.canAdd.ok) return { kind: "add", price };
  const reason: CanAddConnectorReason | undefined = page.canAdd.reason;
  if (reason === "trial_limit") return { kind: "trial", max: page.limits.max };
  if (reason === "orders_closed") return { kind: "soon" };
  return { kind: "max", max: page.limits.max };
}

export type VoxAgentsView = {
  kind: "empty" | "list";
  agents: VoxAgent[];
  used: number;
  max: number;
  add: VoxAddView;
  /** The neutral line of the read-only state (write closed). */
  readOnly: boolean;
};

export function voxAgentsView(page: ConnectorsPageView, access: VoxAccess): VoxAgentsView {
  // Resuming the wizard writes: no "Reprendre" when writes are closed.
  const agents = page.connectors.map(voxAgentOf).map((a) => (a.resume && !access.write ? { ...a, resume: false } : a));
  return {
    kind: agents.length ? "list" : "empty",
    agents,
    used: page.limits.used,
    max: page.limits.max,
    add: addOf(page, access),
    readOnly: !access.write,
  };
}
