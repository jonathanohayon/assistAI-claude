// V7: the measured response times of the customer space ("Appels"), as the
// pages draw them. Pure: no DB, no env, no React. CUSTOMER SPACE ONLY: the
// VP keeps measured figures inside /compte until she has measured against
// recordings, so only the compte/ tree may import this module (source test
// in scripts/tests/vox-calls.test.ts; no public vox page, no components/vox
// file).
//
// The rules (tamaraVP, V7):
//   - the HEADLINE is replyMs (end of caller speech → first audio of the
//     customer agent's REAL answer, a waiting phrase never counts);
//   - every figure AS MEASURED, ROUNDED UP to the next 0.01 s with integer
//     math (1361 ms → 1,37 s; 1360 → 1,36 s), FR comma / EN dot, seconds
//     only, and ALWAYS shown with its method string (the shared constants,
//     never retyped);
//   - null → "non mesuré", never 0 or a placeholder;
//   - everything comes from the server's summary, never recomputed from
//     turns[] (the list stops at 50 turns);
//   - each count is shown only when > 0; turnsWithoutAgent follows the
//     CALL's own mode (lead / null → neutral, voice → red);
//     callerTurnsDiscarded only in the detail, neutral;
//   - first sound only on heldWithFiller turns, and as the call's p50 / max
//     over measuredFirstSoundTurns, never as the headline.
import type { VoxLocale } from "@/components/vox/locales";
import {
  AGENT_METHOD,
  AGENT_METHOD_FR,
  FIRST_SOUND_METHOD,
  FIRST_SOUND_METHOD_FR,
  REPLY_METHOD,
  REPLY_METHOD_FR,
  type CallResponseSummary,
  type CallResponseTimes,
} from "@/lib/calls/turn-metrics-shared";

/** The method strings shown with each figure, per locale: the shared constants, as is. */
export const CALL_METHODS = {
  fr: { reply: REPLY_METHOD_FR, agent: AGENT_METHOD_FR, firstSound: FIRST_SOUND_METHOD_FR },
  en: { reply: REPLY_METHOD, agent: AGENT_METHOD, firstSound: FIRST_SOUND_METHOD },
} as const satisfies Record<VoxLocale, { reply: string; agent: string; firstSound: string }>;

export function callMethods(locale: VoxLocale) {
  return CALL_METHODS[locale];
}

/**
 * Milliseconds → hundredths of a second, ROUNDED UP (ceil), integer math
 * only: 0 → 0, 1 → 1, 10 → 1, 11 → 2, 1360 → 136, 1361 → 137. null for
 * anything that is not a non-negative safe integer (shown "non mesuré").
 */
export function roundUpCentiseconds(ms: unknown): number | null {
  if (typeof ms !== "number" || !Number.isSafeInteger(ms) || ms < 0) return null;
  const up = ms + 9;
  return (up - (up % 10)) / 10;
}

/** A figure as the page writes it: "1,37 s" (fr) / "1.37 s" (en); null when not measured. */
export function formatSeconds(ms: number | null | undefined, locale: VoxLocale): string | null {
  const cs = roundUpCentiseconds(ms);
  if (cs === null) return null;
  const whole = (cs - (cs % 100)) / 100;
  const hundredths = String(cs % 100).padStart(2, "0");
  return `${whole}${locale === "fr" ? "," : "."}${hundredths}\u00a0s`;
}

export type NoteKey = "failed" | "unmeasured" | "withoutAgentLead" | "withoutAgentVoice" | "discarded" | "timedOut";
export type CallNote = { key: NoteKey; n: number; tone: "red" | "neutral" };

type NoteCounts = Pick<CallResponseSummary, "mode" | "agentFailedTurns" | "unmeasuredReplyTurns" | "turnsWithoutAgent">;

/** turnsWithoutAgent's label: the CALL's own mode; voice → red, lead or unknown (null) → neutral. */
export function withoutAgentNote(mode: CallResponseSummary["mode"], n: number): CallNote | null {
  if (!(n > 0)) return null;
  return mode === "voice" ? { key: "withoutAgentVoice", n, tone: "red" } : { key: "withoutAgentLead", n, tone: "neutral" };
}

/**
 * The count lines beside p50 / max, each only when > 0, in this order:
 * failures (red), turns without the agent (by the call's mode), unmeasured
 * (neutral). `discarded` = callerTurnsDiscarded, DETAIL ONLY (neutral, last).
 */
export function callNotes(s: NoteCounts, discarded?: number): CallNote[] {
  const out: CallNote[] = [];
  if (s.agentFailedTurns > 0) out.push({ key: "failed", n: s.agentFailedTurns, tone: "red" });
  const without = withoutAgentNote(s.mode, s.turnsWithoutAgent);
  if (without?.tone === "red") out.push(without);
  if (s.unmeasuredReplyTurns > 0) out.push({ key: "unmeasured", n: s.unmeasuredReplyTurns, tone: "neutral" });
  if (without?.tone === "neutral") out.push(without);
  if (discarded !== undefined && discarded > 0) out.push({ key: "discarded", n: discarded, tone: "neutral" });
  return out;
}

/**
 * One p50 / max pair as measured, with its count and its method. The p50 is
 * ALWAYS drawn with its count beside it; at 0 measured turns neither p50 nor
 * max is drawn, only "aucun tour mesuré ({total} tours)".
 */
export type FigurePair = {
  p50: string | null;
  max: string | null;
  measured: number;
  total: number | null;
  method: string;
};

/** A list row's figures: null summary → null (the row says "non mesuré"). */
export type ListFigures = { reply: FigurePair; notes: CallNote[] } | null;

export function listFigures(s: CallResponseSummary | null, locale: VoxLocale): ListFigures {
  if (!s) return null;
  return {
    reply: {
      p50: formatSeconds(s.p50ReplyMs, locale),
      max: formatSeconds(s.maxReplyMs, locale),
      measured: s.measuredReplyTurns,
      total: s.totalTurns,
      method: CALL_METHODS[locale].reply,
    },
    // callerTurnsDiscarded is not in the list row (detail only).
    notes: callNotes(s),
  };
}

export type TurnView = {
  n: number;
  reply: string | null;
  agent: string | null;
  timedOut: boolean;
  retried: boolean;
  /** Only on a heldWithFiller turn with a figure: "première parole à {x}". */
  firstSound: string | null;
};

export type DetailFigures = {
  reply: FigurePair;
  /**
   * timedOut: agentTimedOutTurns (shown when > 0). ONE red signal per fact:
   * when a listed turn already carries the red "délai dépassé" pill, this
   * line is neutral; red only when no timed-out turn is listed (beyond 50).
   */
  agent: FigurePair & { timedOut: CallNote | null };
  /** Only when measuredFirstSoundTurns > 0: p50 / max over those turns only. */
  firstSound: FigurePair | null;
  notes: CallNote[];
  turns: TurnView[];
  /** The list stops at 50: { shown, total } when it is shorter than the call. */
  truncated: { shown: number; total: number } | null;
};

export function detailFigures(rt: CallResponseTimes | null, locale: VoxLocale): DetailFigures | null {
  if (!rt) return null;
  return {
    reply: {
      p50: formatSeconds(rt.p50ReplyMs, locale),
      max: formatSeconds(rt.maxReplyMs, locale),
      measured: rt.measuredReplyTurns,
      total: rt.totalTurns,
      method: CALL_METHODS[locale].reply,
    },
    agent: {
      p50: formatSeconds(rt.p50AgentMs, locale),
      max: formatSeconds(rt.maxAgentMs, locale),
      measured: rt.measuredAgentTurns,
      total: rt.totalTurns,
      method: CALL_METHODS[locale].agent,
      timedOut:
        rt.agentTimedOutTurns > 0
          ? { key: "timedOut", n: rt.agentTimedOutTurns, tone: rt.turns.some((t) => t.agentTimedOut === true) ? "neutral" : "red" }
          : null,
    },
    firstSound:
      rt.measuredFirstSoundTurns > 0
        ? {
            p50: formatSeconds(rt.p50FirstSoundMs, locale),
            max: formatSeconds(rt.maxFirstSoundMs, locale),
            measured: rt.measuredFirstSoundTurns,
            total: null,
            method: CALL_METHODS[locale].firstSound,
          }
        : null,
    notes: callNotes(rt, rt.callerTurnsDiscarded),
    turns: rt.turns.map((t, i) => ({
      n: i + 1,
      reply: formatSeconds(t.replyMs, locale),
      agent: formatSeconds(t.agentMs, locale),
      timedOut: t.agentTimedOut === true,
      retried: t.agentRetried === true,
      firstSound: t.heldWithFiller === true ? formatSeconds(t.firstSoundMs, locale) : null,
    })),
    truncated: rt.turns.length < rt.totalTurns ? { shown: rt.turns.length, total: rt.totalTurns } : null,
  };
}

/** A call's length as m:ss (null when unknown: never 0). */
export function formatDuration(seconds: number | null): string | null {
  if (seconds === null || !Number.isSafeInteger(seconds) || seconds <= 0) return null;
  const s = seconds % 60;
  return `${(seconds - s) / 60}:${String(s).padStart(2, "0")}`;
}
