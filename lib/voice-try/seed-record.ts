// Which seeds WE wrote on the voice try's account while a demo text was published (lib/demo-agent): one fingerprint
// per seed, in app_settings, no content. The account's rows may be updated to the current seed only when they are
// exactly one of ours; the stored history holds the last 10 versions only, and a later change of the seed's own
// sentences would make even those unrecognisable. SERVER-ONLY.
import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";
import { z } from "zod";

import { parseRow } from "@/lib/demo-agent/contract";
import { DEMO_KEYS, readHistory, type Tx } from "@/lib/demo-agent/store";
import { canonicalJson, voiceTryPreviousSeed, voiceTrySeed } from "@/lib/voice-try/seed";

/** The seeded fields that change from one business to the next. */
export type SeedContent = { companySheet: unknown; instructions: string; business: unknown };

export const contentOf = (s: ReturnType<typeof voiceTrySeed>): SeedContent => ({ companySheet: s.companySheet, instructions: s.agentConfig.instructions, business: s.agentConfig.business });
export const seedFingerprint = (c: SeedContent): string =>
  createHash("sha256").update(canonicalJson({ companySheet: c.companySheet, instructions: c.instructions, business: c.business }), "utf8").digest("hex");

const recordSchema = z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(1000);

async function recorded(tx: Tx): Promise<string[]> {
  const r = await tx.execute(sql`SELECT value FROM app_settings WHERE key = ${DEMO_KEYS.trySeeds}`);
  const [row] = (Array.isArray(r) ? r : (r as unknown as { rows: unknown[] }).rows) as { value: string }[];
  return parseRow(recordSchema, row?.value) ?? [];
}

/** Remembers that this seed was written by us (same transaction as the write; the try's users row is the lock). */
export async function recordSeed(tx: Tx, c: SeedContent): Promise<void> {
  const print = seedFingerprint(c);
  const list = await recorded(tx);
  if (list.includes(print)) return;
  const value = JSON.stringify([print, ...list].slice(0, 1000));
  await tx.execute(sql`INSERT INTO app_settings (key, value, updated_at) VALUES (${DEMO_KEYS.trySeeds}, ${value}, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`);
}

/** These rows are EXACTLY a seed of ours: today's coffee shop, the salon before it, or a version we published. */
export async function isOurSeed(tx: Tx, c: SeedContent): Promise<boolean> {
  const print = seedFingerprint(c);
  if (print === seedFingerprint(contentOf(voiceTrySeed())) || print === seedFingerprint(voiceTryPreviousSeed())) return true;
  if ((await recorded(tx)).includes(print)) return true;
  return (await readHistory(tx)).some((v) => print === seedFingerprint(contentOf(voiceTrySeed(v.prepared))));
}
