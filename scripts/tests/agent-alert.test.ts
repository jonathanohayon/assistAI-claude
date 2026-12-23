// The owner's e-mails about their OWN agent (lib/connectors/agent-alert.ts,
// lib/agent-alert-email.ts), without a database, a network or an e-mail:
//   1. what a call says (reached, turn counters, the worker's future code);
//   2. the cause of a failed test question, and the status kept server side;
//   3. who never gets one;
//   4. the runner: trigger, once a day, recovery, races, failed sends;
//   5. the e-mail's words (fr / en / he), escaping, zone, nothing private.
// Mock data only (example.com). Run with:  npx tsx scripts/tests/agent-alert.test.ts

import assert from "node:assert/strict";

import { createTranslator } from "use-intl/core";

import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import he from "../../messages/he.json";
import { renderAgentAlertEmail, type AgentAlertEmailInput } from "../../lib/agent-alert-email";
import { parseCallEndBody } from "../../lib/call-end-body";
import type { StoredAgentMetrics } from "../../lib/calls/turn-metrics-shared";
import {
  alertable,
  callOutcome,
  LEASE_MS,
  onAgentCallEnd,
  parseAgentAlertState,
  parseAgentFailure,
  probeCause,
  type AgentAlertDeps,
  type AgentAlertMail,
  type AgentAlertState,
  type AgentAlertTarget,
  type AgentCallOutcome,
  type AgentStopCause,
} from "../../lib/connectors/agent-alert";
import { SAMPLE_AGENT_URL } from "../../lib/sample-agent";
import { diagnoseClientAgent, runClientAgentTest, type TestFetch } from "../../lib/tools/client-agent-test";
import { TRY_ACCOUNT_ID } from "../../lib/voice-try/ids";

const DAY = 24 * 3_600_000;
const T0 = Date.parse("2026-12-23T12:05:00Z");

const metrics = (o: Partial<StoredAgentMetrics>): StoredAgentMetrics => ({
  v: 1, kind: "agent", turns: [], totalTurns: 0, measuredAgentTurns: 0, measuredReplyTurns: 0, measuredFirstSoundTurns: 0,
  agentFailedTurns: 0, unmeasuredReplyTurns: 0, agentTimedOutTurns: 0, turnsWithoutAgent: 0, callerTurnsDiscarded: 0,
  p50AgentMs: null, maxAgentMs: null, p50ReplyMs: null, maxReplyMs: null, p50FirstSoundMs: null, maxFirstSoundMs: null, ...o,
});
const said = (reached: boolean | null, m: Partial<StoredAgentMetrics> | null = null, code: unknown = undefined) =>
  callOutcome({ clientAgentReached: reached, turnMetrics: m && metrics(m), clientAgentFailure: parseAgentFailure(code) });

const TARGET: AgentAlertTarget = {
  userId: "00000000-0000-4000-8000-00000000a001", connectorId: "00000000-0000-4000-8000-00000000c001", site: "vox",
  email: "owner@example.com", locale: "fr", timeZone: "Europe/Paris", name: "Mock", url: "https://bot.example.com/hook",
  mode: "voice", enabled: true, deleted: false, setupIssue: false,
};

function world(over: { probe?: AgentStopCause | null | "skipped"; target?: Partial<AgentAlertTarget> } = {}) {
  const w = {
    now: T0,
    state: null as AgentAlertState | null,
    target: { ...TARGET, ...over.target } as AgentAlertTarget | null,
    probe: (over.probe === undefined ? "timeout" : over.probe) as AgentStopCause | null | "skipped",
    probes: 0,
    sends: "ok" as "ok" | "refused" | "throws",
    mails: [] as AgentAlertMail[],
    logs: [] as boolean[],
    onSend: async () => {},
    onProbe: async () => {},
  };
  let n = 0;
  const deps: AgentAlertDeps = {
    now: () => w.now,
    token: () => `t${++n}`,
    hasState: async () => w.state !== null,
    mutate: async (_id, change) => {
      const { next, result } = change(w.state && parseAgentAlertState(JSON.stringify(w.state)));
      w.state = next;
      return result;
    },
    loadTarget: async () => w.target,
    probe: async () => {
      if (w.probe === "skipped") return null;
      w.probes++;
      await w.onProbe();
      return { cause: w.probe };
    },
    send: async (m) => {
      await w.onSend();
      if (w.sends === "throws") throw new Error("mock supplier down");
      if (w.sends === "ok") w.mails.push(m);
      return w.sends === "ok";
    },
    log: async (_m, sent) => w.logs.push(sent),
  };
  let call = 0;
  const end = (outcome: AgentCallOutcome, callId: string | null = `call-${++call}`) =>
    onAgentCallEnd({ userId: TARGET.userId, connectorId: TARGET.connectorId, callId, at: new Date(w.now), outcome }, deps);
  const fail = (o: Partial<Extract<AgentCallOutcome, { ok: false }>> = {}, callId?: string | null) =>
    end({ ok: false, cause: null, proven: true, onlyTimeouts: false, ...o }, callId);
  const ok = () => end({ ok: true });
  const kinds = () => w.mails.map((m) => m.kind);
  return Object.assign(w, { fail, ok, kinds });
}

async function main() {
  // ── 1. What a call says ────────────────────────────────────────────────
  assert.equal(said(null), null, "not recorded: ignored");
  assert.equal(said(null, { agentFailedTurns: 5 }), null);
  assert.deepEqual(said(true), { ok: true });
  assert.deepEqual(said(false), { ok: false, cause: null, proven: false, onlyTimeouts: false }, "a bare false proves nothing on its own");
  assert.deepEqual(said(false, { agentTimedOutTurns: 1 }), { ok: false, cause: null, proven: true, onlyTimeouts: true });
  assert.deepEqual(said(false, { agentTimedOutTurns: 1, agentFailedTurns: 1 }), { ok: false, cause: null, proven: true, onlyTimeouts: false });
  assert.equal(said(false, { callerTurnsDiscarded: 2, turnsWithoutAgent: 1 }), null, "the agent was never asked: not a failure");
  // One answer sets `reached`: the counters show the agent that broke during the call.
  assert.deepEqual(said(true, { measuredReplyTurns: 1, agentFailedTurns: 6 }), { ok: false, cause: null, proven: true, onlyTimeouts: false });
  assert.deepEqual(said(true, { measuredReplyTurns: 9, agentTimedOutTurns: 2 }), { ok: true });
  assert.deepEqual(said(true, { agentFailedTurns: 1 }), { ok: true }, "one failed question is not enough against `reached`");
  assert.equal(said(true, { measuredReplyTurns: 1, unmeasuredReplyTurns: 1, agentFailedTurns: 2 }), null, "a tie says nothing");
  // The worker's future field.
  assert.deepEqual(said(false, null, { code: "auth" }), { ok: false, cause: "auth", proven: true, onlyTimeouts: false });
  assert.equal((said(false, null, { code: "empty" }) as { cause: string }).cause, "bad_format");
  for (const bad of [undefined, null, "auth", ["auth"], {}, { code: "toString" }, { code: 1 }]) assert.equal(parseAgentFailure(bad), null, JSON.stringify(bad));
  assert.equal(parseCallEndBody({ clientAgentFailure: { code: "timeout", status: "5xx" } }).clientAgentFailure, "timeout");
  assert.equal(parseCallEndBody({}).clientAgentFailure, null);

  // ── 2. The test question's cause ───────────────────────────────────────
  const args = { url: "https://bot.example.com/hook", secret: "mock-secret", language: "fr", mode: "voice" };
  const answering = (status: number, body: string): TestFetch => async () => ({ status, headers: {}, body: Buffer.from(body) }) as never;
  for (const [status, body, cause] of [
    [200, '{"answer":"ok"}', null], [401, "", "auth"], [403, "", "auth"], [404, "", "http_error"], [500, "", "http_error"],
    [200, "<html>", "bad_format"], [200, '{"answer":""}', "bad_format"],
  ] as const) {
    assert.equal(probeCause(await diagnoseClientAgent(args, { fetch: answering(status, body) })), cause, `${status} ${body}`);
  }
  assert.equal(probeCause(await diagnoseClientAgent(args, { fetch: async () => { throw new Error("mock refused"); } })), "unreachable");
  assert.equal(probeCause({ ok: false, reason: "timeout", mode: "voice", budgetMs: 2000 }), "timeout");
  const screen = await runClientAgentTest(args, { fetch: answering(401, ""), now: () => 0 });
  assert.deepEqual(screen, { ok: false, reason: "http_status", ms: 0, mode: "voice", budgetMs: 2000 }, "the screen's test is unchanged: no status");

  // ── 3. Who never gets one ──────────────────────────────────────────────
  assert.equal(alertable(TARGET), true);
  assert.equal(alertable(null), false);
  for (const over of [
    { site: "reception" }, { site: "leads" }, { userId: TRY_ACCOUNT_ID }, { enabled: false }, { deleted: true }, { setupIssue: true },
    { url: SAMPLE_AGENT_URL }, { email: " " },
  ] satisfies Partial<AgentAlertTarget>[]) {
    assert.equal(alertable({ ...TARGET, ...over }), false, JSON.stringify(over));
    const w = world({ target: over });
    await w.fail();
    await w.fail();
    assert.deepEqual([w.kinds(), w.probes, w.state], [[], 0, null], `${JSON.stringify(over)}: nothing sent, asked nor stored`);
  }

  // ── 4. The runner ──────────────────────────────────────────────────────
  {
    const w = world({ probe: "auth" });
    await w.fail();
    assert.deepEqual(w.mails.map((m) => m.kind === "stopped" && m.cause), ["auth"], "one failed call + a failed test → sent, with the test's cause");
    for (let i = 0; i < 5; i++) { w.now += 3_600_000; await w.fail(); }
    assert.deepEqual([w.mails.length, w.probes], [1, 1], "once a day, one question per e-mail");
    w.now = T0 + DAY - 1;
    await w.fail();
    assert.equal(w.mails.length, 1);
    w.now = T0 + DAY;
    await w.fail();
    assert.deepEqual([w.mails.length, w.probes], [2, 2], "still down the next day → one more");
    await w.ok();
    await w.ok();
    assert.deepEqual(w.kinds(), ["stopped", "stopped", "recovered"], "works again: once");
    w.now += 3_600_000;
    await w.fail();
    await w.fail();
    await w.ok();
    assert.equal(w.mails.length, 3, "down again the same day: silent, and no « works again » for a stop never announced");
    w.now += 2 * DAY;
    await w.ok();
    assert.equal(w.state, null, "a working agent keeps no row");
  }
  {
    const w = world({ probe: null });
    await w.fail();
    assert.deepEqual([w.kinds(), w.probes], [[], 1], "one failed call, the test passes → nothing");
    await w.ok();
    assert.deepEqual(w.kinds(), [], "no « works again » without a « stopped »");
    await w.fail();
    assert.deepEqual([w.kinds(), w.probes], [[], 1], "no second question the same day");
    await w.fail();
    assert.deepEqual(w.mails.map((m) => m.kind === "stopped" && m.cause), ["unknown"], "two proven failed calls in a row → sent");
  }
  {
    const w = world({ probe: null });
    await w.fail({ onlyTimeouts: true });
    await w.fail({ onlyTimeouts: true });
    assert.equal(w.mails[0].kind === "stopped" && w.mails[0].cause, "timeout", "the counters' cause when the test has none");
    const x = world({ probe: "timeout" });
    await x.fail({ cause: "bad_format" });
    assert.equal(x.mails[0].kind === "stopped" && x.mails[0].cause, "bad_format", "the worker's own code wins");
  }
  {
    const w = world({ probe: null });
    for (let i = 0; i < 4; i++) await w.fail({ proven: false });
    assert.deepEqual(w.kinds(), [], "bare `false` calls whose test passes: never sent");
  }
  {
    const w = world({ probe: null });
    await w.fail({}, "same");
    await w.fail({}, "same");
    assert.deepEqual(w.kinds(), [], "a call posted twice by the worker is one failed call");
  }
  {
    const w = world({ probe: "skipped" });
    await w.fail();
    assert.deepEqual([w.kinds(), w.state?.probedAt], [[], null], "a question not sent does not use the day's one");
    w.probe = "unreachable";
    await w.fail({ proven: false });
    assert.deepEqual([w.kinds(), w.probes], [["stopped"], 1]);
  }
  for (const how of ["refused", "throws"] as const) {
    const w = world();
    w.sends = how;
    await w.fail();
    assert.deepEqual([w.state?.stoppedSentAt, w.state?.announced, w.state?.lease, w.logs], [null, false, null, [false]], `${how}: not marked as sent`);
    await w.ok();
    assert.deepEqual(w.kinds(), [], "and no « works again »");
    await w.fail();
    w.sends = "ok";
    await w.fail();
    assert.deepEqual([w.kinds(), w.probes], [["stopped"], 1], "a later failed call sends it");
    w.sends = how;
    await w.ok();
    assert.equal(w.state?.announced, true, "« works again » not sent: kept");
    w.sends = "ok";
    await w.ok();
    assert.deepEqual(w.kinds(), ["stopped", "recovered"]);
  }
  {
    const w = world();
    await Promise.all([w.fail(), w.fail(), w.fail()]);
    assert.deepEqual([w.kinds(), w.probes], [["stopped"], 1], "calls ending together: one e-mail, one question");
    await Promise.all([w.ok(), w.ok(), w.ok()]);
    assert.deepEqual(w.kinds(), ["stopped", "recovered"]);
  }
  {
    const w = world();
    w.onProbe = async () => { await w.ok(); };
    await w.fail();
    assert.deepEqual(w.kinds(), [], "answered while the test ran → nothing sent");
    const x = world();
    x.onProbe = async () => { x.target = { ...TARGET, enabled: false }; };
    await x.fail();
    assert.deepEqual(x.kinds(), [], "switched off while the test ran → nothing sent");
    const y = world();
    y.onSend = async () => { y.onSend = async () => {}; await y.ok(); };
    await y.fail();
    assert.deepEqual([y.kinds(), y.state?.announced], [["stopped", "recovered"], false], "answered while the e-mail left → « works again » follows");
  }
  {
    const w = world();
    w.state = { failures: 1, proven: 1, lastFailedCall: null, probedAt: T0 - 1, probeCause: "timeout", stoppedSentAt: null, announced: false, lease: { token: "dead", until: T0 + LEASE_MS } };
    await w.fail();
    assert.deepEqual(w.kinds(), [], "someone is sending");
    w.now = T0 + LEASE_MS;
    await w.fail();
    assert.deepEqual(w.kinds(), ["stopped"], "a dead sender does not block it for good");
  }
  for (const raw of [null, "", "x", "null", "[]", "{}"]) assert.equal(parseAgentAlertState(raw), null);

  // ── 5. The words ───────────────────────────────────────────────────────
  const LINK = "https://vox.example.com/fr/compte/agents/00000000-0000-4000-8000-00000000c001";
  const CAUSES: AgentStopCause[] = ["timeout", "unreachable", "auth", "http_error", "bad_format", "unknown"];
  const render = (locale: "fr" | "en" | "he", rest: Partial<AgentAlertEmailInput> & { kind: "stopped" | "recovered" }) => {
    const t = createTranslator({ locale, messages: { fr, en, he }[locale] as Record<string, unknown>, namespace: "Email.agentAlert" as never, onError: (e) => { throw e; } }) as unknown as (k: string, v?: Record<string, string>) => string;
    return renderAgentAlertEmail({ locale, name: "Agent d'essai", at: new Date(T0), timeZone: "Europe/Paris", link: LINK, mode: "voice", cause: "timeout", ...rest } as AgentAlertEmailInput, t);
  };
  for (const locale of ["fr", "en", "he"] as const) {
    const bodies = new Set<string>();
    for (const mode of ["voice", "lead"] as const) for (const cause of CAUSES) {
      const m = render(locale, { kind: "stopped", cause, mode });
      bodies.add(m.text);
      assert.ok(m.subject.includes("Agent d'essai") && m.text.includes("13:05") && m.text.includes(LINK) && m.html.includes(`href="${LINK}"`));
      assert.doesNotMatch(m.text.replaceAll(LINK, ""), /[{}]|undefined|HTTP|webhook|\b[45]\d\d\b/i);
    }
    assert.equal(bodies.size, 12, `${locale}: every cause and mode reads differently`);
    const r = render(locale, { kind: "recovered" });
    assert.ok(r.text.includes("13:05") && r.text.includes(LINK));
    assert.equal(r.html.includes('dir="rtl"'), locale === "he");
  }
  assert.match(render("fr", { kind: "stopped" }).text, /moins de 2 secondes/);
  assert.match(render("fr", { kind: "stopped", mode: "lead" }).text, /moins de 2,5 secondes/);
  assert.match(render("en", { kind: "stopped", timeZone: "Asia/Jerusalem" }).text, /23 December 2026 at 14:05/);
  const evil = render("fr", { kind: "stopped", name: 'A\r\nBcc: x@example.com <img src=x onerror="1"> & {when}' });
  assert.doesNotMatch(evil.subject, /[\r\n]/);
  assert.ok(evil.html.includes("&lt;img src=x onerror=&quot;1&quot;&gt; &amp; {when}") && !evil.html.includes("<img"), "the name is escaped, never interpreted");

  console.log("ALL AGENT ALERT TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
