// The demo agent's storage: app_settings rows, no migration. SERVER-ONLY.
//   demo_agent_draft_v1      { text, savedAt, rev }            what the admin is writing
//   demo_agent_published_v1  { text, prepared, at, version }   what the site answers from
//   demo_agent_history_v1    the last 10 published versions, newest first, the current one included
//   demo_agent_pending_v1    the last prepares (1 h), waiting to be published
//   demo_agent_spend_v1      the daily ceiling (lib/demo-agent/spend.ts)
//   demo_agent_try_seeds_v1  fingerprints of what we wrote on the voice try's account (lib/voice-try/account.ts)
// Every row is parsed strictly on write and on read; an invalid one throws, it is never half used.
// Every change runs in one transaction under one advisory lock, with a check of the draft's `rev`.
import { createHash, randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import type { z } from "zod";

import { db } from "@/lib/db";
import { appSettings } from "@/lib/db/schema";
import {
  DEMO_HISTORY_MAX,
  DEMO_PREPARED_TTL_MS,
  draftSchema,
  historySchema,
  parseRow,
  pendingSchema,
  publishedSchema,
  type DemoPending,
  type DemoPrepared,
  type DemoPublished,
} from "@/lib/demo-agent/contract";
import { coffeeText } from "@/lib/demo-agent/coffee-text";

export const DEMO_KEYS = {
  draft: "demo_agent_draft_v1",
  published: "demo_agent_published_v1",
  history: "demo_agent_history_v1",
  pending: "demo_agent_pending_v1",
  trySeeds: "demo_agent_try_seeds_v1",
} as const;

/** pg_advisory_xact_lock key of every change ("demoag" in ASCII). */
const LOCK_KEY = 0x64656d6f6167;

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Reader = Pick<Tx, "select">;

async function read<T>(q: Reader, key: string, schema: z.ZodType<T>): Promise<T | null> {
  const [row] = await q.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).limit(1);
  return parseRow(schema, row?.value);
}
async function write<T>(tx: Tx, key: string, schema: z.ZodType<T>, value: T): Promise<void> {
  const v = JSON.stringify(schema.parse(value));
  await tx.insert(appSettings).values({ key, value: v, updatedAt: new Date() }).onConflictDoUpdate({ target: appSettings.key, set: { value: v, updatedAt: new Date() } });
}
const change = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${LOCK_KEY}::bigint)`);
    return fn(tx);
  });

const textHash = (t: string) => createHash("sha256").update(t, "utf8").digest("hex");

export type EffectiveDraft = { text: string; savedAt: string | null; rev: number };
/** The draft, or the coffee shop's text while nothing was ever saved (rev 0). */
async function draftOf(q: Reader): Promise<EffectiveDraft> {
  return (await read(q, DEMO_KEYS.draft, draftSchema)) ?? { text: coffeeText(), savedAt: null, rev: 0 };
}

export const readPublished = (q: Reader = db): Promise<DemoPublished | null> => read(q, DEMO_KEYS.published, publishedSchema);
export const readHistory = async (q: Reader = db): Promise<DemoPublished[]> => (await read(q, DEMO_KEYS.history, historySchema)) ?? [];
/** The version « back » would restore: the last one published before the current one. */
const previousOf = (published: DemoPublished | null, history: DemoPublished[]) => (published ? (history.find((h) => h.version < published.version) ?? null) : null);

export type DemoState = { draft: EffectiveDraft; published: DemoPublished | null; previous: DemoPublished | null; changed: boolean };
export async function readState(): Promise<DemoState> {
  // One snapshot: a publish in progress is seen whole or not at all.
  return db.transaction(
    async (tx) => {
      const draft = await draftOf(tx);
      const published = await readPublished(tx);
      return { draft, published, previous: previousOf(published, await readHistory(tx)), changed: draft.text !== (published?.text ?? coffeeText()) };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
export const readDraft = (): Promise<EffectiveDraft> => draftOf(db);

type Conflict = { ok: false; error: "draft_changed" };
const CONFLICT: Conflict = { ok: false, error: "draft_changed" };

export function saveDraft(text: string, rev: number, now = new Date()): Promise<{ ok: true; savedAt: string; rev: number } | Conflict> {
  return change(async (tx) => {
    const d = await draftOf(tx);
    if (d.rev !== rev) return CONFLICT;
    // The same text again: nothing to write, and a prepare in progress stays good.
    if (d.savedAt && d.text === text) return { ok: true, savedAt: d.savedAt, rev: d.rev };
    const next = { text, savedAt: now.toISOString(), rev: d.rev + 1 };
    await write(tx, DEMO_KEYS.draft, draftSchema, next);
    return { ok: true, savedAt: next.savedAt, rev: next.rev };
  });
}

const live = (list: DemoPending[] | null, now: Date) => (list ?? []).filter((p) => now.getTime() - Date.parse(p.at) < DEMO_PREPARED_TTL_MS);

/** Keeps what a prepare of (`rev`, `text`) returned, for an hour. The draft changed meanwhile → nothing is kept. */
export function savePending(input: { rev: number; text: string; prepared: DemoPrepared }, now = new Date()): Promise<{ ok: true; id: string } | Conflict> {
  return change(async (tx) => {
    const d = await draftOf(tx);
    if (d.rev !== input.rev || d.text !== input.text) return CONFLICT;
    const id = randomUUID();
    const kept = live(await read(tx, DEMO_KEYS.pending, pendingSchema), now).slice(0, 4);
    await write(tx, DEMO_KEYS.pending, pendingSchema, [{ id, rev: input.rev, textHash: textHash(input.text), prepared: input.prepared, at: now.toISOString() }, ...kept]);
    return { ok: true, id };
  });
}

async function putPublished(tx: Tx, current: DemoPublished | null, next: Omit<DemoPublished, "version">): Promise<void> {
  const history = await readHistory(tx);
  // Never a version number already used, even if the published row was removed by hand.
  const version = Math.max(current?.version ?? 0, ...history.map((h) => h.version)) + 1;
  const v: DemoPublished = { ...next, version };
  await write(tx, DEMO_KEYS.published, publishedSchema, v);
  await write(tx, DEMO_KEYS.history, historySchema, [v, ...history].slice(0, DEMO_HISTORY_MAX));
}

/** Publishes exactly what that prepare returned, with the draft it was made from. Twice the same = once. */
export function publish(preparedId: string, now = new Date()): Promise<{ ok: true; at: string } | Conflict | { ok: false; error: "prepare_expired" }> {
  return change(async (tx) => {
    const current = await readPublished(tx);
    if (current?.preparedId === preparedId) return { ok: true, at: current.at };
    const p = live(await read(tx, DEMO_KEYS.pending, pendingSchema), now).find((x) => x.id === preparedId);
    if (!p) return { ok: false, error: "prepare_expired" };
    const d = await draftOf(tx);
    if (d.rev !== p.rev || textHash(d.text) !== p.textHash) return CONFLICT;
    const at = now.toISOString();
    await putPublished(tx, current, { text: d.text, prepared: p.prepared, at, preparedId });
    return { ok: true, at };
  });
}

/**
 * The previous version again, as a NEW version, and its text back in the draft. The one just left becomes the
 * previous one: nothing published is lost, and « back » twice returns to where one was. No previous version (the
 * screen was out of date) → draft_changed.
 */
export function goBack(rev: number, now = new Date()): Promise<{ ok: true; at: string } | Conflict> {
  return change(async (tx) => {
    const d = await draftOf(tx);
    const current = await readPublished(tx);
    const previous = previousOf(current, await readHistory(tx));
    if (d.rev !== rev || !previous) return CONFLICT;
    const at = now.toISOString();
    await putPublished(tx, current, { text: previous.text, prepared: previous.prepared, at });
    await write(tx, DEMO_KEYS.draft, draftSchema, { text: previous.text, savedAt: at, rev: d.rev + 1 });
    return { ok: true, at };
  });
}
