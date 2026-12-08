// The receptionist voice (and persona) counts (agent_configs), for the ADMIN side ONLY —
// SERVER-ONLY (lib/db). READ-ONLY: one SELECT, nothing written, not even the
// voice_contract_fallback event the call path's reader logs on an unreadable
// row (storedVoiceV1 below reads like lib/voice/read.ts readStoredVoice, but
// silently). COUNTS ONLY: the account ids and voices loaded here never leave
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
import { parseVoice, type Voice } from "@/lib/voice/contract";
import { personaFromInbound, type InboundPersonaColumns } from "@/lib/persona/adapters";
import { personaToInboundColumns } from "@/lib/persona/columns";
import { parsePersona } from "@/lib/persona/contract";
import { DEFAULT_VOICE_ID, DEFAULT_VOICE_STYLE } from "@/lib/voice/public";
import { storedVersion, voiceModule } from "@/lib/voice/read";
import type { VoiceCounts } from "@/lib/admin/voice-counts-policy";

/**
 * The stored voice's v1 view exactly as readStoredVoice(raw).v1 returns it
 * (proven input by input in scripts/tests/voice-counts.test.ts), with NO
 * fallback event: a count must write nothing.
 */
export function storedVoiceV1(raw: unknown): Voice | null {
  if (raw === null || raw === undefined) return null;
  const version = storedVersion(raw);
  if (version !== 1) {
    try {
      const r = voiceModule.parseVoiceV2(raw);
      if (r.ok && version === 2) return voiceModule.toVoiceV1(r.value);
    } catch {
      // readStoredVoice falls back to today's v1 parse below.
    }
  }
  const r = parseVoice(raw);
  return r.ok ? r.value : null;
}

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
    const v1 = storedVoiceV1(r.voiceConfig);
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
        FROM agent_configs`,
  )) as unknown as VoiceCountRow[];
  return countVoices(Array.from(rows));
}
