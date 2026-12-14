// Tenant-safe part of the Voice brick: what the dashboard screen needs, with
// NO supplier name in code or strings (it ships in the tenant bundle — a
// test greps this file and lib/voice/samples.ts). The full contract
// (lib/voice/contract.ts: schema, engine-specific fields, presets) re-exports
// these and must not be imported by tenant code.

export type VoiceGender = "f" | "m";

/** Gender of each voice — the ONE table (lib/voice-tuning re-exports it). */
export const VOICE_GENDER: Record<string, VoiceGender> = {
  marin: "f",
  cedar: "m",
  ballad: "m",
  sage: "f",
  verse: "m",
  alloy: "m",
  shimmer: "f",
  echo: "m",
  fable: "m",
  onyx: "m",
  nova: "f",
  coral: "f",
  ash: "m",
};

export const VOICE_IDS = Object.keys(VOICE_GENDER);

// ── The same voices as a BROWSER knows them (issue #666) ────────────────
// By name SLUG (lib/voice/voice-label.ts voiceSlug), never by a supplier
// voice name: the stored forms (DEFAULT_VOICE_ID, RECOMMENDED_VOICE_IDS) are
// server-only (lib/voice/stored-defaults.ts). scripts/tests/voice-slugs.test.ts
// pins these tables to VOICE_GENDER / the catalogue.

/** The first block's voices by slug, in VOICE_IDS's order, with their gender. */
export const VOICE_SLUG_GENDER: Readonly<Record<string, VoiceGender>> = {
  liat: "f",
  noam: "m",
  adam: "m",
  shani: "f",
  hugo: "m",
  louis: "m",
  gali: "f",
  paul: "m",
  tom: "m",
  eli: "m",
  judith: "f",
  dana: "f",
  david: "m",
};
export const VOICE_SLUGS: readonly string[] = Object.keys(VOICE_SLUG_GENDER);
/** The default voice's slug (the stored default, by slug). */
export const DEFAULT_VOICE_SLUG = "liat";

// ── Pace (V9a): 5 notches ───────────────────────────────────────────────

export const VOICE_PACES = ["very_slow", "slow", "normal", "fast", "very_fast"] as const;
export type VoicePace = (typeof VOICE_PACES)[number];

/**
 * Speed factor of each pace (engines without a speed setting get the pace in
 * words). slow / normal / fast = TODAY's values (applied by the voice agent);
 * the two ends are folded in when serving (lib/voice/engine.ts).
 * The two ends are PROVISIONAL until heard: tune them here only.
 */
export const PACE_SPEED: Record<VoicePace, number> = { very_slow: 0.8, slow: 0.9, normal: 1, fast: 1.15, very_fast: 1.3 };

// ── Styles ──────────────────────────────────────────────────────────────

export const VOICE_STYLES = ["warm", "professional", "dynamic", "calm"] as const;
export type VoiceStyle = (typeof VOICE_STYLES)[number];
/** "warm" = today's behaviour, exactly. */
export const DEFAULT_VOICE_STYLE: VoiceStyle = "warm";
/** Tenants can't pick a style until V6 is tuned and heard by Jonathan. Admins can. */
export const STYLE_SELECTOR_TENANT_VISIBLE = false;

// ── Samples (V7) ────────────────────────────────────────────────────────

/** Recommended voices, 3 female + 3 male, interleaved (the picker), by slug (the stored list: lib/voice/stored-defaults.ts). */
export const RECOMMENDED_VOICE_SLUGS = ["liat", "noam", "dana", "adam", "shani", "david"] as const;
export const SAMPLE_LANGUAGES = ["fr", "he", "en"] as const;
export type SampleLanguage = (typeof SAMPLE_LANGUAGES)[number];
