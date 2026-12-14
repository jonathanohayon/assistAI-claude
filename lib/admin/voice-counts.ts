// The receptionist voice (and persona) counts (agent_configs), for the ADMIN side ONLY —
// SERVER-ONLY (lib/db). READ-ONLY: one SELECT, nothing written, not even the
// voice_contract_fallback event the call path's reader logs on an unreadable
// row: the voices are read with lib/voice/read.ts readStoredVoiceCore (the
// reader's pure core; readStoredVoice = the core + the event). COUNTS ONLY: the account ids and voices loaded here never leave
// this function.
//
// Semantics (per account = DISTINCT agent_configs.user_id):
//   nonWarmStyle  — voice_config reads (as the call reads it: v1 → `style`,
//                   v2 → its v1 view, i.e. `sampleStyle`) with a style that is
//                   not "warm". An unreadable stored voice (e.g. a v1 row with
//                   no style) has no style: not counted.
//   noStoredVoice — voice_config IS NULL.
//   voiceIdDrift  — the stored voice reads, and its voiceId differs from the
//                   `voice` column with the call's defaulting ('' → the
//                   default voice id, lib/voice/adapters.ts fromInboundColumns).
//   personaDrift  — "stored and different": persona_config reads (parsePersona,
//                   as currentInboundPersona does) and the legacy columns it
//                   would write (personaToInboundColumns: agentName,
//                   primaryLanguage, greetingInstructions, aiDisclosureEnabled,
//                   aiDisclosureText) differ from the columns as the reader
//                   reads them (personaFromInbound's defaulting, projected the
//                   same way). A NULL or unreadable persona_config is counted
//                   NOWHERE (the reader then derives the persona from the
//                   columns: nothing can differ). Fields with no column
//                   (languages, an "auto" greeting's kept text) are not compared.

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { engineLanguagesFromStored, rowsDroppingDefaultLanguages } from "@/lib/engine-languages";
import { getSetting, SETTING_KEYS } from "@/lib/settings";
import { LEGACY_DEFAULT_OPENAI_MODEL } from "@/lib/openai-latest-model";
import { retiringOpenaiModelIds } from "@/lib/openai-retiring-models";
import { personaFromInbound, type InboundPersonaColumns } from "@/lib/persona/adapters";
import { personaToInboundColumns } from "@/lib/persona/columns";
import { parsePersona } from "@/lib/persona/contract";
import { DEFAULT_VOICE_STYLE } from "@/lib/voice/public";
import { DEFAULT_VOICE_ID } from "@/lib/voice/stored-defaults";
import { readStoredVoiceCore } from "@/lib/voice/read";
import { CONFIG_FALLBACKS_WINDOW_DAYS, type LanguageRowsValue, type VoiceCounts } from "@/lib/admin/voice-counts-policy";
import { notTryAccount } from "@/lib/voice-try/predicate";

/** The voice id the call uses from the column ('' / NULL → the default). */
export function columnVoiceId(voice: string | null): string {
  return voice || DEFAULT_VOICE_ID;
}

/** The stored persona differs from the legacy columns it mirrors (false when NULL / unreadable). */
export function personaDiffers(personaConfig: unknown, row: InboundPersonaColumns): boolean {
  if (personaConfig === null || personaConfig === undefined) return false;
  const stored = parsePersona(personaConfig);
  if (!stored.ok) return false;
  const want = personaToInboundColumns(stored.value);
  const have = personaToInboundColumns(personaFromInbound(row));
  return (Object.keys(want) as Array<keyof typeof want>).some((k) => want[k] !== have[k]);
}

export type VoiceCountRow = InboundPersonaColumns & {
  userId: string;
  voice: string | null;
  voiceConfig: unknown;
  personaConfig: unknown;
};

/** The three counts from the loaded rows (pure). */
export function countVoices(rows: readonly VoiceCountRow[]): VoiceCounts {
  const nonWarm = new Set<string>();
  const noStored = new Set<string>();
  const drift = new Set<string>();
  const persona = new Set<string>();
  for (const r of rows) {
    if (personaDiffers(r.personaConfig, r)) persona.add(r.userId);
    if (r.voiceConfig === null || r.voiceConfig === undefined) {
      noStored.add(r.userId);
      continue;
    }
    // The pure core of the call path's reader: no fallback event (a count writes nothing).
    const v1 = readStoredVoiceCore(r.voiceConfig).read.v1;
    if (!v1) continue;
    if (v1.style !== DEFAULT_VOICE_STYLE) nonWarm.add(r.userId);
    if (v1.voiceId !== columnVoiceId(r.voice)) drift.add(r.userId);
  }
  return { nonWarmStyle: nonWarm.size, noStoredVoice: noStored.size, voiceIdDrift: drift.size, personaDrift: persona.size };
}

/** Reads agent_configs (the compared columns only, one SELECT) and returns the counts only. */
export async function getVoiceCounts(): Promise<VoiceCounts> {
  const rows = (await db.execute(
    sql`SELECT user_id AS "userId", voice, voice_config AS "voiceConfig", persona_config AS "personaConfig",
               agent_name AS "agentName", primary_language AS "primaryLanguage",
               greeting_instructions AS "greetingInstructions",
               ai_disclosure_enabled AS "aiDisclosureEnabled", ai_disclosure_text AS "aiDisclosureText"
        FROM agent_configs
        WHERE ${notTryAccount(sql`user_id`)}`,
  )) as unknown as VoiceCountRow[];
  return countVoices(Array.from(rows));
}

/**
 * The ids counted by countRetiringModelAccounts: the retiring list
 * (lib/openai-retiring-models.ts) WITHOUT the default marker. A stored
 * "gpt-realtime-2" (LEGACY_DEFAULT_OPENAI_MODEL, the column default) means
 * "OpenAI's default": it is resolved to the latest offered model before any
 * call (lib/openai-latest-model.ts) and never sent, so it is not counted.
 */
export function countedRetiringModelIds(): string[] {
  return retiringOpenaiModelIds().filter((id) => id !== LEGACY_DEFAULT_OPENAI_MODEL);
}

/**
 * Accounts (DISTINCT agent_configs.user_id) whose stored `model` is LITERALLY
 * an id of countedRetiringModelIds (exact match: an explicit choice a call
 * would send as is). One SELECT, read-only, a count only.
 */
export async function countRetiringModelAccounts(): Promise<number> {
  const ids = countedRetiringModelIds();
  if (ids.length === 0) return 0;
  const rows = (await db.execute(
    sql`SELECT count(DISTINCT user_id)::int AS n FROM agent_configs
        WHERE model IN (${sql.join(ids.map((id) => sql`${id}`), sql`, `)}) AND ${notTryAccount(sql`user_id`)}`,
  )) as unknown as Array<{ n: number }>;
  return Number(Array.from(rows)[0]?.n ?? 0);
}

/**
 * The `config_fallback_used` events (the worker could not use the web config:
 * inbound calls ran on the neutral fallback, outbound calls were dropped) in
 * the CONFIG_FALLBACKS_WINDOW_DAYS days up to `now`. One SELECT, read-only, a
 * count only. `now` is a parameter so tests pin the instant.
 */
export async function countConfigFallbacks(now: Date = new Date()): Promise<number> {
  const since = new Date(now.getTime() - CONFIG_FALLBACKS_WINDOW_DAYS * 24 * 3600_000);
  const rows = (await db.execute(
    sql`SELECT count(*)::int AS n FROM events
        WHERE event = 'config_fallback_used'
          AND created_at >= ${since.toISOString()} AND created_at <= ${now.toISOString()}`,
  )) as unknown as Array<{ n: number }>;
  return Number(Array.from(rows)[0]?.n ?? 0);
}

/**
 * The engine language table's rows that drop a default language
 * (lib/engine-languages.ts rowsDroppingDefaultLanguages): { state: "ok", n }
 * for the table in force (none stored → the defaults → 0), or
 * { state: "invalid" } when the stored table fails the strict parse (the
 * defaults are in force; never reported as a 0). Read-only: one setting read,
 * through the pure parser, without the call path's alert.
 */
export async function languageRowsDroppingDefault(): Promise<LanguageRowsValue> {
  const r = engineLanguagesFromStored(await getSetting(SETTING_KEYS.ENGINE_LANGUAGES));
  if (r.source === "invalid") return { state: "invalid" };
  return { state: "ok", n: rowsDroppingDefaultLanguages(r.languages) };
}
