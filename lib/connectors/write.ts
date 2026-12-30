// Connector writes (B4) — SERVER-ONLY. Create / edit / soft delete / test, behind
// CONNECTORS_WRITE (lib/connectors/write-switch.ts, checked by the routes).
// No number purchase here (B5: lib/connectors/numbers.ts), no payment (B6).
// The DELETE releases a number bought through a B5 claim
// (lib/connectors/number-claims.ts, the release rule).
//
// Every write locks the account's users row FOR UPDATE first, so two writes
// on one account can't both pass the limit / number checks, nor both
// materialize the legacy agent.
//
// The legacy materialization (lib/connectors/materialize.ts): when the
// account has ZERO rows and an enabled legacy agent, the first write (POST,
// or PATCH on id "legacy") first writes the legacy card as a real row, in
// the SAME transaction; the write must carry acknowledgeLegacyConversion:
// true (409 legacy_conversion_unacknowledged otherwise), so the FE can't skip
// the notice. A refused write rolls the conversion back with it.
//
// Secrets: generated here (#437's generateClientAgentSecret: 32 random
// bytes, base64url), stored sealed
// (lib/crypto/secret-box.ts sealForStorage, E1), returned ONCE as
// `generatedSecret` (create, and a PATCH with rotateSecret: true). Never
// selected otherwise; never logged.

import { and, asc, count, eq, isNull, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, connectors, phoneNumbers, users } from "@/lib/db/schema";
import { openStoredSecret } from "@/lib/crypto/unreadable-secret";
import { sealForStorage } from "@/lib/crypto/secret-box";
import { publishedDemo } from "@/lib/demo-agent/published";
import { firstConnectorId } from "@/lib/connectors/first-connector";
import { logEvent } from "@/lib/logger";
import { connectorEngineLanguageRefusal } from "@/lib/engine-language-save";
import { engineLanguagesOn } from "@/lib/engine-languages-storage";
import { checkAgentUrl, SAFE_URL_MESSAGE, type CheckOptions } from "@/lib/net/safe-url";
import { activeTrialProducts } from "@/lib/product-trials";
import { ownsConnect } from "@/lib/connect-ownership";
import { voxFreeUnlimited } from "@/lib/free-unlimited";
import { ACCOUNT_PRODUCTS_PICK, entitlementOf, getCatalogueRow, loadProductTrials } from "@/lib/products";
import { generateClientAgentSecret } from "@/lib/tools/client-agent-secret";
import { clientAgentEnabled, clientAgentMode } from "@/lib/tools/client-agent-switch";
import { clientAgentTestQuestion, runClientAgentTest, type ConnectorAgentTestResult } from "@/lib/tools/client-agent-test";
import { parseTools } from "@/lib/tools/store";
import { WRONG_SITE } from "@/lib/site-offers";
import { newResourceRefused } from "@/lib/sites-live";
import { DEFAULT_VOICE, type Voice } from "@/lib/voice/contract";
import { readStoredVoice, storedVoiceRow, type StoredVoiceRow, type VoiceV2 } from "@/lib/voice/read";
import { voiceSpeakableLive } from "@/lib/voice/catalogue";
import { withWireVoiceId } from "@/lib/voice/voice-slugs";
import { resolveVoiceChoice } from "@/lib/voice/choice";
import { planVoiceWrite, v1WriteOverStored, VOICE_V2_STORED_ERROR } from "@/lib/voice/store";
import type { RealtimeProvider } from "@/lib/realtime-provider";

import { connectorDeletable, connectProductActive } from "./deletable";
import { claimAttachRefusal, markClaimReleasing, releaseClaim } from "./number-claims";
import { canAddConnector } from "./entitlement";
import { LEGACY_CONNECTOR_ID, legacyCardOffered } from "./legacy";
import { defaultConnectorLimits } from "./limits";
import { legacyMaterialization, type LegacyRow } from "./materialize";
import { connectorEngine, pinEngineVoice } from "./voice-engine";
import { accountConfig, connectorCallEngine } from "./voice-choice";
import { accountEngine } from "./voice-engine-switch";
import { loadConnectorsPage } from "./page";
import { demoTestQuestion, exchangeAnswer, type TestExchange } from "./test-exchange";
import type { ConnectorCreate, ConnectorPatch } from "./validate";
import { isConnectorUuid } from "./validate";
import type { ConnectorsPageView, ConnectorView } from "./types";

/** Who writes: the target account, and whether the SESSION is an admin (?asUserId or own). */
export type ConnectorActor = { userId: string; sessionIsAdmin: boolean; viaAsUserId: boolean };

export type WriteOutcome =
  | { ok: true; status: 200 | 201; body: Record<string, unknown> }
  | { ok: false; status: 400 | 403 | 404 | 409 | 429 | 503; body: { error: string; fields?: string[]; message?: string; [k: string]: unknown } };

/** Thrown inside a transaction to roll it back with a refusal. */
class Refusal extends Error {
  constructor(readonly outcome: Extract<WriteOutcome, { ok: false }>) {
    super(outcome.body.error);
  }
}
const refuse = (status: Extract<WriteOutcome, { ok: false }>["status"], body: Extract<WriteOutcome, { ok: false }>["body"]): never => {
  throw new Refusal({ ok: false, status, body });
};

/** #437's generator: the same format as the client agent brick (32 random bytes, base64url). */
export const generateConnectorSecret = generateClientAgentSecret;

/** The url's host name only, for event metadata (never the path, query string or userinfo). */
function safeHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

const isUniqueNumberViolation = (e: unknown): boolean => {
  const text = e instanceof Error ? `${e.message} ${e.cause instanceof Error ? e.cause.message : ""}` : String(e);
  return /connectors_phone_number_id_unique/.test(text);
};

// The list (and the "first connector" rule) orders by created_at, id. now()
// is the transaction's start: a converted legacy row and the new one written
// in ONE transaction would tie and order by uuid. clock_timestamp() keeps the
// write order: the legacy row stays first.
const CREATED_NOW = sql`clock_timestamp()` as unknown as Date;

/** The account's LIVE connectors: a soft-deleted row is never read, counted, edited or tested. */
const anyRow = (userId: string) => eq(connectors.userId, userId);
const live = (userId: string) => and(anyRow(userId), isNull(connectors.deletedAt));

/** The ids of the account's live connectors (./number-availability.ts answers for each). */
export async function liveConnectorIds(r: Reader, userId: string): Promise<string[]> {
  return (await r.select({ id: connectors.id }).from(connectors).where(live(userId))).map((c) => c.id);
}

/** Rows EVER (soft-deleted included): > 0 = the legacy agent never converts nor answers again. */
async function everCount(tx: Reader, userId: string): Promise<number> {
  const [r] = await tx.select({ n: count() }).from(connectors).where(anyRow(userId));
  return Number(r?.n ?? 0);
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** A transaction, or the pool for the unlocked reads before one. */
export type Reader = Tx | typeof db;

async function lockAccount(tx: Tx, userId: string) {
  const [account] = await tx
    .select({ ...ACCOUNT_PRODUCTS_PICK, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .for("update");
  return account ?? null;
}

async function rowCount(tx: Reader, userId: string): Promise<number> {
  const [r] = await tx.select({ n: count() }).from(connectors).where(live(userId));
  return Number(r?.n ?? 0);
}

/** The legacy row the next write would write, or null (rows exist / no enabled legacy agent). */
/** `rows` = the account's rows EVER (everCount). */
async function pendingLegacy(tx: Reader, userId: string, rows: number): Promise<{ row: LegacyRow; numberE164: string | null } | null> {
  if (rows > 0) return null;
  const [[cfg], [main]] = await Promise.all([
    tx.select({ toolsConfig: agentConfigs.toolsConfig }).from(agentConfigs).where(eq(agentConfigs.userId, userId)).limit(1),
    tx
      .select({ id: phoneNumbers.id, phoneNumber: phoneNumbers.phoneNumber })
      .from(phoneNumbers)
      .where(eq(phoneNumbers.userId, userId))
      .orderBy(asc(phoneNumbers.createdAt), asc(phoneNumbers.id))
      .limit(1),
  ]);
  const row = legacyMaterialization({ connectorRowCount: rows, toolsConfig: cfg?.toolsConfig ?? null, mainNumber: main ?? null });
  return row ? { row, numberE164: main?.phoneNumber ?? null } : null;
}

/**
 * B5: the connector slots the account uses: its live rows, plus the derived
 * legacy card when the next write would convert it (it counts as one, as in
 * planCreate). The number claim adds its unattached claims on top.
 */
export async function connectorSlotsUsed(tx: Reader, userId: string): Promise<number> {
  const rows = await rowCount(tx, userId);
  const legacy = await pendingLegacy(tx, userId, await everCount(tx, userId));
  return rows + (legacy ? 1 : 0);
}

/**
 * B5 attach (lib/connectors/numbers.ts claimNumber): the claim's target
 * connector, by id, ANY owner (the caller compares the owner: a foreign id
 * answers the same 404 as a missing one), with its owner's site.
 */
export async function claimTarget(
  tx: Reader,
  connectorId: string,
): Promise<{ userId: string; ownerSite: string; deletedAt: Date | null; phoneNumberId: string | null } | null> {
  const [row] = await tx
    .select({ userId: connectors.userId, ownerSite: users.site, deletedAt: connectors.deletedAt, phoneNumberId: connectors.phoneNumberId })
    .from(connectors)
    .innerJoin(users, eq(users.id, connectors.userId))
    .where(eq(connectors.id, connectorId))
    .limit(1);
  return row ?? null;
}

/**
 * B5 attach, inside the claim's success transaction: the bought number set
 * on the target connector, only while it is still this user's, live and
 * numberless. false → the claim rolls back and the number is released.
 */
export async function attachClaimedNumber(tx: Tx, t: { userId: string; connectorId: string; phoneNumberId: string }): Promise<boolean> {
  const r = await tx
    .update(connectors)
    .set({ phoneNumberId: t.phoneNumberId, updatedAt: new Date() })
    .where(and(eq(connectors.id, t.connectorId), live(t.userId), isNull(connectors.phoneNumberId)))
    .returning({ id: connectors.id });
  return r.length === 1;
}

async function insertLegacy(tx: Tx, userId: string, row: LegacyRow): Promise<string> {
  const [ins] = await tx
    .insert(connectors)
    .values({
      userId,
      name: row.name,
      url: row.url,
      mode: row.mode,
      // The stored value copied as is (sealed or not): nothing re-sealed.
      secret: row.secret,
      voiceConfig: null,
      enabled: true,
      phoneNumberId: row.phoneNumberId,
      createdAt: CREATED_NOW,
    })
    .returning({ id: connectors.id });
  return ins.id;
}

function unacknowledged(numberE164: string | null): never {
  return refuse(409, { error: "legacy_conversion_unacknowledged", legacyConversion: { willConvert: true, numberE164 } });
}

/**
 * A voice patch → the voice to store (null = the account voice), or a refusal.
 * The admin gate runs on the caller's RAW patch first (a tenant still can't
 * write voiceOverrides); then a voice CHOSEN by its voiceId is resolved on the
 * engine the connector runs on (the account's, unless an admin pinned one),
 * exactly as the receptionist's (lib/voice/choice.ts resolveVoiceChoice), with
 * that engine's override written explicitly (pinEngineVoice). A patch without
 * a voiceId stores exactly what planVoiceWrite gives (byte-identical).
 * Over a stored v2 voice (lib/voice/store.ts v1WriteOverStored): a write that
 * changes nothing keeps it as stored (KEEP_STORED: voice_config not written),
 * any change is refused 409 voice_v2_stored (this v1 write would drop its v2 keys).
 */
const KEEP_STORED = Symbol("keep the stored voice");
type VoiceStep = {
  /** What to store: the voice, null = the account's voice, KEEP_STORED = voice_config not written. */
  store: Voice | null | typeof KEEP_STORED;
  /**
   * A voice CHOSEN by its voiceId (the trimmed id as sent) and the voice the
   * write merges BEFORE the choice is resolved (its engine = the one the
   * patch leaves: "auto" or an admin's pin); null = no voiceId sent.
   */
  chosen: { voiceId: string; candidate: Voice; storedV2: VoiceV2 | null } | null;
};
function voiceStep(
  current: unknown,
  patch: Record<string, unknown> | null,
  isAdmin: boolean,
  voiceRow: StoredVoiceRow | undefined,
  engineOfAccount: RealtimeProvider,
): VoiceStep {
  if (patch === null) return { store: null, chosen: null };
  const read = readStoredVoice(current, "connector_write", voiceRow);
  const base = read.v1 ?? DEFAULT_VOICE;
  const plan = planVoiceWrite(base, patch, isAdmin);
  if (!plan.ok) return refuse(plan.status, { error: plan.error, fields: plan.fields });
  let next = plan.voice;
  const voiceId = typeof patch.voiceId === "string" ? patch.voiceId.trim() : "";
  if (voiceId) {
    const engine = connectorEngine(plan.voice, engineOfAccount);
    next = pinEngineVoice(resolveVoiceChoice(base, plan.voice, patch, engine), engine);
  }
  const chosen = voiceId ? { voiceId, candidate: plan.voice, storedV2: read.v1 ? read.v2 : null } : null;
  const over = v1WriteOverStored(current, "connector_write", next, voiceRow);
  if (over === "keep") return { store: KEEP_STORED, chosen };
  if (over === "refuse") return refuse(409, { error: VOICE_V2_STORED_ERROR });
  return { store: next, chosen };
}
function voiceToStore(
  current: unknown,
  patch: Record<string, unknown> | null,
  isAdmin: boolean,
  /** The stored row (its identity for the fallback event); undefined on a create. */
  voiceRow: StoredVoiceRow | undefined,
  engineOfAccount: RealtimeProvider,
): Voice | null | typeof KEEP_STORED {
  return voiceStep(current, patch, isAdmin, voiceRow, engineOfAccount).store;
}

/** Tests: the voice step of a connector write, and its "keep the stored voice" result. */
export { voiceToStore as connectorVoiceToStore, KEEP_STORED as CONNECTOR_KEEP_STORED_VOICE };

/** The refusal of a voice the call can't speak live: the PATCH's existing voice error code. */
export const VOICE_NOT_LIVE_REFUSAL = { error: "invalid_voice_config", fields: ["voiceId: not speakable live"] } as const;

/**
 * A voice CHOSEN by its voiceId must be one the call can speak live, on the
 * engine the connector's calls will run on with the voice about to be
 * stored (lib/connectors/voice-choice.ts connectorCallEngine: the save
 * route's and the picker's resolution, the engine override and the ENGINE ×
 * LANGUAGE fallback included): lib/voice/catalogue.ts voiceSpeakableLive,
 * THE predicate the picker's options and the « Voix et style » save use.
 * Anything else (another engine's voice, an unavailable one such as
 * voice-109, a raw engine name, an unknown id) → 400 invalid_voice_config,
 * the transaction rolled back (nothing written). Admins too: an admin's write
 * is the same call. A write without a voiceId is never checked (a rename, a
 * number, another voice field: never blocked by a stored voice that is no
 * longer live). Async I/O only when a voiceId is sent.
 */
export async function connectorVoiceLiveRefusal(
  userId: string,
  chosen: VoiceStep["chosen"],
  engineOfAccount: RealtimeProvider,
  tx: Tx,
): Promise<typeof VOICE_NOT_LIVE_REFUSAL | null> {
  if (!chosen) return null;
  // The account row the picker reads (lib/connectors/voice-choice.ts accountConfig).
  const engine = await connectorCallEngine(await accountConfig(userId, tx), chosen.candidate, chosen.storedV2, engineOfAccount, tx);
  return voiceSpeakableLive(chosen.voiceId, engine) ? null : VOICE_NOT_LIVE_REFUSAL;
}

async function refuseVoiceNotLive(tx: Tx, userId: string, chosen: VoiceStep["chosen"], engineOfAccount: RealtimeProvider): Promise<void> {
  const refusal = await connectorVoiceLiveRefusal(userId, chosen, engineOfAccount, tx);
  if (refusal) refuse(400, { ...refusal, fields: [...refusal.fields] });
}


/**
 * ENGINE × LANGUAGE at save time (VP rule): the voice about to be stored pins
 * an engine (admins only) that can't speak the account's language → 409
 * engine_language_unsupported, the transaction rolled back. "auto" is never
 * refused; an unchanged pinned engine passes (lib/engine-language-save.ts).
 */
async function refusePinnedEngineLanguage(tx: Tx, userId: string, stored: unknown, next: Voice | null, voiceRow?: StoredVoiceRow): Promise<void> {
  if (!next || next.engine === "auto") return;
  const [cfg] = await tx
    .select({ primaryLanguage: agentConfigs.primaryLanguage, model: agentConfigs.model })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, userId))
    .limit(1);
  const before = stored == null ? null : readStoredVoice(stored, "connector_write_language", voiceRow).v1;
  const account = { primaryLanguage: cfg?.primaryLanguage, model: cfg?.model };
  const r = await connectorEngineLanguageRefusal(before, next, account, { languages: () => engineLanguagesOn(tx) });
  if (r) refuse(r.status, r.body);
}

async function urlRefusal(url: string | undefined, check?: CheckOptions): Promise<WriteOutcome | null> {
  if (url === undefined) return null;
  const r = await checkAgentUrl(url, check);
  return r.ok ? null : { ok: false, status: 400, body: { error: "unsafe_url", message: SAFE_URL_MESSAGE, fields: ["url"] } };
}

// ── Connect owned: a create needs the connect product ───────────────────
// The TARGET account (an admin's ?asUserId: the tenant's own entitlement and
// role) must OWN connect: the connect page's own rule (lib/connect-ownership.ts
// ownsConnect): it holds connect (an admin-role account; otherwise its
// entitlement lists connect: the product itself, a paid connect add-on, or an
// ACTIVE connect trial; a grandfathered account does not) AND CLIENT_AGENT is
// open for it ("all", or "admin" for an admin-role account). Without it:
// 409 connect_not_owned, nothing written, no URL / DNS step.
// Only the CREATE asks: PATCH / DELETE / test on existing rows are unchanged
// (an account that lost connect still manages / deletes what it has).

export const CONNECT_NOT_OWNED = { error: "connect_not_owned" } as const;

type ConnectAccount = { subscriptionPlan: string | null; subscriptionStatus: string | null; products: unknown; role: string | null };

/** Whether the account owns connect (its trial rows read on `r`: the pool, or the locked transaction). */
async function ownsConnectNow(r: Reader, userId: string, account: ConnectAccount): Promise<boolean> {
  const trials = await loadProductTrials(userId, r);
  const accountIsAdmin = account.role === "admin";
  return ownsConnect(entitlementOf(account, trials, new Date()), accountIsAdmin, clientAgentEnabled(clientAgentMode(), accountIsAdmin));
}

/** The early, unlocked check (before the URL check's DNS); planCreate asks again under the lock. */
async function connectRefusal(userId: string): Promise<WriteOutcome | null> {
  const [account] = await db.select({ ...ACCOUNT_PRODUCTS_PICK, role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!account) return null; // planCreate's own 404 follows
  return (await ownsConnectNow(db, userId, account)) ? null : { ok: false, status: 409, body: { ...CONNECT_NOT_OWNED } };
}

/** What a create would write, once every refusal before the insert passed. */
type CreatePlan = {
  rows: number;
  legacy: { row: LegacyRow; numberE164: string | null } | null;
  /** null = a numberless connector. */
  num: { id: string; phoneNumber: string } | null;
};

/**
 * Every create refusal before the insert, in order: account 404,
 * connect_not_owned 409 (the account doesn't hold connect), the legacy
 * acknowledgement 409, number_not_found 404 (only THIS account's number),
 * number_in_use 409 (both skipped for a numberless create: phoneNumberId null), the B5 claim checks (another user's claim 404
 * number_not_found, another site's 409 number_wrong_site, a release under way
 * 409 number_releasing), then the limits 409.
 *
 * Run twice:
 *   1. lock: false — UNLOCKED reads on the pool (an early refusal before the
 *      transaction).
 *   2. lock: true — inside the transaction, the account row locked FOR
 *      UPDATE: the same checks again (a race ends in the same codes).
 */
async function planCreate(
  r: Reader,
  opts: { lock: boolean },
  a: ConnectorActor,
  input: ConnectorCreate,
  limits: ReturnType<typeof defaultConnectorLimits>,
): Promise<CreatePlan> {
  const accountQuery = r.select({ ...ACCOUNT_PRODUCTS_PICK, role: users.role, site: users.site, paidUntil: users.paidUntil }).from(users).where(eq(users.id, a.userId));
  const [account] = opts.lock ? await accountQuery.for("update") : await accountQuery;
  if (!account) refuse(404, { error: "not_found" });
  if (!(await ownsConnectNow(r, a.userId, account!))) refuse(409, { ...CONNECT_NOT_OWNED });
  const rows = await rowCount(r, a.userId);
  // The conversion (and its acknowledgement) only when the account NEVER had a row.
  const legacy = await pendingLegacy(r, a.userId, await everCount(r, a.userId));
  if (legacy && !input.acknowledgeLegacyConversion) unacknowledged(legacy.numberE164);

  // The number: one of THIS account's rows (another account's = not found).
  // No number (null) = a numberless connector: no number check, the number is
  // attached later by the claim (lib/connectors/numbers.ts, { connectorId }).
  let num: { id: string; phoneNumber: string } | null = null;
  if (input.phoneNumberId !== null) {
    [num] = await r
      .select({ id: phoneNumbers.id, phoneNumber: phoneNumbers.phoneNumber })
      .from(phoneNumbers)
      .where(and(eq(phoneNumbers.id, input.phoneNumberId), eq(phoneNumbers.userId, a.userId)))
      .limit(1);
    if (!num) refuse(404, { error: "number_not_found" });
    const [held] = await r.select({ id: connectors.id }).from(connectors).where(eq(connectors.phoneNumberId, num!.id)).limit(1);
    if (held || legacy?.row.phoneNumberId === num!.id) refuse(409, { error: "number_in_use" });
  }
  // B5: a number bought through a claim only serves its claimer, on its site,
  // and never while it is being released.
  const claimRefusal = await claimAttachRefusal(r, { userId: a.userId, site: account!.site }, [num?.id, legacy?.row.phoneNumberId].filter((x): x is string => !!x));
  if (claimRefusal) refuse(claimRefusal.status, { error: claimRefusal.error });

  // Limits: the legacy card counts as one (it is about to become a row). A
  // numberless connector counts like any other: abandoned drafts can't
  // exceed the limits.
  const can = canAddConnector({ subscriptionStatus: account!.subscriptionStatus, role: account!.role, freeUnlimited: voxFreeUnlimited(account!) }, rows + (legacy ? 1 : 0), limits);
  if (!can.ok) refuse(409, { error: can.reason! });
  return { rows, legacy, num };
}

async function run(fn: () => Promise<WriteOutcome>): Promise<WriteOutcome> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof Refusal) return e.outcome;
    if (isUniqueNumberViolation(e)) return { ok: false, status: 409, body: { error: "number_in_use" } };
    throw e;
  }
}

const source = (a: ConnectorActor) => (a.viaAsUserId ? ("admin" as const) : ("web" as const));

async function logConverted(a: ConnectorActor, connectorId: string, phoneNumberId: string | null, trigger: "create" | "patch_legacy") {
  await logEvent({
    source: source(a),
    event: "connector_legacy_converted",
    message: "Agent du compte converti en premier connecteur",
    userId: a.userId,
    metadata: { connectorId, phoneNumberId, trigger },
  });
}

async function pageAnd(a: ConnectorActor, id: string | null): Promise<{ page: ConnectorsPageView | null; connector: ConnectorView | null }> {
  // B7: the admin-written number label only for an admin session.
  const page = await loadConnectorsPage(a.userId, { adminViewer: a.sessionIsAdmin });
  return { page, connector: id ? (page?.connectors.find((c) => c.id === id) ?? null) : null };
}

// ── POST /api/dashboard/connectors ──────────────────────────────────────

export async function createConnector(a: ConnectorActor, input: ConnectorCreate, check?: CheckOptions): Promise<WriteOutcome> {
  const wrongSite = await siteRefusal(a.userId, null);
  if (wrongSite) return wrongSite;
  // Before the URL check (no DNS for an account without connect).
  const notOwned = await connectRefusal(a.userId);
  if (notOwned) return notOwned;
  const unsafe = await urlRefusal(input.url, check);
  if (unsafe) return unsafe;
  const catalogue = await getCatalogueRow();
  const limits = catalogue.connectorLimits ?? defaultConnectorLimits();
  // 1. Every refusal, unlocked (see planCreate).
  const refused = await run(async () => {
    await planCreate(db, { lock: false }, a, input, limits);
    return { ok: true, status: 200, body: {} };
  });
  if (!refused.ok) return refused;
  const secret = generateConnectorSecret();
  let converted: { id: string; phoneNumberId: string | null } | null = null;
  let createdId = "";
  // 2. The locked transaction: the same checks again.
  const out = await run(async () => {
    await db.transaction(async (tx) => {
      const { legacy, num } = await planCreate(tx, { lock: true }, a, input, limits);

      if (legacy) converted = { id: await insertLegacy(tx, a.userId, legacy.row), phoneNumberId: legacy.row.phoneNumberId };
      const engineOfAccount = await accountEngine(tx, a.userId);
      // #666: voiceConfig.voiceId arrives as the voice's SLUG: our catalogue id from here on, exactly
      // what the picker sent before (lib/voice/voice-slugs.ts; our id itself still taken for one
      // release; an unknown slug stays as sent and is refused below, 400 invalid_voice_config).
      const wireVoice = withWireVoiceId(input.voiceConfig);
      const step = wireVoice === undefined ? null : voiceStep(null, wireVoice, a.sessionIsAdmin, undefined, engineOfAccount);
      // A create has no stored voice: never KEEP_STORED.
      const voice = !step || step.store === KEEP_STORED ? null : step.store;
      await refusePinnedEngineLanguage(tx, a.userId, null, voice);
      await refuseVoiceNotLive(tx, a.userId, step?.chosen ?? null, engineOfAccount);
      const [ins] = await tx
        .insert(connectors)
        .values({
          userId: a.userId,
          name: input.name,
          url: input.url,
          mode: input.mode,
          secret: sealForStorage(secret),
          voiceConfig: voice,
          enabled: input.enabled,
          phoneNumberId: num?.id ?? null,
          createdAt: CREATED_NOW,
        })
        .returning({ id: connectors.id });
      createdId = ins.id;
    });
    return { ok: true, status: 201, body: {} };
  });
  if (!out.ok) return out;
  const c = converted as { id: string; phoneNumberId: string | null } | null;
  if (c) await logConverted(a, c.id, c.phoneNumberId, "create");
  await logEvent({
    source: source(a),
    event: "connector_created",
    message: "Connecteur créé",
    userId: a.userId,
    metadata: { connectorId: createdId, phoneNumberId: input.phoneNumberId, mode: input.mode, host: safeHost(input.url) },
  });
  const { page, connector } = await pageAnd(a, createdId);
  return {
    ok: true,
    status: 201,
    body: { connector, generatedSecret: secret, ...(c ? { legacyConvertedId: c.id } : {}), page },
  };
}

// ── SITE11: Connect moved to vox ────────────────────────────────────────
// Once vox is live (SITES_LIVE), a reception non-admin account creates no NEW
// connector (409 wrong_site) and is no longer offered the legacy card (its
// PATCH / test answer 404 not_found, as for an account without one). Its
// existing rows keep every route (edit, test, delete, claim), and nothing is
// deleted nor changed: the call path never asks this. Read FIRST, before any
// URL check, number read or write.

async function accountSiteRole(userId: string): Promise<{ site: string | null; role: string | null } | null> {
  const [row] = await db.select({ site: users.site, role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  return row ?? null;
}

async function siteRefusal(userId: string, id: string | null): Promise<WriteOutcome | null> {
  const account = await accountSiteRole(userId);
  if (!account) return null; // the route's own 404 follows
  if (id === null) return newResourceRefused(account, "connect") ? { ok: false, status: 409, body: { ...WRONG_SITE } } : null;
  if (id === LEGACY_CONNECTOR_ID && !legacyCardOffered(account)) return { ok: false, status: 404, body: { error: "not_found" } };
  return null;
}

// ── PATCH /api/dashboard/connectors/[id] ────────────────────────────────

/**
 * The one-request save (app/api/vox/connectors/[id]/save): a step saved WITH
 * this PATCH, in its transaction. In order:
 *   1. the connector's own checks and write, then rolled back: a refusal
 *      answers here and the step is never asked;
 *   2. `prepare`, outside any transaction: the step's own checks;
 *   3. the connector's checks and write again and, in the SAME transaction,
 *      `write` with the connector's id.
 * "rollback" from either keeps nothing (the connector's write neither) and the
 * PATCH answers PATCH_ROLLED_BACK; the caller answers its own refusal instead.
 */
export interface PatchStep {
  prepare(): Promise<"commit" | "rollback">;
  write(tx: Tx, connectorId: string): Promise<"commit" | "rollback">;
}
export const PATCH_ROLLED_BACK = { ok: false, status: 409, body: { error: "rolled_back" } } as const satisfies WriteOutcome;

export async function patchConnector(a: ConnectorActor, id: string, patch: ConnectorPatch, check?: CheckOptions, step?: PatchStep): Promise<WriteOutcome> {
  if (id !== LEGACY_CONNECTOR_ID && !isConnectorUuid(id)) return { ok: false, status: 404, body: { error: "not_found" } };
  const legacyGone = await siteRefusal(a.userId, id);
  if (legacyGone) return legacyGone;
  const unsafe = await urlRefusal(patch.url, check);
  if (unsafe) return unsafe;
  const secret = patch.rotateSecret ? generateConnectorSecret() : null;
  let converted: { id: string; phoneNumberId: string | null } | null = null;
  let targetId = id;
  let changed: string[] = [];
  const save = (last?: PatchStep["write"]) => run(async () => {
    converted = null;
    changed = [];
    await db.transaction(async (tx) => {
      const account = await lockAccount(tx, a.userId);
      if (!account) refuse(404, { error: "not_found" });
      if (id === LEGACY_CONNECTOR_ID) {
        const legacy = await pendingLegacy(tx, a.userId, await everCount(tx, a.userId));
        if (!legacy) refuse(404, { error: "not_found" });
        if (!patch.acknowledgeLegacyConversion) unacknowledged(legacy!.numberE164);
        targetId = await insertLegacy(tx, a.userId, legacy!.row);
        converted = { id: targetId, phoneNumberId: legacy!.row.phoneNumberId };
      }
      const [row] = await tx
        .select({ id: connectors.id, voiceConfig: connectors.voiceConfig, mode: connectors.mode, url: connectors.url })
        .from(connectors)
        .where(and(eq(connectors.id, targetId), live(a.userId)))
        .limit(1);
      if (!row) refuse(404, { error: "not_found" });
      const set: Partial<typeof connectors.$inferInsert> = {};
      if (patch.name !== undefined) set.name = patch.name;
      if (patch.avatar !== undefined) set.avatar = patch.avatar;
      if (patch.url !== undefined) set.url = patch.url;
      if (patch.mode !== undefined) set.mode = patch.mode;
      // A NEW mode has a new time budget (voice 2 s, lead 2.5 s): the last
      // test no longer says whether the agent answers in time, so it is
      // cleared in this same write and the page asks for a test again. So is
      // the test of another ADDRESS or of the secret just replaced. The same
      // mode or address written again keeps it.
      const testCleared = (patch.mode !== undefined && patch.mode !== row!.mode) || (patch.url !== undefined && patch.url !== row!.url) || secret !== null;
      if (testCleared) {
        set.lastTestAt = null;
        set.lastTestOk = null;
      }
      if (patch.enabled !== undefined) set.enabled = patch.enabled;
      if (patch.voiceConfig !== undefined) {
        const voiceRow = storedVoiceRow("connector", row, { userId: a.userId });
        const engineOfAccount = await accountEngine(tx, a.userId);
        // #666: the voice by its slug, as createConnector.
        const wireVoice = withWireVoiceId(patch.voiceConfig);
        const chosenVoice = voiceStep(row!.voiceConfig, wireVoice, a.sessionIsAdmin, voiceRow, engineOfAccount);
        const voice = chosenVoice.store;
        if (voice !== KEEP_STORED) {
          await refusePinnedEngineLanguage(tx, a.userId, row!.voiceConfig, voice, voiceRow);
          set.voiceConfig = voice;
        }
        await refuseVoiceNotLive(tx, a.userId, chosenVoice.chosen, engineOfAccount);
      }
      if (secret) set.secret = sealForStorage(secret);
      changed = [
        ...Object.keys(set).filter((k) => k !== "secret" && k !== "lastTestAt" && k !== "lastTestOk"),
        ...(secret ? ["secretRotated"] : []),
        ...(testCleared ? ["testCleared"] : []),
      ];
      if (Object.keys(set).length) await tx.update(connectors).set({ ...set, updatedAt: new Date() }).where(eq(connectors.id, row!.id));
      if (last && (await last(tx, row!.id)) === "rollback") throw new Refusal(PATCH_ROLLED_BACK);
    });
    return { ok: true, status: 200, body: {} };
  });
  if (step) {
    const checked = await save(async () => "rollback");
    if (checked !== PATCH_ROLLED_BACK) return checked;
    if ((await step.prepare()) === "rollback") return PATCH_ROLLED_BACK;
  }
  const out = await save(step && ((tx, connectorId) => step.write(tx, connectorId)));
  if (!out.ok) return out;
  const c = converted as { id: string; phoneNumberId: string | null } | null;
  if (c) await logConverted(a, c.id, c.phoneNumberId, "patch_legacy");
  // The one-request save with an untouched agent (a voice-only save) logs no
  // connector edit: today's voice PATCH logs none.
  if (!(step && changed.length === 0)) await logEvent({
    source: source(a),
    event: "connector_updated",
    message: "Connecteur modifié",
    userId: a.userId,
    // Field NAMES only: never a value (the url, the secret).
    metadata: { connectorId: targetId, fields: changed, ...(patch.url !== undefined ? { host: safeHost(patch.url) } : {}) },
  });
  const { page, connector } = await pageAnd(a, targetId);
  return {
    ok: true,
    status: 200,
    body: { connector, ...(secret ? { generatedSecret: secret } : {}), ...(c ? { legacyConvertedId: c.id } : {}), page },
  };
}

// ── DELETE /api/dashboard/connectors/[id] (soft) ────────────────────────

/**
 * A SOFT delete: deleted_at set, phone_number_id CLEARED (frees the UNIQUE:
 * the number stays on the account and can host another connector), the
 * secret WIPED, the row KEPT (past calls keep their connector_id).
 * B5, the release rule: when the number was bought through a B5 claim, its
 * claim flips to "releasing" in the SAME transaction, and AFTER the commit
 * the number is released (provider + LiveKit trunk, its phone_numbers row
 * deleted): numberKept: false, numberRelease "released", or "pending" when
 * the release failed (one admin alert naming the claim id; the cleanup
 * retries; the DELETE still answers 200). Any other number: numberKept: true.
 * The first connector while the product is active is refused (the server's
 * deletable rule, same order as the GET). A deleted row: 404.
 */
export async function deleteConnector(a: ConnectorActor, id: string): Promise<WriteOutcome> {
  if (id === LEGACY_CONNECTOR_ID) return { ok: false, status: 409, body: { error: "legacy_not_deletable" } };
  if (!isConnectorUuid(id)) return { ok: false, status: 404, body: { error: "not_found" } };
  const trials = await loadProductTrials(a.userId);
  let phoneNumberId: string | null = null;
  let releasingClaim: string | null = null;
  const out = await run(async () => {
    await db.transaction(async (tx) => {
      const account = await lockAccount(tx, a.userId);
      if (!account) refuse(404, { error: "not_found" });
      const rows = await tx
        .select({ id: connectors.id, phoneNumberId: connectors.phoneNumberId, createdAt: connectors.createdAt })
        .from(connectors)
        .where(live(a.userId))
        .orderBy(connectors.createdAt, connectors.id);
      const index = rows.findIndex((r) => r.id === id);
      if (index < 0) refuse(404, { error: "not_found" });
      const accountIsAdmin = account!.role === "admin";
      const productActive = connectProductActive(
        { ...account!, activeTrials: activeTrialProducts(trials, new Date()) },
        accountIsAdmin,
        clientAgentEnabled(clientAgentMode(), accountIsAdmin),
      );
      // The first connector: the ONE pick (lib/connectors/first-connector.ts), the same as the vox billing page's included agent.
      const first = firstConnectorId(rows) === id;
      if (!connectorDeletable({ derived: false, index: first ? 0 : Math.max(1, index), productActive })) refuse(409, { error: "first_connector_active" });
      phoneNumberId = rows[index].phoneNumberId;
      const now = new Date();
      await tx
        .update(connectors)
        .set({ deletedAt: now, phoneNumberId: null, secret: null, updatedAt: now })
        .where(and(eq(connectors.id, id), live(a.userId)));
      releasingClaim = await markClaimReleasing(tx, a.userId, phoneNumberId);
    });
    return { ok: true, status: 200, body: {} };
  });
  if (!out.ok) return out;
  // After the commit: never fails the DELETE (releaseClaim never throws).
  const claimId = releasingClaim as string | null;
  const release = claimId ? await releaseClaim(claimId) : null;
  await logEvent({
    source: source(a),
    event: "connector_deleted",
    message: "connector_deleted",
    userId: a.userId,
    // Audit row (lib/events/audit-events.ts): ids + a closed code (release: released | pending; absent = the number kept on the account).
    metadata: { connectorId: id, claimId: claimId ?? undefined, release: claimId ? (release === "released" ? "released" : "pending") : undefined },
  });
  const { page } = await pageAnd(a, null);
  return {
    ok: true,
    status: 200,
    body: claimId
      ? { deletedId: id, numberKept: false, numberRelease: release === "released" ? "released" : "pending", page }
      : { deletedId: id, numberKept: true, page },
  };
}

// ── POST /api/dashboard/connectors/[id]/test ────────────────────────────

const LANGUAGES = ["fr", "he", "en"];

/**
 * One mock question to the connector's agent (lib/tools/client-agent-test.ts,
 * the same request as the worker). Writes last_test_at / last_test_ok on the
 * row. The derived legacy card ("legacy") is tested READ-ONLY (nothing
 * written, no conversion): its url / secret from tools_config.
 * The connector's mode doesn't change the test request (one contract shape)
 * but sets its time budget (voice 2 s, lead 2.5 s: the worker's own, from
 * lib/tools/client-agent-budgets.ts). The answer carries the mode, its
 * budgetMs and the measured ms (on a failure too, when one was measured).
 * `beforeReach` runs once, right before the agent is called (after every
 * refusal): the route counts the account's agent budget there, so a refused
 * test is neither counted nor written; a non-null outcome is returned as is.
 * `exchange` (./test-exchange.ts): the question and the answer, for the owner's
 * own vox session only (never an admin's ?asUserId), of a passed test that was
 * stored. In this answer only: never in the row, the event or a log.
 */
export async function testConnector(
  a: ConnectorActor,
  id: string,
  language: string | undefined,
  beforeReach?: () => Promise<WriteOutcome | null>,
): Promise<WriteOutcome> {
  if (id !== LEGACY_CONNECTOR_ID && !isConnectorUuid(id)) return { ok: false, status: 404, body: { error: "not_found" } };
  const legacyGone = await siteRefusal(a.userId, id);
  if (legacyGone) return legacyGone;
  const [cfg] = await db
    .select({ toolsConfig: agentConfigs.toolsConfig, primaryLanguage: agentConfigs.primaryLanguage })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, a.userId))
    .limit(1);
  const lang =
    language && LANGUAGES.includes(language) ? language : LANGUAGES.includes(cfg?.primaryLanguage ?? "") ? cfg!.primaryLanguage : "fr";
  let url: string;
  let stored: string | null;
  let mode: string;
  if (id === LEGACY_CONNECTOR_ID) {
    // Once the account has ever had a row, there is no legacy card to test.
    const [{ n }] = await db.select({ n: count() }).from(connectors).where(anyRow(a.userId));
    const parsed = Number(n) === 0 && cfg ? parseTools(cfg.toolsConfig) : null;
    const ca = parsed?.ok ? parsed.value.clientAgent : null;
    if (!ca || !ca.enabled || !ca.url.trim()) return { ok: false, status: 404, body: { error: "not_found" } };
    url = ca.url;
    stored = ca.secret;
    mode = ca.mode;
  } else {
    const [row] = await db
      .select({ url: connectors.url, secret: connectors.secret, mode: connectors.mode })
      .from(connectors)
      .where(and(eq(connectors.id, id), live(a.userId)))
      .limit(1);
    if (!row) return { ok: false, status: 404, body: { error: "not_found" } };
    url = row.url;
    stored = row.secret;
    mode = row.mode;
  }
  const held = beforeReach ? await beforeReach() : null;
  if (held) return held;
  // E1: the stored secret opened; unreadable = absent (reported).
  const demoQuestion = await demoTestQuestion(url, lang, () => publishedDemo.get());
  const shown = !a.viaAsUserId && (await accountSiteRole(a.userId))?.site === "vox";
  const heard: { answer?: string } = {};
  const result: ConnectorAgentTestResult = await runClientAgentTest(
    { url, secret: openStoredSecret("client_agent", stored), language: lang, mode, ...(demoQuestion ? { question: demoQuestion } : {}) },
    shown ? { onAnswer: (t) => void (heard.answer = t) } : {},
  );
  let lastTestAt: string | null = null;
  if (id !== LEGACY_CONNECTOR_ID) {
    const at = new Date();
    // Only on the agent that was tested: an address, a mode or a secret changed
    // while the test ran → nothing stored (lastTestAt null).
    const kept = await db
      .update(connectors)
      .set({ lastTestAt: at, lastTestOk: result.ok })
      .where(and(eq(connectors.id, id), live(a.userId), eq(connectors.url, url), eq(connectors.mode, mode), stored === null ? isNull(connectors.secret) : eq(connectors.secret, stored)))
      .returning({ id: connectors.id });
    if (kept.length) lastTestAt = at.toISOString();
  }
  await logEvent({
    source: source(a),
    event: "connector_tested",
    message: result.ok ? `Test connecteur OK (${result.ms} ms)` : `Test connecteur échoué (${result.reason})`,
    userId: a.userId,
    // One line: scripts/tests/connectors-write.test.ts checks every event's metadata (no secret, no url).
    metadata: { connectorId: id, mode: result.mode, budgetMs: result.budgetMs, ...(result.ok ? { ok: true, ms: result.ms } : { ok: false, reason: result.reason, ...(result.ms !== undefined ? { ms: result.ms } : {}) }) },
  });
  const answer = result.ok && lastTestAt !== null && heard.answer !== undefined ? exchangeAnswer(heard.answer) : null;
  const exchange: TestExchange | null = answer === null ? null : { question: demoQuestion ?? clientAgentTestQuestion(lang), answer };
  return { ok: true, status: 200, body: { ...result, lastTestAt, ...(exchange ? { exchange } : {}) } };
}
