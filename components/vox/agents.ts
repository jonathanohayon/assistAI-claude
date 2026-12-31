// V5: what the vox customer space shows of the account's agents, ONE pure
// decision from the page the server reads (ConnectorsPageView, the same
// reader as GET /api/dashboard/connectors) and two booleans the server
// decided (`write`). Pure and client-safe: type imports and the pure pill
// rule (lib/connectors/list-view.ts), no env var, no database, no amount of its own.
//
// The projection is EXPLICIT, field by field: the admin-written number label
// (ConnectorView.numberLabel) and anything else the card does not draw never
// reach the page's props, so they never reach the browser either.
import type { CallsPausedCause } from "@/lib/calls-paused-kind";
import { cardPillOf, type CardPill } from "@/lib/connectors/list-view";
import type { NumberGateRefusal } from "@/lib/connectors/number-cost-kind";
import type { CanAddConnectorReason, ConnectorMode, ConnectorPrice, ConnectorsPageView, ConnectorView } from "@/lib/connectors/types";

/**
 * The setup issues the vox copy names. "no_number" comes with B7 (not in
 * ConnectorView's type yet): an agent without a number is not online. Any
 * other or missing issue -> "generic" ("Configuration à terminer."), never
 * a blank line.
 */
export const VOX_SETUP_ISSUES = ["no_secret", "secret_unreadable", "unsafe_url", "no_number"] as const;
export type VoxSetupLine = (typeof VOX_SETUP_ISSUES)[number] | "generic";

export function voxSetupLineOf(issue: unknown): VoxSetupLine {
  return typeof issue === "string" && (VOX_SETUP_ISSUES as readonly string[]).includes(issue) ? (issue as VoxSetupLine) : "generic";
}

/** One agent as the vox pages draw it. No secret, no admin label. */
export type VoxAgent = {
  id: string;
  /** "" = the localized default name (the derived legacy card). */
  name: string;
  /** The picture its owner chose (lib/connectors/avatars.ts); absent = the initial. */
  avatar?: string;
  derived: boolean;
  /** Still the demo agent (its address is the demo's). */
  demo?: true;
  /** E.164 of the agent's own number; null for the derived card (main number) or no number yet. */
  number: string | null;
  numberLine: "own" | "main" | "none";
  /** The derived card rides on the main number: shown in its own words, never as a label. */
  mainNumber: string | null;
  /** The server's state as it was sent: a newer server may send a value this build does not know (the Pill shows "À vérifier"). */
  state: ConnectorView["state"];
  pill: CardPill;
  /** The one line under the pill (setup_incomplete / unknown), else null. */
  setupLine: VoxSetupLine | null;
  /** V6: a real agent with no number yet: "Reprendre" resumes the wizard at its number step. */
  resume: boolean;
  unreachable: boolean;
  mode: ConnectorMode;
  enabled: boolean;
  secretSet: boolean;
  deletable: boolean;
  /** B7: deleting this agent releases its number (bought through a claim). Absent = false. */
  deleteReleasesNumber: boolean;
  lastCallAt: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  /** The newest call that recorded it reached the client agent (absent = no such call). */
  lastCallReached?: boolean;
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
    ...(c.avatar ? { avatar: c.avatar } : {}),
    derived: c.derived,
    ...(c.demo ? { demo: c.demo } : {}),
    number: numberLine === "own" ? c.numberE164 : null,
    numberLine,
    mainNumber: c.derived ? c.numberE164 : null,
    state: numberless ? "setup_incomplete" : c.state,
    pill,
    setupLine: numberless ? "no_number" : pill === "setup_incomplete" ? voxSetupLineOf(c.setupIssue) : pill === "unknown" ? "generic" : null,
    resume: numberless,
    unreachable: pill === "unreachable",
    mode: c.mode,
    enabled: c.enabled,
    secretSet: c.secretSet,
    // The server's one rule (#444); the derived card never.
    deletable: !c.derived && c.deletable === true,
    deleteReleasesNumber: c.deleteReleasesNumber === true,
    lastCallAt: c.lastCallAt,
    lastTestAt: c.lastTestAt,
    lastTestOk: c.lastTestOk,
    ...(c.lastCallReached !== undefined ? { lastCallReached: c.lastCallReached } : {}),
  };
}

/** The account facts the server decided. Booleans only: no env name reaches the client. */
export type VoxAccess = {
  /** CONNECTORS_WRITE lets this session write (and CLIENT_AGENT lets this account use its agent). */
  write: boolean;
};

/**
 * Whether the add flow exists (the V6 wizard). Without it, the line under
 * the list says "L'ajout d'agents ouvre bientôt." in BOTH write states, and
 * no price line shows: the extra-agent price only ever appears together with
 * a working add control (VP, V5 review). V6 ships the wizard
 * (/compte/agents/nouveau): true. It still only opens with writes open
 * (CONNECTORS_WRITE) and the server's canAdd.
 */
export const VOX_ADD_FLOW_READY = true;

/**
 * The add line under the list:
 *   add   = the add flow exists AND write open AND canAdd.ok: the
 *           "Connecter un agent" button + the next agent's price from the
 *           server's catalogue read (canAdd.price; null = included);
 *   trial / max = canAdd refused: one plain line, no button;
 *   soon  = anything else (no add flow yet, write closed, orders closed):
 *           one plain line, no button, no price.
 */
export type VoxAddView = { kind: "add"; price: ConnectorPrice | null } | { kind: "trial"; max: number } | { kind: "max"; max: number } | { kind: "soon" };

function addOf(page: ConnectorsPageView, access: VoxAccess, ready: boolean): VoxAddView {
  if (!ready || !access.write) return { kind: "soon" };
  if (page.canAdd.ok) return { kind: "add", price: page.canAdd.price ?? null };
  const reason: CanAddConnectorReason | undefined = page.canAdd.reason;
  if (reason === "trial_limit") return { kind: "trial", max: page.limits.max };
  if (reason === "orders_closed" || reason === "wrong_site") return { kind: "soon" };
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

/** `ready`: whether the add flow exists (tests pass false to check the state before V6). */
export function voxAgentsView(page: ConnectorsPageView, access: VoxAccess, ready: boolean = VOX_ADD_FLOW_READY): VoxAgentsView {
  // Resuming the wizard writes: no "Reprendre" when writes are closed.
  const agents = page.connectors.map(voxAgentOf).map((a) => (a.resume && !access.write ? { ...a, resume: false } : a));
  return {
    kind: agents.length ? "list" : "empty",
    agents,
    used: page.limits.used,
    max: page.limits.max,
    add: addOf(page, access, ready),
    readOnly: !access.write,
  };
}

/**
 * What the add line says of the next agent's number (walk-through 25/12, « Numéro inclus » was false):
 *   over     = the trial is over: it no longer includes a number;
 *   used     = the trial's one number is already used (the claim gate's word);
 *   none     = nothing: a subscription past its grace, a returning / deferred account (its own line speaks), or a
 *              trial whose minutes are used up (the claim gate does not look at them; no call would be taken);
 *   trial    = a running trial whose number is free, or not known: « inclus dans l'essai »;
 *   included = a paid account, as before.
 */
export type NumberPromise = "included" | "trial" | "used" | "over" | "none";
export function numberPromise(a: { inTrial: boolean; callsPaused: CallsPausedCause | null; refusal: NumberGateRefusal | null; ownLine: boolean }): NumberPromise {
  if (a.callsPaused === "expired") return "none";
  if (!a.inTrial) return "included";
  if (a.ownLine) return "none";
  if (a.callsPaused === "trial") return "over";
  if (a.refusal === "number_entitlement_trial_used") return "used";
  return a.callsPaused === "minutes" ? "none" : "trial";
}

/**
 * The delete dialog's number line, from the server's flag ONLY (B7
 * deleteReleasesNumber; the DELETE's numberKept = !deleteReleasesNumber):
 * released → "sera libéré", else "reste sur votre compte". Never guessed.
 */
export function voxDeleteNumberKept(a: Pick<VoxAgent, "deleteReleasesNumber">): boolean {
  return !a.deleteReleasesNumber;
}
