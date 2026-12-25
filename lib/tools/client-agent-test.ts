// "Ask your agent" (T5) — the screen's TEST: one mock question to the
// customer's agent in the ONE contract shape, the same request the worker
// sends (worker src/client-agent.ts): POST JSON
//   { call_id, turn_id, language, question, caller_said, history }
// signed with X-Tamara-Signature = HMAC-SHA256 hex of the raw body when a
// secret is set. The connector MODE's budget (lib/tools/client-agent-budgets.ts:
// lead 2.5 s, voice 2 s, the worker's own). SERVER-ONLY (node:crypto, safeFetch).
//
// The answer says ONLY { ok: true, ms, mode, budgetMs } or
// { ok: false, reason, ms?, mode, budgetMs } — never the remote body, its
// headers or the address it resolved to. `ms` = the agent's own elapsed time,
// absent when nothing was measured (no url, a refused address).

import { createHash, createHmac, randomBytes } from "node:crypto";

import { CLIENT_AGENT_BUDGET_MS, clientAgentBudgetMode, clientAgentBudgetMs, type ClientAgentBudgetMode } from "@/lib/tools/client-agent-budgets";
import { safeFetch, SafeUrlError, type SafeFetchInit, type SafeFetchOptions, type SafeResponse } from "@/lib/net/safe-url";

/** The LEAD budget (the worker's tool call). Per mode: client-agent-budgets.ts. */
export const CLIENT_AGENT_TEST_BUDGET_MS = CLIENT_AGENT_BUDGET_MS.lead;
/** A test answer is one short sentence: anything bigger is refused. */
export const CLIENT_AGENT_TEST_MAX_BYTES = 64 * 1024;
/** The signature header (the worker's name). The help page shows it. */
export const CLIENT_AGENT_SIGNATURE_HEADER = "X-Tamara-Signature";
export const CLIENT_AGENT_USER_AGENT = "Tamara-Voice/1.0";
/**
 * The test question, in the account's language (the agent speaks fr / en / he:
 * the same three as primaryLanguage). Any other value asks the French one.
 */
export const CLIENT_AGENT_TEST_QUESTIONS = {
  fr: "Quels sont vos horaires d'ouverture ?",
  en: "What are your opening hours?",
  he: "מה שעות הפתיחה שלכם?",
} as const;

export function clientAgentTestQuestion(language: string): string {
  return Object.hasOwn(CLIENT_AGENT_TEST_QUESTIONS, language)
    ? CLIENT_AGENT_TEST_QUESTIONS[language as keyof typeof CLIENT_AGENT_TEST_QUESTIONS]
    : CLIENT_AGENT_TEST_QUESTIONS.fr;
}

export type ClientAgentTestReason =
  /** No url stored or posted. */
  | "no_agent_url"
  /** Any refused address (scheme, port, name, IP, DNS): ONE code, no detail. */
  | "blocked_address"
  | "timeout"
  /** Not a 2xx (redirects included: they are never followed). */
  | "http_status"
  /** 2xx but no non-empty `answer` (or `reply`) string in a JSON body. */
  | "bad_shape"
  | "too_large"
  | "network";

/** The public test's shape (unchanged): { ok, ms } | { ok, reason }. */
export type ClientAgentTestResult = { ok: true; ms: number } | { ok: false; reason: ClientAgentTestReason };

/**
 * The connector test's shape: the public one plus the mode it was timed for,
 * that mode's budget, and the measured time on a failure too when one exists.
 */
export type ConnectorAgentTestResult =
  | { ok: true; ms: number; mode: ClientAgentBudgetMode; budgetMs: number }
  | { ok: false; reason: ClientAgentTestReason; ms?: number; mode: ClientAgentBudgetMode; budgetMs: number };

/** `status` = the HTTP status of an "http_status" failure (absent on a redirect): server side only, see diagnoseClientAgent. */
type ProbeResult = { ok: true; ms: number } | { ok: false; reason: ClientAgentTestReason; ms?: number; status?: number };

export type TestFetch = (url: string, init: SafeFetchInit, opts: SafeFetchOptions) => Promise<SafeResponse>;

/**
 * A random id in the same format as the worker's real call ids: 16 lowercase
 * hex chars (worker src/session-context.ts callIdFromRoomName = sha256(room
 * name).slice(0, 16), the same value as calls.call_id). One format means a
 * customer's agent never has to handle a test id differently.
 */
export function testCallId(): string {
  return createHash("sha256").update(randomBytes(16)).digest("hex").slice(0, 16);
}

export function clientAgentTestBody(language: string, callId = testCallId(), question = clientAgentTestQuestion(language)): string {
  return JSON.stringify({
    call_id: callId,
    turn_id: 0,
    language,
    question,
    caller_said: "",
    history: [],
  });
}

/**
 * The PUBLIC test (vox site, /api/public/agent-test): the same question, but
 * LABELLED so the visitor's agent (and anyone reading its logs) can tell it
 * apart from a real call: `"test": true` and a call id prefixed "test_".
 * Never signed (the visitor has no Tamara secret), its own User-Agent.
 */
export const PUBLIC_AGENT_TEST_USER_AGENT = "Tamara-Voice/1.0 (test)";
export const PUBLIC_AGENT_TEST_CALL_ID_PREFIX = "test_";

export function publicAgentTestBody(language: string, callId = `${PUBLIC_AGENT_TEST_CALL_ID_PREFIX}${testCallId()}`): string {
  return JSON.stringify({
    call_id: callId,
    turn_id: 0,
    language,
    question: clientAgentTestQuestion(language),
    caller_said: "",
    history: [],
    test: true,
  });
}

export function signBody(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

/**
 * The field a call speaks, in both roles (worker src/client-agent.ts
 * askClientAgent), or null when there is none. `answer` is the contract field;
 * `reply` (the previous contract) is accepted for one release (decision (a)),
 * like the worker.
 */
export function spokenAnswer(body: Buffer): string | null {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as { answer?: unknown; reply?: unknown };
    const raw = typeof parsed?.answer === "string" ? parsed.answer : parsed?.reply;
    return typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : null;
  } catch {
    return null;
  }
}

export const hasAnswer = (body: Buffer): boolean => spokenAnswer(body) !== null;

type TestArgs = {
  url: string;
  secret: string | null;
  language: string;
  mode?: string | null;
  /** Another question than the general one (lib/connectors/test-exchange.ts demoTestQuestion). */
  question?: string;
};
type TestDeps = {
  fetch?: TestFetch;
  now?: () => number;
  /** Given the spoken field of a PASSED test, apart from the result, which never carries it. */
  onAnswer?: (answer: string) => void;
};

/**
 * `mode`: the connector's mode, which sets the budget (voice 2 s, lead 2.5 s:
 * the worker's own, so a pass here is an answer in time on a call). Absent =
 * lead.
 */
export async function runClientAgentTest(
  args: TestArgs,
  deps: TestDeps = {},
): Promise<ConnectorAgentTestResult> {
  const r = await diagnoseClientAgent(args, deps);
  if (r.ok) return r;
  // Its shape is unchanged: the screen never gets the status.
  const { status: _status, ...rest } = r;
  void _status;
  return rest;
}

/**
 * The same signed test, for the SERVER only (lib/connectors/agent-alert-deps.ts):
 * a refusal also carries the HTTP status, which tells « access refused » from
 * « an error on their side ».
 */
export async function diagnoseClientAgent(
  args: TestArgs,
  deps: TestDeps = {},
): Promise<ConnectorAgentTestResult & { status?: number }> {
  const mode = clientAgentBudgetMode(args.mode);
  const budgetMs = clientAgentBudgetMs(mode);
  if (!args.url) return { ok: false, reason: "no_agent_url", mode, budgetMs };
  const body = clientAgentTestBody(args.language, undefined, args.question);
  const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": CLIENT_AGENT_USER_AGENT };
  if (args.secret) headers[CLIENT_AGENT_SIGNATURE_HEADER] = signBody(body, args.secret);
  return { ...(await probeAgent(args.url, headers, body, budgetMs, deps)), mode, budgetMs };
}

/**
 * The public (vox) test: the labelled body (publicAgentTestBody), unsigned,
 * User-Agent "Tamara-Voice/1.0 (test)", no cookie. Same budget, size cap and
 * answer check as the connector test; the same { ok, ms } | { ok, reason }.
 */
export async function runPublicAgentTest(
  args: { url: string; language: string },
  deps: { fetch?: TestFetch; now?: () => number } = {},
): Promise<ClientAgentTestResult> {
  if (!args.url) return { ok: false, reason: "no_agent_url" };
  const headers: Record<string, string> = { "Content-Type": "application/json", "User-Agent": PUBLIC_AGENT_TEST_USER_AGENT };
  const r = await probeAgent(args.url, headers, publicAgentTestBody(args.language), CLIENT_AGENT_TEST_BUDGET_MS, deps);
  // Its shape is unchanged: no `ms` on a failure.
  return r.ok ? r : { ok: false, reason: r.reason };
}

async function probeAgent(
  url: string,
  headers: Record<string, string>,
  body: string,
  budgetMs: number,
  deps: TestDeps,
): Promise<ProbeResult> {
  const now = deps.now ?? Date.now;
  const startedAt = now();
  let res: SafeResponse;
  try {
    res = await (deps.fetch ?? safeFetch)(url, { method: "POST", headers, body }, {
      timeoutMs: budgetMs,
      maxBytes: CLIENT_AGENT_TEST_MAX_BYTES,
    });
  } catch (e) {
    const code = e instanceof SafeUrlError ? e.code : "network";
    // A refused address never reached the agent: nothing measured.
    if (code !== "timeout" && code !== "too_large" && code !== "network" && code !== "redirect") return { ok: false, reason: "blocked_address" };
    const ms = elapsed(now, startedAt);
    if (code === "redirect") return { ok: false, reason: "http_status", ms };
    return { ok: false, reason: code, ms };
  }
  const ms = elapsed(now, startedAt);
  if (res.status < 200 || res.status >= 300) return { ok: false, reason: "http_status", ms, status: res.status };
  const answer = spokenAnswer(res.body);
  if (answer === null) return { ok: false, reason: "bad_shape", ms };
  deps.onAnswer?.(answer);
  return { ok: true, ms };
}

function elapsed(now: () => number, startedAt: number): number {
  return Math.max(0, Math.round(now() - startedAt));
}
