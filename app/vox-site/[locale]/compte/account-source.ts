// V5: the server side of the vox customer space. SERVER ONLY.
//
// Auth: the vox tree is only reached on the vox site (requireVox, ../guard),
// and a session there is a VOX session: Auth.js reads it within
// currentSite() (lib/auth/session-jwt.ts, SITE2), so an account of another
// site reads as no session. No session → /{locale}/connexion (the vox
// sign-in path; V4 builds the page itself).
//
// Switches (read HERE, never in the browser; the pages get booleans):
//   write = CONNECTORS_WRITE allows this session (lib/connectors/write-switch.ts:
//           unset/off → nobody, "admin" → an admin session, "on" → everyone)
//           AND CLIENT_AGENT lets this account use its agent
//           (lib/tools/client-agent-switch.ts). Closed → the read-only state.
//   PRODUCT_ORDERS is the server's own business: it reaches the page only as
//           canAdd (loadConnectorsPage → canAddConnector).
import { expiredGraceState, expiredGraceView, type ExpiredGraceView } from "@/lib/expired-grace";
import { redirect } from "next/navigation";

import { VOX_APP_SHELL_SERVED } from "@/lib/vox-app-shell-switch";
import { voxAgentsView, type VoxAccess, type VoxAgentsView } from "@/components/vox/agents";
import type { VoxLocale } from "@/components/vox/locales";
import { SIGN_IN_PATH } from "@/lib/auth/sign-in-path";
import { connectorsWriteAllowed, connectorsWriteMode } from "@/lib/connectors/write-switch";
import { CALLS_PAUSED_CAUSES, type CallsPausedCause } from "@/lib/calls-paused-kind";
import type { NumberAvailability } from "@/lib/connectors/number-availability-kind";
import type { NumberCountries } from "@/lib/connectors/number-country-kind";
import type { NumberStanding } from "@/lib/connectors/number-cost-kind";
import type { ConnectorDetail, ConnectorsPageView } from "@/lib/connectors/types";
import type { TrialDeferred, TrialState } from "@/lib/trial-history";
import type { TenantVoiceChoice } from "@/lib/voice/choice";
import type { VoiceSampleUrls } from "@/lib/voice/connector-voice-samples";
import type { ConnectorVoiceView } from "@/lib/voice/connector-voice-view";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";

import { loadVoxDisplayZone, VOX_DEFAULT_TIME_ZONE } from "../display-zone";
import { loadCallsPausedOnce, loadConnectorsPageOnce } from "./page-once";

type Env = Record<string, string | undefined>;

export type VoxAccountDeps = {
  /** The signed-in user's id on THIS site, or null. */
  userId: () => Promise<string | null>;
  /** Whether the signed-in user is an admin (CONNECTORS_WRITE=admin, CLIENT_AGENT=admin). */
  isAdmin: () => Promise<boolean>;
  /** The account's connectors page (GET /api/dashboard/connectors's reader). */
  loadPage: (userId: string) => Promise<ConnectorsPageView | null>;
  /** V6: one connector with its saved address (GET …/connectors/[id]'s reader, B7). Absent → null. */
  loadDetail?: (userId: string, id: string) => Promise<ConnectorDetail | null>;
  /** V6: the voice choice (#483): a connector's own (id), or the account's (null, the wizard). Absent → null. */
  loadVoiceChoice?: (userId: string, connectorId: string | null) => Promise<TenantVoiceChoice | null>;
  /**
   * « Voix et style »: one connector's voice view (lib/voice/connector-voice-view.ts
   * loadConnectorVoiceView; viewer "admin" for an admin session, else "tenant").
   * Absent, null or a read error → no block (the editor keeps its voice row).
   */
  loadVoiceView?: (userId: string, connectorId: string, viewer: "tenant" | "admin") => Promise<ConnectorVoiceView | null>;
  /** « Écouter »: the listed voices' sample URLs on `engine`, per call language (lib/voice/connector-voice-samples.ts). Absent / error → none. */
  loadVoiceSamples?: (engine: ConnectorVoiceView["engine"], optionIds: string[], languages: string[], isAdmin: boolean) => Promise<VoiceSampleUrls>;
  /**
   * The account's trial state, ONE primary-key read of the users row
   * (lib/trial-history.ts trialStateFor):
   *   reused = ONE TRIAL PER VERIFIED E-MAIL (VP 05/12): created with its
   *            trial ALREADY ENDED (a returning e-mail): the pages say
   *            « Votre essai a déjà été utilisé. »;
   *   paused = the trial is over (trial_paused): the add line says adding
   *            is part of the plan, not « pendant l'essai »;
   *   deferred = VP 17/12: the history could not be asked at verification:
   *            the trial is DEFERRED (paused, not started) until an admin
   *            starts it; { cause } | null. Never « reused ».
   * Omitted, or a read error = false / null.
   */
  loadTrialState?: (userId: string) => Promise<Omit<TrialState, "deferred"> & { deferred?: TrialDeferred }>;
  /** Why this account's incoming calls are refused now (lib/calls-paused.ts: the calls' own gate); null = taken. Absent or an error → null: nothing changes. */
  loadCallsPaused?: (userId: string) => Promise<CallsPausedCause | null>;
  /** VP 18/12: an expired PAID subscription's grace (lib/expired-grace.ts), for the landing page's banner. Absent / error → not expired. */
  loadExpiredGrace?: (userId: string) => Promise<ExpiredGraceView>;
  /**
   * VP 04/12: paused (trial_paused) AND its agent number released at the pause
   * (lib/connectors/trial-end-number.ts numberReleasedAtPause, the paused
   * e-mail's and the billing page's own predicate). Absent → false.
   */
  loadNumberReleasedAtPause?: (userId: string) => Promise<boolean>;
  /** F4: the account's display zone (lib/display-timezone-load.ts loadDisplayTimeZone, "vox"). Absent → the vox site default. */
  loadTimeZone?: (userId: string) => Promise<string>;
  /**
   * VP 14/12: the wizard's cost line under « Prendre ce numéro » and the
   * claim gate's refusal at page load (lib/connectors/number-cost.ts
   * loadNumberStanding: the claim's own facts). Absent or a read error →
   * neither (no line; the claim's 409 still refuses).
   */
  loadNumberStanding?: (userId: string) => Promise<NumberStanding>;
  /** The countries of the number step for this account. Absent, a read error or none to choose → the launch country alone. */
  loadNumberCountries?: (userId: string) => Promise<NumberCountries>;
  /** Can this agent without a number take one now, or why not (lib/connectors/number-availability.ts). Absent or an error → neither button nor reason. */
  loadNumberAvailability?: (viewer: { userId: string; sessionIsAdmin: boolean }, connectorId: string) => Promise<NumberAvailability>;
  /** The same answer for every agent of the account, in ONE read (the list). Absent or an error → « Reprendre » as before. */
  loadNumberAvailabilities?: (viewer: { userId: string; sessionIsAdmin: boolean }) => Promise<Record<string, NumberAvailability>>;
  env: Env;
};

/** The real dependencies, loaded on first use (tests inject their own). */
export async function defaultVoxAccountDeps(): Promise<VoxAccountDeps> {
  const [{ auth }, { sessionIsAdmin }, { loadConnectorsPage }, { loadConnectorDetail }, { accountVoiceChoice, connectorVoiceChoice }, { trialStateFor }, { numberReleasedAtPause }, { connectorVoiceViewDeps, loadConnectorVoiceView }, { connectorVoiceSamples }, { getStyleOpened }] =
    await Promise.all([
      import("@/auth"),
      import("@/lib/api/auth-guards"),
      import("@/lib/connectors/page"),
      import("@/lib/connectors/detail"),
      import("@/lib/connectors/voice-choice"),
      import("@/lib/trial-history"),
      import("@/lib/connectors/trial-end-number"),
      import("@/lib/voice/connector-voice-view"),
      import("@/lib/voice/connector-voice-samples"),
      import("@/lib/voice/style-opened"),
    ]);
  return {
    userId: async () => (await auth())?.user?.id ?? null,
    isAdmin: sessionIsAdmin,
    // #725 (4): with the app shell on, ONE read per request for the layout's rail and the page.
    loadPage: voxLoadPage(VOX_APP_SHELL_SERVED, (id) => loadConnectorsPage(id)),
    loadDetail: (userId, id) => loadConnectorDetail(userId, id),
    loadVoiceChoice: async (userId, connectorId) => {
      const admin = await sessionIsAdmin();
      return connectorId ? connectorVoiceChoice(userId, connectorId, admin) : accountVoiceChoice(userId, admin);
    },
    // The rollout gate (`opened`): getStyleOpened(), per request — the same read the save passes
    // (lib/voice/connector-voice-deps.ts), so the first render and the save agree.
    loadVoiceView: (userId, connectorId, viewer) =>
      loadConnectorVoiceView(userId, connectorId, viewer, { ...connectorVoiceViewDeps, opened: () => getStyleOpened() }),
    loadVoiceSamples: (engine, optionIds, languages, isAdmin) => connectorVoiceSamples(engine, optionIds, languages, isAdmin),
    loadTrialState: trialStateFor,
    loadCallsPaused: loadCallsPausedOnce,
    loadExpiredGrace: async (userId) => {
      // ONE primary-key read of the row expiredGraceState needs (the call gate's own rule).
      const [{ db }, { users }, { eq }] = await Promise.all([import("@/lib/db"), import("@/lib/db/schema"), import("drizzle-orm")]);
      const [row] = await db.select({ subscriptionStatus: users.subscriptionStatus, paidUntil: users.paidUntil, role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
      return expiredGraceView(expiredGraceState(row ?? null, new Date()));
    },
    loadNumberReleasedAtPause: numberReleasedAtPause,
    loadTimeZone: (userId) => loadVoxDisplayZone(userId),
    loadNumberStanding: async (userId) => (await import("@/lib/connectors/number-cost")).loadNumberStanding(userId),
    loadNumberCountries: async (userId) => (await import("@/lib/connectors/number-countries")).loadNumberCountries(userId),
    loadNumberAvailability: async (viewer, connectorId) => (await import("@/lib/connectors/number-availability")).numberAvailability(viewer, connectorId),
    loadNumberAvailabilities: async (viewer) => (await import("@/lib/connectors/number-availability")).numberAvailabilities(viewer),
    env: process.env,
  };
}

/** #725 (4): the page reader: off → the plain one (exactly as before); on → memoized per request (page-once.ts). */
export function voxLoadPage(shell: boolean, plain: VoxAccountDeps["loadPage"]): VoxAccountDeps["loadPage"] {
  return shell ? loadConnectorsPageOnce : plain;
}

/** Pure: the account facts from the two switches and the session's role. */
export function voxAccess(env: Env, isAdmin: boolean): VoxAccess {
  return {
    write: connectorsWriteAllowed(connectorsWriteMode(env), isAdmin) && clientAgentEnabled(clientAgentMode(env), isAdmin),
  };
}

/** The signed-in vox user's id, or a redirect to the vox sign-in page. */
export async function requireVoxAccount(locale: VoxLocale, deps: Pick<VoxAccountDeps, "userId">): Promise<string> {
  const id = await deps.userId();
  if (!id) redirect(SIGN_IN_PATH.vox(locale));
  return id;
}

export type VoxAccountData = {
  userId: string;
  isAdmin: boolean;
  access: VoxAccess;
  page: ConnectorsPageView;
  view: VoxAgentsView;
  /** A returning e-mail's account (its trial was already used). false otherwise, and on a read error. */
  trialReused: boolean;
  /**
   * VP 17/12: the account's trial is DEFERRED (users.trial_deferred_at: the
   * trial history could not be asked at verification); an admin starts it
   * with the fresh trial. { cause } | null; null on a read error. A deferred
   * account is NEVER trialReused (it never had a trial). Data only: the
   * owner's line is the FE's (no e-mail is promised: the admin action sends
   * none).
   */
  trialDeferred: TrialDeferred;
  /**
   * VP 04/12: the account is paused (trial_paused) AND its agent number was
   * released at the pause (a paused vox account lands on /compte/agents).
   * false otherwise, and on a read error (the page never breaks). The card
   * itself already shows no number: the release detaches it
   * (connectors.phone_number_id NULL) at its start, under the account lock.
   */
  numberReleasedAtPause: boolean;
  /** F4: the zone every date and time of the page is shown in. */
  timeZone: string;
  /**
   * VP 05/12: in the trial gate (page.limits.inTrial) AND trial_paused (a
   * reused account is paused too). false otherwise and on a read error.
   */
  trialPaused: boolean;
  /** Why this account's incoming calls are refused now; null = taken, or not known. */
  callsPaused: CallsPausedCause | null;
  /** VP 18/12: an expired PAID subscription's grace (the landing page's banner). Not expired → inGrace false. */
  expiredGrace: ExpiredGraceView;
};

const NO_TRIAL_STATE: TrialState = { paused: false, reused: false, deferred: null };

const NOT_IN_GRACE: ExpiredGraceView = { inGrace: false, graceEndsAt: null, refused: false };
/** Fail-open: no dep or a read error → not expired (no banner; the call gate decides on its own). */
async function expiredGraceOf(userId: string, deps: Pick<VoxAccountDeps, "loadExpiredGrace">): Promise<ExpiredGraceView> {
  if (!deps.loadExpiredGrace) return NOT_IN_GRACE;
  try {
    return await deps.loadExpiredGrace(userId);
  } catch {
    return NOT_IN_GRACE;
  }
}

/** Fail-open: no dep, a read error or an unknown word → null (the pages change nothing; the calls' gate decides on its own). */
export async function callsPausedOf(userId: string, deps: Pick<VoxAccountDeps, "loadCallsPaused">): Promise<CallsPausedCause | null> {
  if (!deps.loadCallsPaused) return null;
  try {
    const cause = await deps.loadCallsPaused(userId);
    return CALLS_PAUSED_CAUSES.find((c) => c === cause) ?? null;
  } catch {
    return null;
  }
}

/** A loader's `deferred`, kept only when well-formed (a known cause). */
function deferredOf(v: unknown): TrialDeferred {
  const cause = v && typeof v === "object" ? (v as { cause?: unknown }).cause : undefined;
  return cause === "key_missing" || cause === "lookup_failed" ? { cause } : null;
}

/** Fail-open: no loader, a rejection or a throw → false / null; only strict `true` counts. */
async function trialStateOf(userId: string, deps: Pick<VoxAccountDeps, "loadTrialState">): Promise<TrialState> {
  if (!deps.loadTrialState) return NO_TRIAL_STATE;
  try {
    const s = await deps.loadTrialState(userId);
    const deferred = deferredOf(s?.deferred);
    // A deferred account never had a trial: never « reused ».
    return { paused: s?.paused === true, reused: s?.reused === true && deferred === null, deferred };
  } catch {
    return NO_TRIAL_STATE;
  }
}

/**
 * Asked only while the sign-up trial gate applies (page.limits.inTrial:
 * trialing / trial_paused, lib/connectors/entitlement.ts connectorsInTrial):
 * an active account never reads it. The helper itself checks trial_paused.
 * Fail-open: a rejection or a throw → false.
 */
async function releasedAtPause(userId: string, page: ConnectorsPageView, deps: VoxAccountDeps): Promise<boolean> {
  if (!page.limits.inTrial || !deps.loadNumberReleasedAtPause) return false;
  try {
    return (await deps.loadNumberReleasedAtPause(userId)) === true;
  } catch {
    return false;
  }
}

/** F4: the account's display zone; never throws (a failed read = the vox site default). */
export async function voxAccountTimeZone(userId: string, deps: Pick<VoxAccountDeps, "loadTimeZone">): Promise<string> {
  if (!deps.loadTimeZone) return VOX_DEFAULT_TIME_ZONE;
  try {
    return await deps.loadTimeZone(userId);
  } catch {
    return VOX_DEFAULT_TIME_ZONE;
  }
}

/**
 * The agent's name for its page's tab title: the signed-in account's own agent only (the page's own read, once per
 * request). Null (no session, someone else's agent, a failed read): the title says « Réglages »; the page itself decides
 * what to show. A title never redirects and never fails a page.
 */
export async function voxAgentTabName(id: string, deps: Pick<VoxAccountDeps, "userId" | "loadPage">): Promise<string | null> {
  try {
    const userId = await deps.userId();
    const page = userId ? await deps.loadPage(userId) : null;
    return page?.connectors.find((c) => c.id === id)?.name.trim() || null;
  } catch {
    return null;
  }
}

/** Session → page → view. A vanished account: back to sign-in. */
export async function loadVoxAccount(locale: VoxLocale, deps: VoxAccountDeps): Promise<VoxAccountData> {
  const userId = await requireVoxAccount(locale, deps);
  const [page, isAdmin, trial, timeZone, expiredGrace, callsPaused] = await Promise.all([
    deps.loadPage(userId),
    deps.isAdmin(),
    // ONE users-row read for both trial flags; fail-open: a read error never breaks the page (false).
    trialStateOf(userId, deps),
    voxAccountTimeZone(userId, deps),
    expiredGraceOf(userId, deps),
    callsPausedOf(userId, deps),
  ]);
  if (!page) redirect(SIGN_IN_PATH.vox(locale));
  const access = voxAccess(deps.env, isAdmin);
  const numberReleasedAtPause = await releasedAtPause(userId, page, deps);
  const trialReused = trial.reused;
  const trialDeferred = trial.deferred;
  const trialPaused = page.limits.inTrial && (trial.paused || trial.reused || trial.deferred !== null);
  return { userId, isAdmin, access, page, view: voxAgentsView(page, access), trialReused, trialDeferred, timeZone, numberReleasedAtPause, trialPaused, callsPaused, expiredGrace };
}
