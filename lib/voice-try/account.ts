// The vox home's real-voice try (issue #669): its ONE dedicated account.
// SERVER-ONLY (ensureTryAccount reads and writes the database; the lazy db
// import connects only on first use).
//
// A signed-out visitor has no account, and a voice session needs one (the
// worker loads the config by userId). Every try therefore runs on THIS
// account: its ONE connector is the vox sample agent (lib/sample-agent.ts) in
// VOICE mode, so the visitor hears the sample's scripted answers and nothing
// from the browser chooses an agent, a URL or a profile beyond the language.
//
// The rows are created by code, at the first mint (ensureTryAccount): no
// migration, no data step. Re-running writes nothing (INSERT ... ON CONFLICT
// DO NOTHING on fixed ids). Rows that exist but differ from what this file
// expects (someone edited them) are NEVER overwritten: the result is a drift,
// and the route refuses to mint (fails closed) until a human fixes it.
//
// INERT everywhere: ONE predicate, keyed on the FIXED id (never on the e-mail
// pattern): isTryAccount(id) in code, notTryAccount(column) in SQL. Wired into
// sign-in, the trial / billing crons, numbers, purchase, customer counts and
// lists, and admin Finance (its own line). The inventory of the wired places
// and the DB suite (scripts/tests/voice-try-db.test.ts) keep it honest.

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { agentConfigs, connectors, users } from "@/lib/db/schema";
import { sealForStorage } from "@/lib/crypto/secret-box";
import { neutralSeed } from "@/lib/neutral-seed";
import { SAMPLE_AGENT_URL } from "@/lib/sample-agent";
import { generateClientAgentSecret } from "@/lib/tools/client-agent-secret";

import { isTryAccount, TRY_ACCOUNT_ID, TRY_AGENT_CONFIG_ID, TRY_CONNECTOR_ID } from "@/lib/voice-try/ids";
import { notTryAccount } from "@/lib/voice-try/predicate";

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

/** Which table drifted (names only, never a value). */
export type TryAccountDrift = "users" | "agent_configs" | "connectors";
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
export function tryConnectorMatches(c: ConnectorRow | undefined): boolean {
  if (!c) return false;
  return (
    c.userId === TRY_ACCOUNT_ID &&
    c.url === SAMPLE_AGENT_URL &&
    c.mode === "voice" &&
    c.enabled === true &&
    c.deletedAt === null &&
    c.phoneNumberId === null &&
    typeof c.secret === "string" &&
    c.secret !== "" &&
    (c.voiceConfig === null || c.voiceConfig === undefined)
  );
}

/**
 * Creates the try account's three rows when missing, in ONE transaction, and
 * checks what is there. Idempotent: a second call inserts nothing (every
 * insert is ON CONFLICT DO NOTHING on a fixed id). Throws only on a database
 * error (the route answers 503); a drift is a result, never a write.
 */
export async function ensureTryAccount(): Promise<EnsureTryAccountResult> {
  return db.transaction(async (tx) => {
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
      })
      .from(users)
      .where(eq(users.id, TRY_ACCOUNT_ID))
      .limit(1);
    // Without its own users row nothing else can be written (foreign keys).
    if (!tryUserMatches(u)) return { ok: false, drift: ["users"] };

    const seed = neutralSeed("fr");
    await tx
      .insert(agentConfigs)
      .values({
        id: TRY_AGENT_CONFIG_ID,
        userId: TRY_ACCOUNT_ID,
        instructions: seed.instructions,
        greetingInstructions: seed.greeting,
        primaryLanguage: seed.primaryLanguage,
      })
      .onConflictDoNothing({ target: agentConfigs.id });
    await tx
      .insert(connectors)
      .values({
        id: TRY_CONNECTOR_ID,
        userId: TRY_ACCOUNT_ID,
        name: TRY_CONNECTOR_NAME,
        url: SAMPLE_AGENT_URL,
        mode: "voice",
        // A connector without a secret is never served (lib/agent/session-config/inbound.ts:
        // client_agent_no_secret). The sample ignores the signature; the secret is random,
        // sealed like every connector's (lib/crypto/secret-box.ts), never shown.
        secret: sealForStorage(generateClientAgentSecret()),
        voiceConfig: null,
        enabled: true,
      })
      .onConflictDoNothing({ target: connectors.id });

    const drift: TryAccountDrift[] = [];
    const configs = await tx.select({ id: agentConfigs.id }).from(agentConfigs).where(eq(agentConfigs.userId, TRY_ACCOUNT_ID));
    if (configs.length !== 1 || configs[0].id !== TRY_AGENT_CONFIG_ID) drift.push("agent_configs");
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
    // Exactly ONE connector: a second one (live or deleted) is a drift too.
    if (conns.length !== 1 || conns[0].id !== TRY_CONNECTOR_ID || !tryConnectorMatches(conns[0])) drift.push("connectors");
    return drift.length ? { ok: false, drift } : { ok: true };
  });
}
