// The requests behind ONE connector's settings (B4 routes), headless and
// client-safe: type imports only, `fetchImpl` injected so the tests record
// what is sent. Every route is an EXISTING one; nothing here is new on the
// server, and every one of them sits behind CONNECTORS_WRITE (the server
// answers 404 connectors_write_off when it is closed for the session):
//   patch  → PATCH  /api/dashboard/connectors/[id]   { name?, avatar?, url?, mode?, enabled?, rotateSecret?, acknowledgeLegacyConversion? }
//   remove → DELETE /api/dashboard/connectors/[id]   (B4's soft delete)
//   test   → POST   /api/dashboard/connectors/[id]/test
// Nothing the server (or the customer's agent) sent is ever turned into
// words here: only known codes map to kinds. A PASSED test keeps its `ms`
// (V10, VP decision: the screen says "answered in 1.8 s on this try", one
// measurement, never a promise for calls); a failed one keeps nothing but its
// reason. A generated secret is returned to the caller once and never stored
// anywhere.

import type { TestExchange } from "../test-exchange";
import type { ConnectorMode, ConnectorsPageView, ConnectorView } from "../types";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Why a write was refused, as a kind (the caller picks the words). */
export type ConnectorRefusal =
  /** 401: the session expired (sign in again; what was typed is still on the page). */
  | "signed_out"
  /** 409: another tab signed in to another account; nothing was written there. */
  | "account_changed"
  | "write_off"
  | "unsafe_url"
  | "invalid"
  | "legacy_unacknowledged"
  | "first_connector_active"
  | "legacy_not_deletable"
  | "not_found"
  | "rate_limited"
  | "generic";

/** A status + body → the refusal kind. Unknown codes → "generic". */
export function connectorRefusal(status: number, body: unknown): ConnectorRefusal {
  const error = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  if (status === 401) return "signed_out";
  if (status === 404 && error === "connectors_write_off") return "write_off";
  if (status === 404) return "not_found";
  if (status === 409 && error === "account_changed") return "account_changed";
  if (status === 429) return "rate_limited";
  if (status === 400 && error === "unsafe_url") return "unsafe_url";
  if (status === 400) return "invalid";
  if (status === 409 && error === "legacy_conversion_unacknowledged") return "legacy_unacknowledged";
  if (status === 409 && error === "first_connector_active") return "first_connector_active";
  if (status === 409 && error === "legacy_not_deletable") return "legacy_not_deletable";
  return "generic";
}

export type ConnectorPatchBody = {
  name?: string;
  /** null = « Sans avatar ». */
  avatar?: string | null;
  url?: string;
  mode?: ConnectorMode;
  enabled?: boolean;
  rotateSecret?: boolean;
  acknowledgeLegacyConversion?: boolean;
  /** V6: the picked voice option's id (#483). */
  voiceConfig?: { voiceId: string };
};

export type PatchResult =
  | {
      ok: true;
      connector: ConnectorView | null;
      page: ConnectorsPageView | null;
      /** Only after rotateSecret: the new secret, ONCE. */
      generatedSecret: string | null;
      /** The derived legacy card became this row (B4's conversion). */
      convertedId: string | null;
    }
  | { ok: false; refused: ConnectorRefusal };

export type DeleteResult = { ok: true; numberKept: boolean | undefined } | { ok: false; refused: ConnectorRefusal };

/**
 * The test's outcome. Never the remote body, but for that one cleaned answer. A pass carries the route's `ms`
 * (the agent's own time on this try; null when the answer has none), shown
 * only client-side, after the visitor's own test.
 */
export type TestReason = "no_agent_url" | "blocked_address" | "timeout" | "http_status" | "bad_shape" | "too_large" | "network";
export type TestOutcome =
  | { kind: "ok"; ms: number | null; exchange?: TestExchange }
  | { kind: "failed"; reason: TestReason | "generic" }
  /** `retryMinutes`: a rate limit's wait (the route's Retry-After, rounded up); absent when the server gave none. */
  | { kind: "refused"; refused: ConnectorRefusal; retryMinutes?: number };

/**
 * What a screen holds for its test: nothing yet, a test running, its outcome,
 * or "mode_changed": the agent's mode (lead / voice) changed after a finished
 * test, so its result no longer says anything (the test uses the MODE's
 * budget, and the server clears last_test_at / last_test_ok on a mode
 * change). The old time is dropped with it.
 */
export type TestState = TestOutcome | "running" | "mode_changed" | null;

/** A saved mode change → a finished test (passed or failed) becomes "mode_changed"; anything else is kept. */
export function testAfterModeChange(test: TestState): TestState {
  return test !== null && typeof test === "object" && (test.kind === "ok" || test.kind === "failed") ? "mode_changed" : test;
}

/** What a saved write changed, as far as the test goes. */
export type TestedChange = { mode?: unknown; url?: unknown; rotateSecret?: unknown };

/** The write voids the last test: another address, another secret or another time budget. The server clears its stored test on the same three. */
export function voidsTest(c: TestedChange): boolean {
  return c.mode !== undefined || c.url !== undefined || c.rotateSecret !== undefined;
}

/**
 * The screen's test after a saved write. Another address or secret: nothing was tested yet (null), never the old
 * agent's « a répondu ». Another mode alone: « mode_changed ». A test in flight belongs to what was there before
 * (null; its late answer is dropped by the caller).
 */
export function testAfterChange(test: TestState, c: TestedChange): TestState {
  if (!voidsTest(c)) return test;
  if (c.url !== undefined || c.rotateSecret !== undefined || test === "running") return null;
  return testAfterModeChange(test);
}

/** The route's `ms`: a non-negative safe integer, else null (never a guess). */
const msOf = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** The exact shape, with words on both sides; anything else → none. */
function exchangeOf(v: unknown): TestExchange | null {
  const x = (v && typeof v === "object" ? v : {}) as { question?: unknown; answer?: unknown };
  return typeof x.question === "string" && x.question.trim() && typeof x.answer === "string" && x.answer.trim() ? { question: x.question, answer: x.answer } : null;
}

/** Every reason the test route answers (runClientAgentTest), in one list: the V10 help renders them all. */
export const TEST_REASONS: readonly TestReason[] = ["no_agent_url", "blocked_address", "timeout", "http_status", "bad_shape", "too_large", "network"];

/**
 * A test answer → the outcome. Read: `ok`, `reason`, and a pass's `ms`
 * (tamaraVlad's route: { ok: true, ms, mode, budgetMs, lastTestAt } |
 * { ok: false, reason, ms?, mode, budgetMs, lastTestAt }). A failure's `ms`
 * is never kept.
 */
export function testOutcome(status: number, body: unknown, retryAfter: string | null = null): TestOutcome {
  if (status !== 200) {
    const refused = connectorRefusal(status, body);
    const sec = refused === "rate_limited" && retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : 0;
    return { kind: "refused", refused, ...(Number.isSafeInteger(sec) && sec > 0 ? { retryMinutes: Math.ceil(sec / 60) } : {}) };
  }
  const b = (body && typeof body === "object" ? body : {}) as { ok?: unknown; reason?: unknown; ms?: unknown; exchange?: unknown };
  if (b.ok === true) {
    const exchange = exchangeOf(b.exchange);
    return { kind: "ok", ms: msOf(b.ms), ...(exchange ? { exchange } : {}) };
  }
  const reason = TEST_REASONS.find((r) => r === b.reason);
  return { kind: "failed", reason: reason ?? "generic" };
}

/**
 * The test as the server STORED it (the route's lastTestAt + ok): what the
 * agent's "Dernier test" row and the wizard's "Testez" step read. Only a 200
 * with a non-empty string lastTestAt and a boolean ok; anything else (a
 * refusal, a legacy card's null lastTestAt) → null: nothing was stored.
 */
export type StoredTest = { lastTestAt: string; lastTestOk: boolean };

export function storedTestOf(status: number, body: unknown): StoredTest | null {
  if (status !== 200 || !body || typeof body !== "object") return null;
  const b = body as { ok?: unknown; lastTestAt?: unknown };
  if (typeof b.lastTestAt !== "string" || !b.lastTestAt || typeof b.ok !== "boolean") return null;
  return { lastTestAt: b.lastTestAt, lastTestOk: b.ok };
}

/** A passing test the server STORED: lastTestOk true WITH its time. Never navigation or session state. */
export function storedTestPassed(t: { lastTestAt: string | null; lastTestOk: boolean | null } | null | undefined): boolean {
  return !!t && t.lastTestOk === true && typeof t.lastTestAt === "string" && t.lastTestAt !== "";
}

const url = (id: string) => `/api/dashboard/connectors/${encodeURIComponent(id)}`;
const JSON_HEADERS = { "Content-Type": "application/json" };
const read = async (res: Response): Promise<unknown> => res.json().catch(() => null);

export function connectorRequests(fetchImpl: FetchLike) {
  /** The test's outcome AND what the server stored (null = nothing stored). */
  const testRecorded = async (id: string, language?: string): Promise<{ outcome: TestOutcome; stored: StoredTest | null }> => {
    try {
      const res = await fetchImpl(`${url(id)}/test`, {
        method: "POST",
        headers: JSON_HEADERS,
        body: JSON.stringify(language ? { language } : {}),
      });
      const body = await read(res);
      return { outcome: testOutcome(res.status, body, res.headers.get("Retry-After")), stored: storedTestOf(res.status, body) };
    } catch {
      return { outcome: { kind: "failed", reason: "generic" }, stored: null };
    }
  };
  return {
    testRecorded,
    async patch(id: string, body: ConnectorPatchBody): Promise<PatchResult> {
      try {
        const res = await fetchImpl(url(id), { method: "PATCH", headers: JSON_HEADERS, body: JSON.stringify(body) });
        const data = (await read(res)) as Record<string, unknown> | null;
        if (!res.ok) return { ok: false, refused: connectorRefusal(res.status, data) };
        const secret = data && typeof data.generatedSecret === "string" && data.generatedSecret ? data.generatedSecret : null;
        const converted = data && typeof data.legacyConvertedId === "string" ? data.legacyConvertedId : null;
        return {
          ok: true,
          connector: (data?.connector as ConnectorView | undefined) ?? null,
          page: (data?.page as ConnectorsPageView | undefined) ?? null,
          generatedSecret: body.rotateSecret ? secret : null,
          convertedId: converted,
        };
      } catch {
        return { ok: false, refused: "generic" };
      }
    },
    async remove(id: string): Promise<DeleteResult> {
      try {
        const res = await fetchImpl(url(id), { method: "DELETE" });
        const data = (await read(res)) as { numberKept?: unknown } | null;
        if (!res.ok) return { ok: false, refused: connectorRefusal(res.status, data) };
        return { ok: true, numberKept: typeof data?.numberKept === "boolean" ? data.numberKept : undefined };
      } catch {
        return { ok: false, refused: "generic" };
      }
    },
    async test(id: string, language?: string): Promise<TestOutcome> {
      return (await testRecorded(id, language)).outcome;
    },
  };
}
