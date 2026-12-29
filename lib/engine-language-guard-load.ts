// ENGINE × LANGUAGE guard on the CALL PATH, server side. SERVER-ONLY (the
// engine-languages table read). The decision is the pure languageGuard
// (lib/engine-language-guard.ts); this module reads the table, remaps the
// served voice onto the fallback engine and raises the admin alert.
//
// EVERY call path that picks an engine runs its final served voice through
// guardCallLanguageSafely, after the engine override decision
// (decideEngineSafely) and before toEngineSettings:
//   inbound  lib/agent/session-config/inbound.ts   phone / web (LiveTest) / call_me / connector numbers
//   sales    lib/agent/session-config/campaign.ts  campaigns
//            lib/agent/session-config/outbound-test.ts  outbound test calls
//            lib/cc-voice-try/config.ts  the call-center demo's voice try (no account, no override)
// (a source guard in scripts/tests/engine-language-guard.test.ts lists them).
//
// FAIL-OPEN (an optional guard must never fail a call): any throw inside the
// guard (the table read, the remap, the alert) → today's voice untouched,
// i.e. today's bytes, plus ONE deduplicated admin alert per product family
// per day. The engine speaking the language → nothing changes, nothing alerts.

import type { CallPath } from "@/lib/engine-override";
import type { DecideDeps, EngineAlert } from "@/lib/engine-override-load";
import type { LanguageGuard } from "@/lib/engine-language-guard";
import { languageGuardedVoice, servedOn } from "@/lib/engine-language-voice";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import type { EngineLanguages } from "@/lib/engine-languages";
import type { Voice } from "@/lib/voice/contract";
import type { LanguageFallbackTarget } from "@/lib/voice/language-fallback-voice";

const DAY_MS = 24 * 60 * 60 * 1000;

/** The alert ledger key of a language fallback: ONE alert per account per day (every path). */
export function engineLanguageFallbackAlertKey(userId: string): string {
  return `engine_language_fallback:${userId}`;
}

/** The alert ledger key of a failed guard: one alert per product family per day. */
export function engineLanguageGuardFailedAlertKey(family: "reception" | "sales"): string {
  return `engine_language_guard_failed:${family}`;
}

const familyOf = (path: CallPath): "reception" | "sales" => (path === "inbound" ? "reception" : "sales");

/** The class of a thrown value, never its message (it may carry data). */
function errorClass(e: unknown): string {
  if (e instanceof Error) return e.constructor?.name || "Error";
  return typeof e;
}

export type CallLanguageGuardInput = {
  path: CallPath;
  userId: string;
  /** The voice the handler is about to serve (after the engine override). */
  voice: Voice;
  /** The call's language (inbound: primaryLanguage || "fr"; sales: the agent's || "fr"). */
  language: string;
  /** The OpenAI model this call serves on OpenAI (inbound: the account's model; sales: the env model). */
  openaiModel: string;
  alert: EngineAlert;
  /** Only `languages` is read (tests inject failures there). */
  deps?: DecideDeps;
  /** The served voice on the fallback engine (receptionist / connector mapping). */
  remap: (fb: LanguageFallbackTarget) => Voice;
  /**
   * Set when the engine that can't speak the language is a CONNECTOR's
   * admin-pinned one (not the account's): the alert then names the connector.
   * `name` is read only when the alert fires (null → the connector's id).
   */
  pinnedConnector?: { id: string; name: () => Promise<string | null> };
};

export type CallLanguageResult = {
  voice: Voice;
  guard: LanguageGuard | { kind: "failed" };
  /**
   * The engine × language table the guard read (voice v2: the prompt's
   * language block names the served engine's languages from it). Absent when
   * the guard failed (the caller then uses the defaults).
   */
  languages?: EngineLanguages;
};

/**
 * The alert body: WHERE the engine came from. The account's engine → today's
 * text; a connector's admin-pinned engine → the connector named.
 */
export function languageAlertBody(
  input: Pick<CallLanguageGuardInput, "path" | "userId" | "language">,
  g: Exclude<LanguageGuard, { kind: "speaks" }>,
  connector?: { name: string },
): string {
  const w = g.ignored.wanted;
  if (connector) {
    const outcome =
      g.kind === "fallback"
        ? `its calls run on ${g.engine} ${g.model} instead.`
        : `no engine of the fallback order speaks it: its calls keep ${w.engine} until this is fixed.`;
    return `The connector ${connector.name} of account ${input.userId} is pinned to ${w.engine} ${w.model}, which does not speak its language (${input.language}); ${outcome}`;
  }
  const outcome =
    g.kind === "fallback"
      ? `Its ${input.path} calls run on ${g.engine} ${g.model} instead until this is fixed.`
      : `No engine of the fallback order speaks it: its ${input.path} calls keep ${w.engine} until this is fixed.`;
  return `The engine ${w.engine} ${w.model} of account ${input.userId} does not speak its language (${input.language}). ${outcome}`;
}

// Non-fatal: if alerting throws, the guard's result stands.
async function alertLanguage(input: CallLanguageGuardInput, g: Exclude<LanguageGuard, { kind: "speaks" }>) {
  try {
    const pc = input.pinnedConnector;
    const connector = pc ? { name: (await pc.name().catch(() => null)) || pc.id } : undefined;
    await input.alert({
      key: engineLanguageFallbackAlertKey(input.userId),
      subject: connector ? "Connector engine does not speak the account language" : "Engine does not speak the account language",
      body: languageAlertBody(input, g, connector),
      dedupMs: DAY_MS,
      severity: "warning",
    });
  } catch (e) {
    console.warn(`[engine-language] fallback alert failed (${errorClass(e)}); guard unchanged`);
  }
}

/** The guard itself (may throw): call only through guardCallLanguageSafely. */
export async function guardCallLanguage(input: CallLanguageGuardInput): Promise<CallLanguageResult> {
  const languages = await (input.deps?.languages ?? (() => getEngineLanguages()))();
  // The pure core, shared with the voice picker (lib/voice/inbound-call-voice.ts).
  // The remap runs before the alert: a remap that throws alerts once (failed).
  const { voice, guard: g } = languageGuardedVoice({ ...input, languages });
  if (g.kind === "speaks") return { voice, guard: g, languages };
  console.warn(
    `[engine-language] ${input.path} ${input.userId}: ${g.ignored.wanted.engine} does not speak ${input.language}; ${g.kind === "fallback" ? `fallback ${g.engine}` : "no fallback, today's engine kept"}`,
  );
  await alertLanguage(input, g);
  return { voice, guard: g, languages };
}

/**
 * The ONLY way a call path runs the guard: FAIL-OPEN. A throw anywhere inside
 * → today's voice (the handler serves today's bytes) + ONE deduplicated
 * admin alert per product family per day; the alert's own failure is
 * swallowed. Logs the error class only.
 */
export async function guardCallLanguageSafely(input: CallLanguageGuardInput): Promise<CallLanguageResult> {
  try {
    return await guardCallLanguage(input);
  } catch (e) {
    const family = familyOf(input.path);
    const cls = errorClass(e);
    console.warn(`[engine-language] guard failed on ${input.path} (${cls}); serving today's engine`);
    try {
      await input.alert({
        key: engineLanguageGuardFailedAlertKey(family),
        subject: "Engine language guard failed",
        body: `The engine language guard threw (${cls}) on a ${input.path} call. Calls of product ${family} keep their current engine until this is fixed.`,
        dedupMs: DAY_MS,
        severity: "warning",
      });
    } catch (alertErr) {
      console.warn(`[engine-language] guard-failed alert failed (${errorClass(alertErr)})`);
    }
    // Today's engine; its model by the SERVED engine as on every inbound call (servedOn never throws).
    return { voice: servedOn(input.path, input.voice), guard: { kind: "failed" } };
  }
}
