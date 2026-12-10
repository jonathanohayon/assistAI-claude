// The reception speed table of #640 (scripts/tests/opener-speed-matches-call.test.ts),
// shared so other suites REUSE it instead of copying it (the « Écouter »
// preview rate: scripts/tests/listen-preview-rate.test.ts). Mock data only.
//   - row(): a receptionist agent_configs row (legacy columns + an optional
//     stored v1 voice with a style);
//   - workerSpeed(): the speed the LIVE OpenAI call speaks: the payload the web
//     builds (inboundCallVoice -> toEngineSettings -> withCallLanguageHint,
//     JSON round trip) read by tamara-voice's own mapOpenAI;
//   - openerSpeedCases(): the 46 cases (5 paces x (3 styles x 2 bases with the
//     switch on + 3 bases with it off) + professional slow 1.2).

import assert from "node:assert/strict";

import { mapOpenAI, resolveVoiceProfile } from "tamara-voice/engine";

import { DEFAULT_ENGINE_LANGUAGES } from "../../../lib/engine-languages";
import type { EngineForCall } from "../../../lib/engine-override";
import { fromInboundColumns } from "../../../lib/voice/adapters";
import type { Voice } from "../../../lib/voice/contract";
import { toEngineSettings, withCallLanguageHint } from "../../../lib/voice/engine";
import { inboundCallVoice, inboundTodayModel, type InboundCallConfig } from "../../../lib/voice/inbound-call-voice";

export const UID = "00000000-0000-4000-8000-00000000f501";
export const NO_OVERRIDE: EngineForCall = { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" };

export type Row = InboundCallConfig & { id: string; userId: string; voice: string; model: string; voiceConfig: unknown };
export type Pace = "very_slow" | "slow" | "normal" | "fast" | "very_fast";
export const PACES: Pace[] = ["very_slow", "slow", "normal", "fast", "very_fast"];

export function row(speed: number, pace: Pace, style: Voice["style"] | null): Row {
  const r: Row = {
    id: "00000000-0000-4000-8000-00000000f5a1",
    userId: UID,
    voice: "marin",
    model: "gpt-realtime-2",
    speed,
    realtimeProvider: null,
    voiceProfile: { pace },
    noiseReductionLevel: 8,
    primaryLanguage: "fr",
    voiceConfig: null,
  };
  if (style) r.voiceConfig = JSON.parse(JSON.stringify({ ...fromInboundColumns(r), style }));
  return r;
}

export function withEnv<T>(env: Record<string, string | undefined>, fn: () => T): T {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    prev[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(prev)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}
export const OFF = { RECEPTION_STORED_VOICE: undefined };
export const ON = { RECEPTION_STORED_VOICE: "on" };

/** The worker side: the receptionist payload the web builds, read by tamara-voice's own mapOpenAI. */
export function workerSpeed(r: Row): number {
  const voice = inboundCallVoice({ config: r, connectorVoice: null, decision: NO_OVERRIDE, languages: DEFAULT_ENGINE_LANGUAGES }).voice;
  const engine = toEngineSettings(voice, { defaultModel: inboundTodayModel(r), stored: null });
  const payload = JSON.parse(JSON.stringify(withCallLanguageHint(engine, { language: "fr", fromAgent: false })));
  assert.equal(payload.realtimeProvider, "openai");
  return mapOpenAI(resolveVoiceProfile(payload.voiceProfile), { model: payload.model, speed: payload.speed, primaryLanguage: "fr", webhookMode: false }).speed;
}

export type OpenerSpeedCase = { label: string; env: Record<string, string | undefined>; r: Row; pace: Pace; style: Voice["style"] | null; on: boolean };

/** The 46 cases (pace x style x base, switch on; + the switch-off column cases; + professional). */
export function openerSpeedCases(): OpenerSpeedCase[] {
  const cases: OpenerSpeedCase[] = [];
  for (const pace of PACES) {
    for (const style of ["warm", "calm", "dynamic"] as const) {
      for (const base of [1, 1.2]) cases.push({ label: `on ${style} ${pace} ${base}`, env: ON, r: row(base, pace, style), pace, style, on: true });
    }
    // Switch off: the columns' speed and pace (a stored non-warm style is ignored off).
    for (const base of [0.9, 1, 1.2]) {
      const style = base === 1.2 ? "calm" : null;
      cases.push({ label: `off ${pace} ${base}`, env: OFF, r: row(base, pace, style), pace, style, on: false });
    }
  }
  // The professional style too (not in the 30).
  cases.push({ label: "on professional slow 1.2", env: ON, r: row(1.2, "slow", "professional"), pace: "slow", style: "professional", on: true });
  return cases;
}
