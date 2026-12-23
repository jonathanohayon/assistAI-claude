// The owner's e-mails about their OWN agent on vox: « it stopped answering »
// (the cause in plain words, what to do) and « it works again ». PURE rules +
// the runner with every effect INJECTED (the real ones: agent-alert-deps.ts).
//
// WHAT A CALL SAYS (callOutcome), from POST /api/calls/end:
//   clientAgentReached false → failed: no question of the call got an answer;
//   clientAgentReached true  → ok, EXCEPT when the call's turn counters
//     (turnMetrics, kind "agent") show that at least 2 questions failed and
//     that they are MORE than the answered ones → failed. One answer anywhere
//     sets `reached`, so the boolean alone hides an agent that broke during the
//     call. As many failures as answers → says nothing (null);
//   anything else (older worker, agent never asked) → null, ignored. So is a
//     `false` whose counters show no failed question: the agent was not asked.
// A failed call is PROVEN when a counter or the worker's own failure code says
// a question really failed; a bare `false` is not (it could be « never asked »).
//
// WHEN « STOPPED » IS SENT: a failed call, CONFIRMED by
//   - one signed test question sent right after it, which fails too; or
//   - a second PROVEN failed call in a row (the test passed or could not run).
// One failed call alone may be one slow answer; waiting for several calls
// would cost a small business its callers. The test also names the cause.
//
// LIMITS, per agent: one « stopped » e-mail and one test question per rolling
// 24 h. « Works again » goes out at the first ok call after a « stopped »
// e-mail that WAS sent, once; never without one.
//
// ATOMIC: every decision is one locked read + write of the state row
// (deps.mutate). Sending needs the row's LEASE, so two calls ending together
// send one e-mail. The lease expires (LEASE_MS): a process that died while
// sending never blocks the agent for good. A send that fails records nothing
// as sent: the next call retries.
//
// Never here: tests (calls/end returns before), and see alertable() for the
// agents that never get one. Nothing carries an address, a secret, a caller's
// number or words.

import type { ConnectorAgentTestResult } from "@/lib/tools/client-agent-test";
import type { StoredTurnMetrics } from "@/lib/calls/turn-metrics-shared";
import { isSampleAgentUrl } from "@/lib/sample-agent";
import { isTryAccount } from "@/lib/voice-try/ids";

const DAY_MS = 24 * 60 * 60 * 1000;
export const STOPPED_EVERY_MS = DAY_MS;
export const PROBE_EVERY_MS = DAY_MS;
export const LEASE_MS = 10 * 60 * 1000;
/** Proven failed calls in a row that need no confirmation. */
export const FAILED_CALLS_IN_A_ROW = 2;
/** Failed questions from which a call with some answers can still count as failed. */
const FAILED_QUESTIONS_MIN = 2;

// ── The cause ──────────────────────────────────────────────────────────

/** The codes the worker may send (`clientAgentFailure.code`, optional, not sent today). */
export const AGENT_FAILURE_CODES = ["timeout", "unreachable", "auth", "http_error", "bad_format", "empty"] as const;
export type AgentFailureCode = (typeof AGENT_FAILURE_CODES)[number];
/** What the e-mail can say; "unknown" = the calls failed, nothing says why. */
export type AgentStopCause = Exclude<AgentFailureCode, "empty"> | "unknown";
const STOP_CAUSES: readonly string[] = ["timeout", "unreachable", "auth", "http_error", "bad_format", "unknown"];

/** `clientAgentFailure: { code }` as posted: a listed code, else null (absent, unknown, any other type). */
export function parseAgentFailure(raw: unknown): AgentFailureCode | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { code } = raw as { code?: unknown };
  return (AGENT_FAILURE_CODES as readonly unknown[]).includes(code) ? (code as AgentFailureCode) : null;
}

/** The test's result as a cause; null = the agent answered. `status` = the HTTP status, when there was one. */
export function probeCause(r: ConnectorAgentTestResult & { status?: number }): AgentStopCause | null {
  if (r.ok) return null;
  switch (r.reason) {
    case "timeout":
      return "timeout";
    case "http_status":
      return r.status === 401 || r.status === 403 ? "auth" : "http_error";
    case "bad_shape":
    case "too_large":
      return "bad_format";
    default:
      return "unreachable";
  }
}

// ── What a call says ───────────────────────────────────────────────────

export type AgentCallOutcome = { ok: true } | { ok: false; cause: AgentStopCause | null; proven: boolean; onlyTimeouts: boolean };

export function callOutcome(c: {
  clientAgentReached: boolean | null;
  turnMetrics: StoredTurnMetrics | null;
  clientAgentFailure: AgentFailureCode | null;
}): AgentCallOutcome | null {
  if (c.clientAgentReached === null) return null;
  const m = c.turnMetrics?.kind === "agent" ? c.turnMetrics : null;
  const failed = m ? m.agentFailedTurns + m.agentTimedOutTurns : 0;
  if (c.clientAgentReached) {
    const answered = m ? m.measuredReplyTurns + m.unmeasuredReplyTurns : 0;
    if (failed < FAILED_QUESTIONS_MIN || failed < answered) return { ok: true };
    if (failed === answered) return null;
  }
  const code = c.clientAgentFailure;
  if (m && failed === 0 && !code) return null;
  return { ok: false, cause: code === "empty" ? "bad_format" : code, proven: failed > 0 || code !== null, onlyTimeouts: m !== null && m.agentTimedOutTurns > 0 && m.agentFailedTurns === 0 };
}

// ── Who can get one ────────────────────────────────────────────────────

/** The agent and its owner, read fresh. */
export type AgentAlertTarget = {
  userId: string;
  connectorId: string;
  site: string;
  email: string;
  locale: string | null;
  timeZone: string | null;
  name: string;
  url: string;
  mode: "lead" | "voice";
  enabled: boolean;
  deleted: boolean;
  /** A setup problem its page already names (no secret, unusable address): not « unreachable ». */
  setupIssue: boolean;
};

/** Vox accounts only; never the public try account, the sample agent, an agent switched off, deleted or not fully set up. */
export function alertable(t: AgentAlertTarget | null): t is AgentAlertTarget {
  return (
    t !== null &&
    t.site === "vox" &&
    !isTryAccount(t.userId) &&
    t.enabled &&
    !t.deleted &&
    !t.setupIssue &&
    !isSampleAgentUrl(t.url.trim()) &&
    t.email.trim() !== ""
  );
}

// ── The state (app_settings `agent_alert_state:<connectorId>`) ─────────

export type AgentAlertState = {
  /** Failed calls since the last ok one. */
  failures: number;
  /** Those that are PROVEN (see the top of this file). */
  proven: number;
  /** The last failed call's id: the worker re-posts a call whose recap failed; it counts once. */
  lastFailedCall: string | null;
  /** The last test question (epoch ms), and what it found since the last ok call (null = it passed / none). */
  probedAt: number | null;
  probeCause: AgentStopCause | null;
  /** The last « stopped » e-mail that went out (epoch ms). */
  stoppedSentAt: number | null;
  /** That e-mail has had no « works again » yet. */
  announced: boolean;
  /** Who is sending now. */
  lease: { token: string; until: number } | null;
};

const EMPTY: AgentAlertState = { failures: 0, proven: 0, lastFailedCall: null, probedAt: null, probeCause: null, stoppedSentAt: null, announced: false, lease: null };

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numOrNull = (v: unknown) => (isNum(v) ? v : null);

/** A stored value that can't be read counts as no state. */
export function parseAgentAlertState(raw: string | null): AgentAlertState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== "object" || !isNum(v.failures)) return null;
    const lease = v.lease as { token?: unknown; until?: unknown } | null | undefined;
    return {
      failures: v.failures,
      proven: isNum(v.proven) ? v.proven : 0,
      lastFailedCall: typeof v.lastFailedCall === "string" ? v.lastFailedCall : null,
      probedAt: numOrNull(v.probedAt),
      probeCause: STOP_CAUSES.includes(v.probeCause as string) ? (v.probeCause as AgentStopCause) : null,
      stoppedSentAt: numOrNull(v.stoppedSentAt),
      announced: v.announced === true,
      lease: lease && typeof lease.token === "string" && isNum(lease.until) ? { token: lease.token, until: lease.until } : null,
    };
  } catch {
    return null;
  }
}

const within = (at: number | null, ms: number, now: number) => at !== null && now - at < ms;

/** Nothing left to remember: the row goes away. */
function kept(s: AgentAlertState, now: number): AgentAlertState | null {
  const idle = s.failures === 0 && !s.announced && !s.lease && !within(s.stoppedSentAt, STOPPED_EVERY_MS, now) && !within(s.probedAt, PROBE_EVERY_MS, now);
  return idle ? null : s;
}

// ── The runner ─────────────────────────────────────────────────────────

export type AgentAlertMail =
  | { kind: "stopped"; target: AgentAlertTarget; cause: AgentStopCause; at: Date }
  | { kind: "recovered"; target: AgentAlertTarget; at: Date };

export interface AgentAlertDeps {
  now: () => number;
  token: () => string;
  hasState: (connectorId: string) => Promise<boolean>;
  /** One locked read + write of the agent's row: `next` null = delete it. Returns `result`. */
  mutate: <T>(connectorId: string, change: (s: AgentAlertState | null) => { next: AgentAlertState | null; result: T }) => Promise<T>;
  loadTarget: (userId: string, connectorId: string) => Promise<AgentAlertTarget | null>;
  /** One signed test question; null = not sent (the account's test budget, an error). */
  probe: (t: AgentAlertTarget) => Promise<{ cause: AgentStopCause | null } | null>;
  /** true only when the e-mail supplier accepted it. */
  send: (m: AgentAlertMail) => Promise<boolean>;
  log: (m: AgentAlertMail, sent: boolean) => Promise<unknown>;
}

export type AgentCallEnd = { userId: string; connectorId: string; callId: string | null; at: Date; outcome: AgentCallOutcome };

export async function onAgentCallEnd(call: AgentCallEnd, d: AgentAlertDeps): Promise<void> {
  if (call.outcome.ok) await onAnswered(call, d);
  else await onFailed(call, call.outcome, d);
}

async function sendSafely(m: AgentAlertMail, d: AgentAlertDeps): Promise<boolean> {
  let sent = false;
  try {
    sent = await d.send(m);
  } catch {
    sent = false;
  }
  try {
    await d.log(m, sent);
  } catch {
    // The log never changes what was sent.
  }
  return sent;
}

async function onFailed(call: AgentCallEnd, outcome: Extract<AgentCallOutcome, { ok: false }>, d: AgentAlertDeps): Promise<void> {
  if (!alertable(await d.loadTarget(call.userId, call.connectorId))) return;
  const token = d.token();
  const claim = await d.mutate(call.connectorId, (cur) => {
    const now = d.now();
    const s = cur ?? EMPTY;
    const again = call.callId !== null && call.callId === s.lastFailedCall;
    const next: AgentAlertState = again ? s : { ...s, failures: s.failures + 1, proven: s.proven + (outcome.proven ? 1 : 0), lastFailedCall: call.callId };
    if ((s.lease && s.lease.until > now) || within(s.stoppedSentAt, STOPPED_EVERY_MS, now)) return { next, result: null };
    const probe = !within(s.probedAt, PROBE_EVERY_MS, now);
    // Recorded BEFORE the question is sent: never two, even after a crash.
    return { next: { ...next, lease: { token, until: now + LEASE_MS }, ...(probe ? { probedAt: now, probeCause: null } : {}) }, result: { probe, probedBefore: s.probedAt } };
  });
  if (!claim) return;

  let sent = false;
  let probeSkipped = false;
  try {
    let found: AgentStopCause | null = null;
    if (claim.probe) {
      const target = await d.loadTarget(call.userId, call.connectorId);
      const r = alertable(target) ? await d.probe(target).catch(() => null) : null;
      probeSkipped = r === null;
      found = r?.cause ?? null;
    }
    // The test took time: the state and the agent are read again before anything is sent.
    const go = await d.mutate(call.connectorId, (cur) => {
      if (!cur || cur.lease?.token !== token) return { next: cur, result: null };
      const answeredSince = cur.failures === 0;
      const next = { ...cur, probeCause: answeredSince ? null : (found ?? cur.probeCause) };
      const confirmed = next.probeCause !== null || next.proven >= FAILED_CALLS_IN_A_ROW;
      return { next, result: !answeredSince && confirmed ? { probeCause: next.probeCause } : null };
    });
    const target = go ? await d.loadTarget(call.userId, call.connectorId) : null;
    if (go && alertable(target)) {
      const cause = outcome.cause ?? go.probeCause ?? (outcome.onlyTimeouts ? "timeout" : "unknown");
      sent = await sendSafely({ kind: "stopped", target, cause, at: call.at }, d);
    }
  } finally {
    const answeredSince = await d.mutate(call.connectorId, (cur) => {
      const now = d.now();
      const s = cur ?? EMPTY;
      const next: AgentAlertState = {
        ...s,
        lease: s.lease?.token === token ? null : s.lease,
        ...(probeSkipped ? { probedAt: claim.probedBefore } : {}),
        ...(sent ? { stoppedSentAt: now, announced: true } : {}),
      };
      return { next: kept(next, now), result: sent && s.failures === 0 };
    });
    // A call was answered while the e-mail was leaving: that call could not say it, so say it now.
    if (answeredSince) await onAnswered({ ...call, at: new Date(d.now()) }, d);
  }
}

async function onAnswered(call: AgentCallEnd, d: AgentAlertDeps): Promise<void> {
  // An agent that works has no row: one read, no lock.
  if (!(await d.hasState(call.connectorId))) return;
  const token = d.token();
  const claimed = await d.mutate(call.connectorId, (cur) => {
    if (!cur) return { next: null, result: false };
    const now = d.now();
    const next: AgentAlertState = { ...cur, failures: 0, proven: 0, lastFailedCall: null, probeCause: null };
    if (!cur.announced || (cur.lease && cur.lease.until > now)) return { next: kept(next, now), result: false };
    return { next: { ...next, lease: { token, until: now + LEASE_MS } }, result: true };
  });
  if (!claimed) return;
  let sent = false;
  try {
    const target = await d.loadTarget(call.userId, call.connectorId);
    if (alertable(target)) sent = await sendSafely({ kind: "recovered", target, at: call.at }, d);
  } finally {
    await d.mutate(call.connectorId, (cur) => {
      const now = d.now();
      const s = cur ?? EMPTY;
      const next: AgentAlertState = { ...s, lease: s.lease?.token === token ? null : s.lease, ...(sent ? { announced: false } : {}) };
      return { next: kept(next, now), result: null };
    });
  }
}
