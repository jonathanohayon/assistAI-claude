// The style switch, pure part: which gated style controls (warmth / emotion)
// are OPENED to tenants, per engine. Import-free (types only), so the admin
// form can read the constants without pulling the database into a client
// bundle. The server side (read per request, the unreadable alert, the admin
// flip) is lib/voice/style-opened.ts.

// The web's ONE import of tamara-voice (type-only, erased at build): every
// other file takes OpenedStyles from here (scripts/tests/tamara-voice-dependency.test.ts).
import type { OpenedStyles, StyleEngine, StyleKey } from "tamara-voice/ui-core/voice-style";

export type { OpenedStyles };

/** The engines a switch exists for, in canonical order. */
export const STYLE_OPENED_ENGINES = ["openai", "gemini", "xai"] as const satisfies readonly StyleEngine[];
/** The gated style settings (speed is never gated), in canonical order. */
export const STYLE_OPENED_KEYS = ["warmth", "emotion"] as const satisfies readonly StyleKey[];

export type StyleOpenedEngine = (typeof STYLE_OPENED_ENGINES)[number];
export type StyleOpenedKey = (typeof STYLE_OPENED_KEYS)[number];

/** The audit event written by every admin flip (admin-only: the `voice_style_` prefix). */
export const STYLE_OPENED_EVENT = "voice_style_opened_changed";

export function isStyleOpenedEngine(v: unknown): v is StyleOpenedEngine {
  return typeof v === "string" && (STYLE_OPENED_ENGINES as readonly string[]).includes(v);
}

export function isStyleOpenedKey(v: unknown): v is StyleOpenedKey {
  return typeof v === "string" && (STYLE_OPENED_KEYS as readonly string[]).includes(v);
}

/**
 * The stored set, normalised: ONLY known engines × gated keys, deduped, in
 * canonical order; an engine with nothing opened is omitted. Unknown engines
 * and unknown keys are dropped. THROWS when the value cannot be a set at all
 * (not a plain object, or a known engine whose value is not a list): the
 * caller treats that as an unreadable setting (fail-closed, nothing opened).
 */
export function normalizeStyleOpened(data: unknown): OpenedStyles {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("style opened: not an object");
  }
  const src = data as Record<string, unknown>;
  const out: OpenedStyles = {};
  for (const engine of STYLE_OPENED_ENGINES) {
    if (!Object.prototype.hasOwnProperty.call(src, engine)) continue;
    const list = src[engine];
    if (!Array.isArray(list)) throw new Error(`style opened: ${engine} is not a list`);
    const keys = STYLE_OPENED_KEYS.filter((k) => list.includes(k));
    if (keys.length > 0) out[engine] = keys;
  }
  return out;
}

/** True when `key` is opened for `engine` in a normalised set. */
export function isStyleOpened(opened: OpenedStyles, engine: StyleOpenedEngine, key: StyleOpenedKey): boolean {
  return (opened[engine] ?? []).includes(key);
}

/** The set with one (engine, key) opened or closed, normalised. */
export function withStyleOpened(
  opened: OpenedStyles,
  engine: StyleOpenedEngine,
  key: StyleOpenedKey,
  open: boolean,
): OpenedStyles {
  const current = new Set<string>(opened[engine] ?? []);
  if (open) current.add(key);
  else current.delete(key);
  return normalizeStyleOpened({ ...opened, [engine]: [...current] });
}

export type StyleFlipInput = { engine: StyleOpenedEngine; key: StyleOpenedKey; open: boolean };

/**
 * The admin route's body `{ engine, key, open }`, validated against the same
 * engines / keys as the normaliser. Anything else → the offending fields.
 */
export function parseStyleFlip(body: unknown): { ok: true; value: StyleFlipInput } | { ok: false; fields: string[] } {
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const fields: string[] = [];
  if (!isStyleOpenedEngine(b.engine)) fields.push("engine");
  if (!isStyleOpenedKey(b.key)) fields.push("key");
  if (typeof b.open !== "boolean") fields.push("open");
  for (const k of Object.keys(b)) if (!["engine", "key", "open"].includes(k)) fields.push(k);
  if (fields.length > 0) return { ok: false, fields };
  return { ok: true, value: { engine: b.engine as StyleOpenedEngine, key: b.key as StyleOpenedKey, open: b.open as boolean } };
}

/** The last flip of one (engine, key), as the admin page shows it. */
export type StyleOpenedLastFlip = {
  /** ISO instant of the flip. */
  at: string;
  adminId: string | null;
  /** The admin's e-mail when the account still exists. */
  adminEmail: string | null;
  to: "open" | "closed";
};

/** `${engine}:${key}` → its last flip, or null when never flipped. */
export type StyleOpenedLastFlips = Record<string, StyleOpenedLastFlip | null>;

export function styleFlipSlot(engine: StyleOpenedEngine, key: StyleOpenedKey): string {
  return `${engine}:${key}`;
}
