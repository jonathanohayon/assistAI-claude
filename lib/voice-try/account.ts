// The vox home's real-voice try (issue #669): its ONE dedicated account.
// SERVER-ONLY (ensureTryAccount reads and writes the database; the lazy db
// import connects only on first use).
//
// A signed-out visitor has no account, and a voice session needs one (the
// worker loads the config by userId). Every try therefore runs on THIS
// account: its ONE connector is the vox sample agent (lib/sample-agent.ts) in
// LEAD mode (Tamara's model talks on the Realtime engine, the sample answers
// its questions about the fictional business), with a minimal company sheet
// and the try's own instructions (lib/voice-try/seed.ts). Nothing from the
// browser chooses an agent, a URL or a profile beyond the language.
//
// The rows are created by code, at the first mint (ensureTryAccount): no
// migration, no data step. Re-running writes nothing (INSERT ... ON CONFLICT
// DO NOTHING on fixed ids). Rows that exist but differ from what this file
// expects (someone edited them) are NEVER overwritten: the result is a drift,
// and the route refuses to mint (fails closed) until a human fixes it.
// ONE exception, the business change: today's seed is the PUBLISHED demo
// text's business (lib/demo-agent), or the coffee shop when nothing is
// published. Rows EXACTLY equal to a seed of ours (the salon before 21/12, the
// coffee shop, any version we published: lib/voice-try/seed-record.ts) are
// upgraded to today's seed in place, same ids, by conditional updates (WHERE
// each changed field = the value read), so concurrent first calls upgrade
// once; the call that upgraded logs ONE admin event, voice_try_seed_upgraded
// (table names only). A row equal to none of them stays a drift.
// Rows still in the OLD shape (the connector in « voice » mode: the seed
// before the try moved to the Realtime engine) are their own drift kind,
// "try_rows_old_mode", so the admin event says exactly that; they are never
// migrated by code (no data step): a human updates or deletes them.
//
// INERT everywhere: ONE predicate, keyed on the FIXED id (never on the e-mail
// pattern): isTryAccount(id) in code, notTryAccount(column) in SQL. Wired into
// sign-in, the trial / billing crons, numbers, purchase, customer counts and
// lists, and admin Finance (its own line). The inventory of the wired places
// and the DB suite (scripts/tests/voice-try-db.test.ts) keep it honest.

import { and, eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import type { DemoPublished } from "@/lib/demo-agent/contract";
import { publishedDemo } from "@/lib/demo-agent/published";
import { readPublished } from "@/lib/demo-agent/store";
import { agentConfigs, connectors, users } from "@/lib/db/schema";
import { sealForStorage } from "@/lib/crypto/secret-box";
import { DEFAULT_AGENT_NAME } from "@/lib/neutral-seed";
import { SAMPLE_AGENT_URL } from "@/lib/sample-agent";
import { logEvent } from "@/lib/logger";
import { generateClientAgentSecret } from "@/lib/tools/client-agent-secret";

import { isTryAccount, TRY_ACCOUNT_ID, TRY_AGENT_CONFIG_ID, TRY_CONNECTOR_ID } from "@/lib/voice-try/ids";
import { notTryAccount } from "@/lib/voice-try/predicate";
import { sameJson, VOICE_TRY_OLD_CONNECTOR_MODE, voiceTrySeed, type VoiceTrySeed } from "@/lib/voice-try/seed";
import { contentOf, isOurSeed, recordSeed } from "@/lib/voice-try/seed-record";

export { isTryAccount, notTryAccount, TRY_ACCOUNT_ID, TRY_AGENT_CONFIG_ID, TRY_CONNECTOR_ID };

/** The reserved .invalid TLD: undeliverable by design. */
export const TRY_ACCOUNT_EMAIL = "voice-try@aitamara.invalid";
/**
 * Not a bcrypt hash (no "$2" prefix, wrong length): no compare can match it.
 * Sign-in is also refused by the predicate itself (lib/auth/account-lookup.ts).
 */
export const TRY_ACCOUNT_PASSWORD_HASH = "!voice-try:no-login";
export const TRY_ACCOUNT_DISPLAY_NAME = "Essai voix (site vox)";
/** The connector's display name (admin only: the account never signs in). */
export const TRY_CONNECTOR_NAME = "Essai voix";
/** The products record that lets the connector serve on vox (lib/auth/provision-tenant.ts VOX_SIGNUP_PRODUCTS). */
export const TRY_ACCOUNT_PRODUCTS = { base: "connect", addons: [] as string[] } as const;

/**
 * Which table drifted (names only, never a value), or "try_rows_old_mode":
 * the rows are the OLD seed's (connector in « voice » mode), reported alone.
 */
export type TryAccountDrift = "users" | "agent_configs" | "connectors" | "try_rows_old_mode";
export type EnsureTryAccountResult = { ok: true } | { ok: false; drift: TryAccountDrift[] };

type UserRow = {
  email: string;
  passwordHash: string;
  role: string;
  site: string;
  subscriptionStatus: string;
  trialEndsAt: Date | null;
  paidUntil: Date | null;
  emailVerified: boolean;
  autoRenew: boolean;
  products: unknown;
};
type ConnectorRow = {
  userId: string;
  url: string;
  mode: string;
  enabled: boolean;
  deletedAt: Date | null;
  phoneNumberId: string | null;
  secret: string | null;
  voiceConfig: unknown;
};

/** The users row as this file wrote it (pure: the DB suite and the unit suite both run it). */
export function tryUserMatches(u: UserRow | undefined): boolean {
  if (!u) return false;
  const p = u.products as { base?: unknown; addons?: unknown } | null;
  return (
    u.email === TRY_ACCOUNT_EMAIL &&
    u.passwordHash === TRY_ACCOUNT_PASSWORD_HASH &&
    u.role === "user" &&
    u.site === "vox" &&
    u.subscriptionStatus === "active" &&
    u.trialEndsAt === null &&
    u.paidUntil === null &&
    u.emailVerified === false &&
    u.autoRenew === false &&
    !!p &&
    typeof p === "object" &&
    Object.keys(p).sort().join(",") === "addons,base" &&
    p.base === TRY_ACCOUNT_PRODUCTS.base &&
    Array.isArray(p.addons) &&
    p.addons.length === 0
  );
}

/** The connector row as this file wrote it (its secret: any non-empty value, it is random). */
export function tryConnectorMatches(c: ConnectorRow | undefined, seed: VoiceTrySeed = voiceTrySeed()): boolean {
  if (!c) return false;
  return (
    c.userId === TRY_ACCOUNT_ID &&
    c.url === SAMPLE_AGENT_URL &&
    c.mode === seed.connector.mode &&
    c.enabled === true &&
    c.deletedAt === null &&
    c.phoneNumberId === null &&
    typeof c.secret === "string" &&
    c.secret !== "" &&
    sameJson(c.voiceConfig, seed.connector.voiceConfig)
  );
}

/**
 * The try's rows are the OLD seed's: its ONE connector (the fixed id) is
 * still in « voice » mode. Checked BEFORE the other drifts, so the admin
 * event names this state instead of a generic "connectors" drift.
 */
export function tryRowsOldMode(conns: ReadonlyArray<{ id: string; mode: string }>): boolean {
  return conns.length === 1 && conns[0].id === TRY_CONNECTOR_ID && conns[0].mode === VOICE_TRY_OLD_CONNECTOR_MODE;
}

type AgentConfigRow = {
  id: string;
  instructions: string;
  greetingInstructions: string;
  primaryLanguage: string;
  agentName: string;
  voice: string;
  aiDisclosureEnabled: boolean;
  inheritAdminGlobals: boolean;
  business: unknown;
};

/** The agent_configs row as this file wrote it (its content: lib/voice-try/seed.ts). */
export function tryAgentConfigMatches(c: AgentConfigRow | undefined, seed: VoiceTrySeed = voiceTrySeed()): boolean {
  if (!c) return false;
  const a = seed.agentConfig;
  return (
    c.id === TRY_AGENT_CONFIG_ID &&
    c.instructions === a.instructions &&
    c.greetingInstructions === a.greetingInstructions &&
    c.primaryLanguage === a.primaryLanguage &&
    c.agentName === DEFAULT_AGENT_NAME &&
    c.voice === a.voice &&
    c.aiDisclosureEnabled === a.aiDisclosureEnabled &&
    c.inheritAdminGlobals === a.inheritAdminGlobals &&
    sameJson(c.business, a.business)
  );
}

/**
 * Creates the try account's three rows when missing, in ONE transaction, and
 * checks what is there. Idempotent: a second call inserts nothing (every
 * insert is ON CONFLICT DO NOTHING on a fixed id). Throws only on a database
 * error (the route answers 503); a drift is a result, never a write.
 */
export async function ensureTryAccount(): Promise<EnsureTryAccountResult> {
  // Not from memory: these rows are written. Unreadable → what the site itself is answering from.
  const read = () => readPublished().catch(() => publishedDemo.get());
  const demo = await read();
  const result = await ensureSeed(demo);
  if (result.ok) return result;
  // Another version was published while this ran: another call may already have written it. Once more, with it.
  const now = await read();
  return now?.version === demo?.version ? result : ensureSeed(now);
}

async function ensureSeed(demo: DemoPublished | null): Promise<EnsureTryAccountResult> {
  const seed = voiceTrySeed(demo?.prepared ?? null);
  let upgraded = false;
  const result = await db.transaction(async (tx): Promise<EnsureTryAccountResult> => {
    // No conflict target: ANY conflict (the fixed id, or another row already
    // holding this site + e-mail) inserts nothing, and the check below then
    // reports the drift instead of throwing.
    await tx
      .insert(users)
      .values({
        id: TRY_ACCOUNT_ID,
        email: TRY_ACCOUNT_EMAIL,
        passwordHash: TRY_ACCOUNT_PASSWORD_HASH,
        role: "user",
        displayName: TRY_ACCOUNT_DISPLAY_NAME,
        subscriptionStatus: "active",
        subscriptionPlan: "essential",
        trialEndsAt: null,
        site: "vox",
        locale: "fr",
        emailVerified: false,
        autoRenew: false,
        paidUntil: null,
        products: { base: TRY_ACCOUNT_PRODUCTS.base, addons: [] },
        companySheet: seed.companySheet,
      })
      .onConflictDoNothing();
    const [u] = await tx
      .select({
        email: users.email,
        passwordHash: users.passwordHash,
        role: users.role,
        site: users.site,
        subscriptionStatus: users.subscriptionStatus,
        trialEndsAt: users.trialEndsAt,
        paidUntil: users.paidUntil,
        emailVerified: users.emailVerified,
        autoRenew: users.autoRenew,
        products: users.products,
        companySheet: users.companySheet,
      })
      .from(users)
      .where(eq(users.id, TRY_ACCOUNT_ID))
      .limit(1);
    // Without its own users row nothing else can be written (foreign keys).
    if (!tryUserMatches(u)) return { ok: false, drift: ["users"] };

    const seeded = await tx
      .insert(agentConfigs)
      .values({
        id: TRY_AGENT_CONFIG_ID,
        userId: TRY_ACCOUNT_ID,
        agentName: DEFAULT_AGENT_NAME,
        // A readable literal payload (scripts/tests/agent-config-contract-writes.test.ts):
        // voice_config / persona_config are NOT written, so the stored contracts stay
        // NULL and are derived from these columns, as for every new row.
        instructions: seed.agentConfig.instructions,
        greetingInstructions: seed.agentConfig.greetingInstructions,
        primaryLanguage: seed.agentConfig.primaryLanguage,
        voice: seed.agentConfig.voice,
        aiDisclosureEnabled: seed.agentConfig.aiDisclosureEnabled,
        inheritAdminGlobals: seed.agentConfig.inheritAdminGlobals,
        business: seed.agentConfig.business,
      })
      .onConflictDoNothing({ target: agentConfigs.id })
      .returning({ id: agentConfigs.id });
    if (demo && seeded.length) await recordSeed(tx, contentOf(seed));
    await tx
      .insert(connectors)
      .values({
        id: TRY_CONNECTOR_ID,
        userId: TRY_ACCOUNT_ID,
        name: TRY_CONNECTOR_NAME,
        url: SAMPLE_AGENT_URL,
        mode: seed.connector.mode,
        // A connector without a secret is never served (lib/agent/session-config/inbound.ts:
        // client_agent_no_secret). The sample ignores the signature; the secret is random,
        // sealed like every connector's (lib/crypto/secret-box.ts), never shown.
        secret: sealForStorage(generateClientAgentSecret()),
        // The try's voice on the try's engine (lib/voice-try/seed.ts VOICE_TRY_VOICE / VOICE_TRY_ENGINE).
        voiceConfig: seed.connector.voiceConfig,
        enabled: true,
      })
      .onConflictDoNothing({ target: connectors.id });

    const conns = await tx
      .select({
        id: connectors.id,
        userId: connectors.userId,
        url: connectors.url,
        mode: connectors.mode,
        enabled: connectors.enabled,
        deletedAt: connectors.deletedAt,
        phoneNumberId: connectors.phoneNumberId,
        secret: connectors.secret,
        voiceConfig: connectors.voiceConfig,
      })
      .from(connectors)
      .where(and(eq(connectors.userId, TRY_ACCOUNT_ID)));
    // The OLD seed's rows (written before the try moved to the Realtime
    // engine): their own kind, alone. Nothing was written above (every
    // insert conflicted), nothing is written here.
    if (tryRowsOldMode(conns)) return { ok: false, drift: ["try_rows_old_mode"] };

    // An earlier seed of ours → today's, in place, only when BOTH rows equal it exactly (each seeded field).
    if (await upgradeEarlierSeed(tx, seed)) {
      upgraded = true;
      if (demo) await recordSeed(tx, contentOf(seed));
    }
    const [now] = await tx.select({ companySheet: users.companySheet }).from(users).where(eq(users.id, TRY_ACCOUNT_ID)).limit(1);

    const drift: TryAccountDrift[] = [];
    // The users row's identity matched above; its company sheet is checked here.
    if (!sameJson(now?.companySheet, seed.companySheet)) drift.push("users");
    const configs = await tx
      .select({
        id: agentConfigs.id,
        instructions: agentConfigs.instructions,
        greetingInstructions: agentConfigs.greetingInstructions,
        primaryLanguage: agentConfigs.primaryLanguage,
        agentName: agentConfigs.agentName,
        voice: agentConfigs.voice,
        aiDisclosureEnabled: agentConfigs.aiDisclosureEnabled,
        inheritAdminGlobals: agentConfigs.inheritAdminGlobals,
        business: agentConfigs.business,
      })
      .from(agentConfigs)
      .where(eq(agentConfigs.userId, TRY_ACCOUNT_ID));
    if (configs.length !== 1 || !tryAgentConfigMatches(configs[0], seed)) drift.push("agent_configs");
    // Exactly ONE connector: a second one (live or deleted) is a drift too.
    if (conns.length !== 1 || conns[0].id !== TRY_CONNECTOR_ID || !tryConnectorMatches(conns[0], seed)) drift.push("connectors");
    return drift.length ? { ok: false, drift } : { ok: true };
  });
  // After the commit, by the ONE call whose updates landed. Fail-open: a lost event never refuses a try.
  if (upgraded) {
    try {
      await logEvent({
        source: "web",
        level: "info",
        event: "voice_try_seed_upgraded",
        message: "Voice try: the try account's rows were on an earlier seed; upgraded to today's",
        metadata: { tables: ["users", "agent_configs"] },
      });
    } catch {
      /* the upgrade itself is committed */
    }
  }
  return result;
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Rows exactly on an EARLIER seed of ours → today's (company sheet, instructions, business: the only fields that change;
 * the connector is the same in all). Checked in code first (both rows, every seeded field), then written by
 * conditional updates, so a concurrent call that lost the race updates nothing (its WHERE no longer matches). The
 * users row first: it is the lock both callers queue on. True only for the call that wrote.
 */
async function upgradeEarlierSeed(tx: Tx, seed: VoiceTrySeed): Promise<boolean> {
  const [u] = await tx.select({ companySheet: users.companySheet }).from(users).where(eq(users.id, TRY_ACCOUNT_ID)).limit(1);
  if (!u) return false;
  const configs = await tx
    .select({
      id: agentConfigs.id,
      instructions: agentConfigs.instructions,
      greetingInstructions: agentConfigs.greetingInstructions,
      primaryLanguage: agentConfigs.primaryLanguage,
      agentName: agentConfigs.agentName,
      voice: agentConfigs.voice,
      aiDisclosureEnabled: agentConfigs.aiDisclosureEnabled,
      inheritAdminGlobals: agentConfigs.inheritAdminGlobals,
      business: agentConfigs.business,
    })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, TRY_ACCOUNT_ID));
  if (configs.length !== 1) return false;
  const prev = { companySheet: u.companySheet, instructions: configs[0].instructions, business: configs[0].business };
  const today = contentOf(seed);
  if (sameJson(prev, today)) return false; // already on today's: nothing to write
  // Every OTHER seeded field is as we wrote it, and these three together are one seed of ours.
  const asRead: VoiceTrySeed = { ...seed, agentConfig: { ...seed.agentConfig, instructions: prev.instructions, business: prev.business as VoiceTrySeed["agentConfig"]["business"] } };
  if (!tryAgentConfigMatches(configs[0], asRead) || !(await isOurSeed(tx, prev))) return false;

  const wroteUser = await tx
    .update(users)
    .set({ companySheet: seed.companySheet })
    .where(and(eq(users.id, TRY_ACCOUNT_ID), sql`${users.companySheet} = ${JSON.stringify(prev.companySheet)}::jsonb`))
    .returning({ id: users.id });
  if (!wroteUser.length) return false; // another call upgraded first
  const wroteConfig = await tx
    .update(agentConfigs)
    .set({ instructions: seed.agentConfig.instructions, business: seed.agentConfig.business })
    .where(
      and(
        eq(agentConfigs.id, TRY_AGENT_CONFIG_ID),
        eq(agentConfigs.userId, TRY_ACCOUNT_ID),
        eq(agentConfigs.instructions, prev.instructions),
        sql`${agentConfigs.business} = ${JSON.stringify(prev.business)}::jsonb`,
      ),
    )
    .returning({ id: agentConfigs.id });
  // Edited between the read and the write (we hold the users row): roll the whole transaction back, never half.
  if (!wroteConfig.length) throw new Error("voice-try: the agent config changed during the seed upgrade");
  return true;
}
