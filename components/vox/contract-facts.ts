// The contract facts the vox pages show, read from the code that sends the
// request (lib/tools/client-agent-help.ts, which mirrors the worker), so the
// public pages and the real request cannot drift apart. SERVER-ONLY by import
// (client-agent-help → client-agent-test uses node:crypto): only server
// components import this module.
//
// The three limits shown everywhere are the contract's, never measurements
// (launch gate 5); the copy carries their formatted text and a test pins the
// copy to these numbers.
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";
import {
  CLIENT_AGENT_REQUEST_FIELDS,
  EXAMPLE_AGENT_URL,
  EXAMPLE_CALL_ID,
  exampleRequestText,
  exampleResponseText,
  helpFacts,
  WORKER_APOLOGY_LINES,
  WORKER_HOLD_LINES,
  WORKER_STALL_MS,
  type ExampleWords,
} from "@/lib/tools/client-agent-help";

import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";

/**
 * When Tamara says the holding line if the agent has not answered yet: the
 * worker's src/stall-gate.ts:9 STALL_AFTER_MS = 1500 (used by
 * src/client-agent.ts:31), mirrored on the web as
 * lib/tools/client-agent-help.ts WORKER_STALL_MS. The test pins it to 1500.
 * The phrase's TEXT is fixed per call language (worker
 * src/agent-webhook.ts:44-46 STALL, main f347e59): it is not a setting. In
 * "lead" the line is never played (VOX_HOLD_MODES below).
 */
export const VOX_HOLD_MS = WORKER_STALL_MS;

/**
 * The holding line's words, per call language (V10: shown on /aide). Owned
 * by lib/tools/client-agent-help.ts WORKER_HOLD_LINES, the worker's mirror.
 */
export const VOX_HOLD_LINES = WORKER_HOLD_LINES;

/**
 * The words Tamara says in "voice" mode when the agent did not answer in time,
 * per call language (shown on /aide/demarrer). Owned by
 * lib/tools/client-agent-help.ts WORKER_APOLOGY_LINES, the worker's mirror.
 */
export const VOX_APOLOGY_LINES = WORKER_APOLOGY_LINES;

/**
 * The holding line plays only when Tamara lends her voice (VP 14/12, M1): in
 * "lead" the worker skips it (src/holding-line.ts:39-43, holdingLineMode
 * ("realtime") → "skip"; agent.ts:1870-1871). Published in the OpenAPI
 * document as x-tamara-hold-modes.
 */
export const VOX_HOLD_MODES = ["voice"] as const;

/**
 * The language a Hebrew-speaking caller's requests carry; any other caller
 * gets the account's primary language (worker src/caller-turn.ts:44-46
 * callerLanguageOf, the one source for lead and voice). One of the request's
 * languages (test-pinned).
 */
export const CALLER_HEBREW_LANGUAGE = "he";

/**
 * M7 (VP 14/12): the request's `language` field, in words. ONE source, read
 * by /fonctionnement's contract table (sections.tsx) AND the OpenAPI
 * document's language.description (aide/openapi.ts); a test pins both.
 */
export function voxLanguageFieldText(locale: VoxLocale): string {
  return voxT(locale)("contract.fields.language.text", { hebrew: CALLER_HEBREW_LANGUAGE });
}

export const VOX_LIMITS = {
  /** Tamara says the holding line when the agent has not answered yet. */
  holdSeconds: VOX_HOLD_MS / 1000,
  /** Response limit when Tamara only lends her voice. */
  voiceSeconds: helpFacts.voiceBudgetSeconds,
  /** Response limit when Tamara leads the conversation. */
  leadSeconds: helpFacts.budgetSeconds,
} as const;

/**
 * Whether the voice ENGINE can be chosen per agent: M3's server switch
 * (VOX_ENGINE_CHOICE=on, lib/voice/engine-choice-switch.ts, the ONE reader,
 * read at request time). Off (the default): the engine is an account setting
 * plus an admin override, and the copy may not claim a per-agent engine; on:
 * the per-agent copy (the ENGINE_CHOICE_ON_KEYS messages) replaces the
 * « one engine per account » copy. Both test-enforced, flipped together.
 */
export function voxEnginePerAgent(env: Record<string, string | undefined> = process.env): boolean {
  return voxEngineChoiceEnabled(env);
}

export const VOX_CONTRACT = {
  header: helpFacts.header,
  fields: CLIENT_AGENT_REQUEST_FIELDS,
  historyTurns: helpFacts.historyTurns,
  callIdHex: EXAMPLE_CALL_ID.length,
  okStatus: 200,
  exampleUrl: EXAMPLE_AGENT_URL,
} as const;

export function voxRequestExample(language: string, w: ExampleWords): string {
  return exampleRequestText(language, w);
}

export function voxResponseExample(w: ExampleWords): string {
  return exampleResponseText(w);
}

/** The signature check, in Node (the same steps as the help page's server). */
export function voxVerifySnippet(): string {
  const header = VOX_CONTRACT.header.toLowerCase();
  return `import { createHmac, timingSafeEqual } from "node:crypto";

// rawBody: the bytes as received, before JSON.parse
const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
const received = String(req.headers["${header}"] ?? "");
const ok = received.length === expected.length &&
  timingSafeEqual(Buffer.from(received), Buffer.from(expected));
if (!ok) return res.writeHead(401).end();`;
}
