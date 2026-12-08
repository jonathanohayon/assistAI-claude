// The receptionist voice counts (agent_configs), for the ADMIN side ONLY —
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

import { sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { parseVoice, type Voice } from "@/lib/voice/contract";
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

export type VoiceCountRow = { userId: string; voice: string | null; voiceConfig: unknown };

/** The three counts from the loaded rows (pure). */
export function countVoices(rows: readonly VoiceCountRow[]): VoiceCounts {
  const nonWarm = new Set<string>();
  const noStored = new Set<string>();
  const drift = new Set<string>();
  for (const r of rows) {
    if (r.voiceConfig === null || r.voiceConfig === undefined) {
      noStored.add(r.userId);
      continue;
    }
    const v1 = storedVoiceV1(r.voiceConfig);
    if (!v1) continue;
    if (v1.style !== DEFAULT_VOICE_STYLE) nonWarm.add(r.userId);
    if (v1.voiceId !== columnVoiceId(r.voice)) drift.add(r.userId);
  }
  return { nonWarmStyle: nonWarm.size, noStoredVoice: noStored.size, voiceIdDrift: drift.size };
}

/** Reads agent_configs (three columns, one SELECT) and returns the counts only. */
export async function getVoiceCounts(): Promise<VoiceCounts> {
  const rows = (await db.execute(
    sql`SELECT user_id AS "userId", voice, voice_config AS "voiceConfig" FROM agent_configs`,
  )) as unknown as VoiceCountRow[];
  return countVoices(Array.from(rows));
}
