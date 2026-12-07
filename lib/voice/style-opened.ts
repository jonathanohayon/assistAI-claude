// The style switch, server side — SERVER-ONLY (lib/db). Which gated style
// controls (warmth / emotion) are OPENED to tenants, per engine: app_settings
// "voice_style_opened_v1" = { "<engine>": ["warmth", "emotion"] }, flipped
// from /admin (PUT /api/admin/voice-style-opened) WITHOUT a release. The pure
// part (engines, keys, normaliser) is lib/voice/style-opened-policy.ts.
//
// THE ONE SOURCE: every server caller of styleControls / editScale /
// visibleControls (tamara-voice/ui-core) passes getStyleOpened(), read PER
// REQUEST (never cached in memory: a flip reaches the next request without a
// restart).
//
// FAIL-CLOSED: absent → {} (nothing opened); corrupt JSON, a normaliser throw
// or a database error → {}. Closing only HIDES controls: nothing here ever
// touches a stored voice.
//
// THE UNREADABLE ALERT is STATE-BASED, the pattern of the provider-refused
// alert (lib/provider-refused-alert.ts, #570). One state row in app_settings,
// `voice_style_opened_unreadable_state` = { unreadableSince, lastAlertAt,
// lastReminderDay }, so it SURVIVES A WEB RESTART:
// - readable → unreadable (no state): ONE critical « voice style switch
//   unreadable », the state is stored (a pending « readable again » not yet
//   delivered is dropped: the news is now this);
// - unreadable → unreadable (every request): nothing on the UTC day of the
//   last alert / reminder; on a NEW UTC day ONE critical « still unreadable »
//   reminder;
// - unreadable → readable: the state is cleared at once and ONE info
//   « readable again » goes out; in quiet hours (23:00–07:00 Israel) it is
//   DEFERRED as a pending row `voice_style_opened_readable_pending`, delivered
//   by the first monitor tick outside them (deliverStyleOpenedPendingRecovery,
//   lib/monitoring.ts).
// Every send goes through the alert ledger (lib/alerts.ts): the transition and
// the recovery keep a UTC-hour key (flapping inside one hour = one of each),
// the reminder a UTC-day key, so concurrent requests can't double a send.
// A database error is NOT an unreadable setting (no alert: the database has
// its own monitoring); a state write failure is logged; nothing ever throws.

import { eq, inArray, sql } from "drizzle-orm";
import type { OpenedStyles } from "./style-opened-policy";

import { alertAdmins } from "@/lib/alerts";
import { db } from "@/lib/db";
import { appSettings, events, users } from "@/lib/db/schema";
import { eventForStorage } from "@/lib/event-pii";
import { isQuietHours } from "@/lib/monitoring-rules";
import { SETTING_KEYS } from "@/lib/settings";

import {
  STYLE_OPENED_ENGINES,
  STYLE_OPENED_EVENT,
  STYLE_OPENED_KEYS,
  isStyleOpened,
  isStyleOpenedEngine,
  isStyleOpenedKey,
  normalizeStyleOpened,
  styleFlipSlot,
  withStyleOpened,
  type StyleFlipInput,
  type StyleOpenedLastFlips,
} from "./style-opened-policy";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The app_settings row holding the unreadable state (absent = readable). */
export const STYLE_OPENED_STATE_KEY = "voice_style_opened_unreadable_state";
/** The app_settings row holding a « readable again » deferred by quiet hours. */
export const STYLE_OPENED_PENDING_KEY = "voice_style_opened_readable_pending";

/** The stored setting resolved: readable (the normalised set) or unreadable. */
export function resolveStyleOpened(raw: string | null): { ok: true; opened: OpenedStyles } | { ok: false } {
  if (raw == null) return { ok: true, opened: {} };
  try {
    return { ok: true, opened: normalizeStyleOpened(JSON.parse(raw) as unknown) };
  } catch {
    return { ok: false };
  }
}

export type StyleOpenedUnreadableState = {
  /** When a request first found the setting unreadable (epoch ms). */
  unreadableSince: number;
  /** The last unreadable alert or reminder (epoch ms). */
  lastAlertAt: number;
  /** The UTC day (YYYY-MM-DD) of the last reminder, null before the first. */
  lastReminderDay: string | null;
};

/** A stored value that isn't a valid state counts as no state (an alert, then a rewrite). */
export function parseUnreadableState(raw: string | null): StyleOpenedUnreadableState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object") return null;
    const { unreadableSince, lastAlertAt, lastReminderDay } = v;
    if (typeof unreadableSince !== "number" || !Number.isFinite(unreadableSince)) return null;
    if (typeof lastAlertAt !== "number" || !Number.isFinite(lastAlertAt)) return null;
    return { unreadableSince, lastAlertAt, lastReminderDay: typeof lastReminderDay === "string" ? lastReminderDay : null };
  } catch {
    return null;
  }
}

export type StyleOpenedPending = { recoveredAt: number; unreadableSince: number | null };

export function parsePendingRecovery(raw: string | null): StyleOpenedPending | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    if (!v || typeof v !== "object" || typeof v.recoveredAt !== "number" || !Number.isFinite(v.recoveredAt)) return null;
    return {
      recoveredAt: v.recoveredAt,
      unreadableSince:
        typeof v.unreadableSince === "number" && Number.isFinite(v.unreadableSince) ? v.unreadableSince : null,
    };
  } catch {
    return null;
  }
}

/** One app_settings row as a tiny store, injectable so unit tests run without a database. */
export type RowStore<T> = {
  read: () => Promise<T | null>;
  write: (value: T) => Promise<void>;
  clear: () => Promise<void>;
};

async function upsertSetting(key: string, value: string): Promise<void> {
  await db
    .insert(appSettings)
    .values({ key, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
}

function dbRowStore<T>(key: string, parse: (raw: string | null) => T | null): RowStore<T> {
  return {
    async read() {
      const [row] = await db.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).limit(1);
      return parse(row?.value ?? null);
    },
    async write(value) {
      await upsertSetting(key, JSON.stringify(value));
    },
    async clear() {
      await db.delete(appSettings).where(eq(appSettings.key, key));
    },
  };
}

export const dbUnreadableStateStore = dbRowStore(STYLE_OPENED_STATE_KEY, parseUnreadableState);
export const dbPendingRecoveryStore = dbRowStore(STYLE_OPENED_PENDING_KEY, parsePendingRecovery);

/** The setting and the unreadable state in ONE query (the per-request read). */
async function dbReadRows(): Promise<{ setting: string | null; state: string | null }> {
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings)
    .where(inArray(appSettings.key, [SETTING_KEYS.STYLE_OPENED, STYLE_OPENED_STATE_KEY]));
  const get = (k: string) => rows.find((r) => r.key === k)?.value ?? null;
  return { setting: get(SETTING_KEYS.STYLE_OPENED), state: get(STYLE_OPENED_STATE_KEY) };
}

export type StyleOpenedDeps = {
  read: () => Promise<{ setting: string | null; state: string | null }>;
  alert: typeof alertAdmins;
  now: () => number;
  store: RowStore<StyleOpenedUnreadableState>;
  pending: RowStore<StyleOpenedPending>;
};

const defaultDeps: StyleOpenedDeps = {
  read: dbReadRows,
  alert: alertAdmins,
  now: Date.now,
  store: dbUnreadableStateStore,
  pending: dbPendingRecoveryStore,
};

function utcDay(t: number): string {
  return new Date(t).toISOString().slice(0, 10);
}

function utcHour(t: number): string {
  return new Date(t).toISOString().slice(0, 13);
}

function sinceText(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

const FIX = `Fix it from /admin (« Styles ouverts aux clients »: any flip rewrites a valid value) or correct app_settings.${SETTING_KEYS.STYLE_OPENED}.`;

function unreadableAlert(now: number): Parameters<typeof alertAdmins>[0] {
  return {
    key: `voice_style_opened_unreadable:${utcHour(now)}`,
    subject: "voice style switch unreadable",
    body: [
      `setting: app_settings.${SETTING_KEYS.STYLE_OPENED}`,
      "",
      "The stored value is not a valid set: warmth / emotion are CLOSED to every tenant on every engine until it is fixed (stored voices are untouched).",
      FIX,
    ].join("\n"),
    dedupMs: HOUR_MS,
    severity: "critical",
  };
}

function reminderAlert(state: StyleOpenedUnreadableState, now: number): Parameters<typeof alertAdmins>[0] {
  return {
    key: `voice_style_opened_unreadable_reminder:${utcDay(now)}`,
    subject: `voice style switch still unreadable since ${sinceText(state.unreadableSince)}`,
    body: [
      `setting: app_settings.${SETTING_KEYS.STYLE_OPENED}`,
      `unreadable since: ${sinceText(state.unreadableSince)}`,
      "",
      "Daily reminder: warmth / emotion are still CLOSED to every tenant on every engine.",
      FIX,
    ].join("\n"),
    dedupMs: DAY_MS,
    severity: "critical",
  };
}

function readableAgainAlert(unreadableSince: number | null, recoveredAt: number, now: number) {
  return {
    key: `voice_style_opened_readable_again:${utcHour(now)}`,
    subject: "voice style switch readable again",
    body: [
      `setting: app_settings.${SETTING_KEYS.STYLE_OPENED}`,
      ...(unreadableSince !== null ? [`unreadable since: ${sinceText(unreadableSince)}`] : []),
      `readable again at: ${sinceText(recoveredAt)}`,
      "",
      "The opened styles are served again as stored.",
    ].join("\n"),
    dedupMs: HOUR_MS,
    severity: "info" as const,
  };
}

function logError(what: string, e: unknown) {
  console.error(`[voice_style_opened] ${what}:`, (e as Error)?.message ?? String(e));
}

async function onUnreadable(state: StyleOpenedUnreadableState | null, d: StyleOpenedDeps): Promise<void> {
  const now = d.now();
  const save = async (next: StyleOpenedUnreadableState) => {
    try {
      await d.store.write(next);
    } catch (e) {
      logError("state write failed", e);
    }
  };
  if (!state) {
    try {
      await d.pending.clear();
    } catch (e) {
      logError("pending clear failed", e);
    }
    await d.alert(unreadableAlert(now));
    await save({ unreadableSince: now, lastAlertAt: now, lastReminderDay: null });
    return;
  }
  const today = utcDay(now);
  if (today === utcDay(state.lastAlertAt) || today === state.lastReminderDay) return;
  await d.alert(reminderAlert(state, now));
  await save({ ...state, lastAlertAt: now, lastReminderDay: today });
}

async function onReadable(state: StyleOpenedUnreadableState | null, d: StyleOpenedDeps): Promise<void> {
  try {
    await d.store.clear();
  } catch (e) {
    logError("state clear failed", e);
  }
  // A state row that isn't a valid state: cleared quietly (nothing to announce).
  if (!state) return;
  const now = d.now();
  if (isQuietHours(new Date(now))) {
    try {
      await d.pending.write({ recoveredAt: now, unreadableSince: state.unreadableSince });
    } catch (e) {
      logError("pending write failed", e);
    }
    return;
  }
  await d.alert(readableAgainAlert(state.unreadableSince, now, now));
}

/**
 * The style controls opened to tenants, per engine, read NOW from the
 * database (per request). Every server caller of styleControls / editScale /
 * visibleControls passes getStyleOpened(). Fail-closed: absent, unreadable or
 * a database error → {} (nothing opened). Runs the unreadable state machine
 * (see the header); never throws.
 */
export async function getStyleOpened(deps: Partial<StyleOpenedDeps> = {}): Promise<OpenedStyles> {
  const d = { ...defaultDeps, ...deps };
  let rows: { setting: string | null; state: string | null };
  try {
    rows = await d.read();
  } catch (e) {
    logError("read failed (serving nothing opened)", e);
    return {};
  }
  const r = resolveStyleOpened(rows.setting);
  try {
    if (!r.ok) await onUnreadable(parseUnreadableState(rows.state), d);
    else if (rows.state !== null) await onReadable(parseUnreadableState(rows.state), d);
  } catch (e) {
    logError("alert state failed", e);
  }
  return r.ok ? r.opened : {};
}

/**
 * Monitor tick (every 5 min): outside quiet hours, delivers a deferred
 * « readable again » once, then clears its pending row. Returns how many went
 * out (0 or 1); never throws.
 */
export async function deliverStyleOpenedPendingRecovery(
  now: number,
  deps: Partial<Pick<StyleOpenedDeps, "alert" | "pending">> = {},
): Promise<number> {
  const d = { alert: defaultDeps.alert, pending: defaultDeps.pending, ...deps };
  if (isQuietHours(new Date(now))) return 0;
  try {
    const p = await d.pending.read();
    if (!p) return 0;
    // Cleared first: a failed send is not retried every 5 min.
    await d.pending.clear();
    return (await d.alert(readableAgainAlert(p.unreadableSince, p.recoveredAt, now))) ? 1 : 0;
  } catch (e) {
    logError("pending delivery failed", e);
    return 0;
  }
}

/** /admin + the route: "open" / "closed", the event's from / to values. */
export type StyleOpenedState = "open" | "closed";

export type StyleFlipResult = {
  changed: boolean;
  from: StyleOpenedState;
  to: StyleOpenedState;
  opened: OpenedStyles;
};

/** Any fixed bigint for pg_advisory_xact_lock ("vsopen" in ASCII): two flips never interleave. */
const FLIP_LOCK_KEY = 0x76736f70656e;

/**
 * One admin flip: sets (engine, key) open / closed. In ONE transaction (two
 * concurrent flips serialised): reads the stored set (unreadable → {}),
 * writes the normalised set and ONE admin-only `voice_style_opened_changed`
 * event { engine, key, from, to, adminId }. Unchanged → nothing written.
 * Writes ONLY app_settings and events: never a stored voice.
 */
export async function flipStyleOpened(input: StyleFlipInput, adminId: string): Promise<StyleFlipResult> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${FLIP_LOCK_KEY})`);
    const [row] = await tx
      .select({ value: appSettings.value })
      .from(appSettings)
      .where(eq(appSettings.key, SETTING_KEYS.STYLE_OPENED))
      .limit(1);
    const r = resolveStyleOpened(row?.value ?? null);
    const current = r.ok ? r.opened : {};
    const from: StyleOpenedState = isStyleOpened(current, input.engine, input.key) ? "open" : "closed";
    const to: StyleOpenedState = input.open ? "open" : "closed";
    // An unreadable row is rewritten by any flip, even one that changes nothing.
    if (from === to && r.ok) return { changed: false, from, to, opened: current };
    const next = withStyleOpened(current, input.engine, input.key, input.open);
    const value = JSON.stringify(next);
    await tx
      .insert(appSettings)
      .values({ key: SETTING_KEYS.STYLE_OPENED, value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
    if (from !== to) {
      const stored = eventForStorage({
        message: `Admin ${adminId} ${to === "open" ? "opened" : "closed"} ${input.key} on ${input.engine} for tenants`,
        metadata: { engine: input.engine, key: input.key, from, to, adminId },
      });
      await tx.insert(events).values({
        level: "info",
        source: "web",
        event: STYLE_OPENED_EVENT,
        message: stored.message,
        userId: adminId,
        metadata: stored.metadata,
      });
    }
    return { changed: from !== to, from, to, opened: next };
  });
}

/**
 * The last flip of every (engine, key), from the latest
 * `voice_style_opened_changed` event of each; null = never flipped.
 */
export async function getStyleOpenedLastFlips(): Promise<StyleOpenedLastFlips> {
  const out: StyleOpenedLastFlips = {};
  for (const e of STYLE_OPENED_ENGINES) for (const k of STYLE_OPENED_KEYS) out[styleFlipSlot(e, k)] = null;
  const rows = await db
    .selectDistinctOn([sql`${events.metadata}->>'engine'`, sql`${events.metadata}->>'key'`], {
      engine: sql<string>`${events.metadata}->>'engine'`,
      key: sql<string>`${events.metadata}->>'key'`,
      to: sql<string>`${events.metadata}->>'to'`,
      adminId: sql<string | null>`${events.metadata}->>'adminId'`,
      at: events.createdAt,
      adminEmail: users.email,
    })
    .from(events)
    .leftJoin(users, eq(users.id, events.userId))
    .where(eq(events.event, STYLE_OPENED_EVENT))
    .orderBy(sql`${events.metadata}->>'engine'`, sql`${events.metadata}->>'key'`, sql`${events.createdAt} DESC`);
  for (const r of rows) {
    if (!isStyleOpenedEngine(r.engine) || !isStyleOpenedKey(r.key)) continue;
    out[styleFlipSlot(r.engine, r.key)] = {
      at: new Date(r.at).toISOString(),
      adminId: r.adminId ?? null,
      adminEmail: r.adminEmail ?? null,
      to: r.to === "open" ? "open" : "closed",
    };
  }
  return out;
}
