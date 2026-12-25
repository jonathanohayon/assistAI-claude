// V7: the vox customer space's "Appels" (/compte/appels, /compte/appels/[id]).
// The VP's rules, one block each:
//   1. method strings: the shared constants per locale (AGENT / REPLY /
//      FIRST_SOUND_METHOD and their _FR twins), never retyped, shown with
//      every figure; the p50 ALWAYS has its count beside it; 0 measured
//      turns → no p50 / max, only "aucun tour mesuré ({total} tours)";
//   2. rounding: UP to the next 0.01 s, integer math (0, 1, 9, 10, 11, 1360,
//      1361, 2500, 2501), FR comma / EN dot, seconds only, never "ms";
//   3. null → "non mesuré" (null summary, null figure, null responseTimes,
//      a turn without a figure), never 0 or a placeholder;
//   4. headline = reply: the list shows p50 / max reply + "(n tours mesurés
//      sur total)"; no agent or first-sound figure in the list;
//   5. counts only when > 0 (failures, unmeasured, without agent, discarded);
//   6. turnsWithoutAgent by the CALL's mode (voice red, lead / null neutral);
//   7. callerTurnsDiscarded: detail only, neutral;
//   8. detail: from the server's summary, never recomputed from turns[];
//      "50 premiers tours sur N"; timed-out pill, "relancé", first sound only
//      on heldWithFiller turns, call-level first sound over its own count;
//   9. pages: auth (no session → /connexion, off-site → 404, foreign or bad
//      id → 404), noindex, one h1, the empty state, the API's paging;
//  10. isolation: measured figures stay in the customer space (no public
//      vox page, no components/vox file imports the figure module or its
//      copy; the copy is not in VOX_MESSAGES); the copy holds no figure.
// Mutants: scripts by hand, see the PR. Mock data only (+33 1 00 00 00 0x),
// no DB, no network.
// Run with:  npx tsx scripts/tests/vox-calls.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { generateMetadata as callMeta } from "../../app/vox-site/[locale]/compte/appels/[id]/page";
import { generateMetadata as listMeta } from "../../app/vox-site/[locale]/compte/appels/page";
import { VOX_CALLS_MESSAGES, voxCallsT } from "../../app/vox-site/[locale]/compte/_calls/copy";
import {
  CALL_METHODS,
  callNotes,
  detailFigures,
  formatDuration,
  formatSeconds,
  listFigures,
  roundUpCentiseconds,
} from "../../app/vox-site/[locale]/compte/_calls/figures";
import { renderCallPage, renderCallsPage } from "../../app/vox-site/[locale]/compte/_calls/render";
import { listQuery, type VoxCallsDeps } from "../../app/vox-site/[locale]/compte/_calls/source";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { CallDetailResponse, CallListItem, CallListResponse } from "../../lib/calls/contract";
import { decodeCursor, encodeCursor } from "../../lib/calls/core";
import {
  AGENT_METHOD,
  AGENT_METHOD_FR,
  FIRST_SOUND_METHOD,
  FIRST_SOUND_METHOD_FR,
  REPLY_METHOD,
  REPLY_METHOD_FR,
  type CallResponseSummary,
  type CallResponseTimes,
  type CallResponseTurn,
} from "../../lib/calls/turn-metrics-shared";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { voxSources } from "./lib/vox-import-guard";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const C = (l: VoxLocale) => VOX_CALLS_MESSAGES[l].VoxCalls;
const NBSP = "\u00a0";

let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;

// ── Fixtures ────────────────────────────────────────────────────────────
function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: uuid(),
    name: "agent-commandes",
    numberE164: "+33100000000",
    numberLabel: "LABEL-ADMIN-ONLY-MOCK",
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: true,
    deletable: true,
    ...over,
  } as ConnectorView;
}
const PAGE: ConnectorsPageView = {
  connectors: [conn(), conn({ name: "devis-atelier", numberE164: "+33100000001", mode: "voice" })],
  limits: { max: 5, used: 2, inTrial: false },
  canAdd: { ok: false, reason: "max_reached" } as ConnectorsPageView["canAdd"],
  legacyConversion: { willConvert: false, numberE164: null },
} as ConnectorsPageView;

const summary = (over: Partial<CallResponseSummary> = {}): CallResponseSummary => ({
  mode: "lead",
  totalTurns: 7,
  measuredReplyTurns: 5,
  p50ReplyMs: 1361,
  maxReplyMs: 2501,
  agentFailedTurns: 0,
  unmeasuredReplyTurns: 0,
  turnsWithoutAgent: 0,
  ...over,
});

function item(over: Partial<CallListItem> = {}): CallListItem {
  return {
    id: uuid(),
    createdAt: "2026-11-24T13:32:07.000Z",
    fromNumber: "+33100000009",
    toNumber: "+33100000000",
    contactName: null,
    outcome: "conversation",
    durationSeconds: 108,
    hasTranscript: true,
    hasSummary: false,
    direction: "ltr",
    responseSummary: summary(),
    ...over,
  };
}

function listOf(items: CallListItem[], nextCursor: string | null = null): CallListResponse {
  return {
    items,
    nextCursor,
    period: { since: "2026-10-31T00:00:00.000Z", until: "2026-11-30T00:00:00.000Z" },
    figures: { callsReceived: items.length, booked: 0, transferred: 0 },
    accountLanguage: "fr",
  };
}

function times(turns: CallResponseTurn[], over: Partial<CallResponseTimes> = {}): CallResponseTimes {
  return {
    method: { agent: AGENT_METHOD, reply: REPLY_METHOD, firstSound: FIRST_SOUND_METHOD },
    mode: "lead",
    totalTurns: turns.length,
    measuredAgentTurns: 0,
    measuredReplyTurns: 0,
    agentFailedTurns: 0,
    unmeasuredReplyTurns: 0,
    agentTimedOutTurns: 0,
    turnsWithoutAgent: 0,
    callerTurnsDiscarded: 0,
    p50AgentMs: null,
    maxAgentMs: null,
    p50ReplyMs: null,
    maxReplyMs: null,
    measuredFirstSoundTurns: 0,
    p50FirstSoundMs: null,
    maxFirstSoundMs: null,
    turns,
    ...over,
  };
}

function detail(rt: CallResponseTimes | null, over: Partial<CallDetailResponse> = {}): CallDetailResponse {
  return {
    id: uuid(),
    createdAt: "2026-11-24T13:32:07.000Z",
    fromNumber: "+33100000009",
    toNumber: "+33100000000",
    contactName: null,
    outcome: "conversation",
    durationSeconds: 108,
    hasTranscript: true,
    hasSummary: true,
    direction: "ltr",
    summary: "Mock summary.",
    transcript: [
      { role: "caller", text: "Bonjour, ma commande 4812 est-elle partie ?" },
      { role: "agent", text: "Oui, elle est partie hier." },
    ],
    transcriptRaw: null,
    actions: [],
    responseTimes: rt,
    ...over,
  };
}

// A rich call: 6 turns. Timed out (agent waited 2500), retried, filler with first sound, failed (no figure).
const RICH_TURNS: CallResponseTurn[] = [
  { agentMs: 820, replyMs: 1120 },
  { agentMs: 2500, agentTimedOut: true, replyMs: 2501 },
  { agentMs: 910, agentRetried: true, replyMs: 1361 },
  { agentMs: 1900, replyMs: 2210, heldWithFiller: true, firstSoundMs: 1500 },
  {},
  { agentMs: 700, replyMs: 1360 },
];
const RICH = times(RICH_TURNS, {
  totalTurns: 8,
  measuredAgentTurns: 5,
  measuredReplyTurns: 5,
  agentFailedTurns: 1,
  unmeasuredReplyTurns: 0,
  agentTimedOutTurns: 1,
  turnsWithoutAgent: 0,
  callerTurnsDiscarded: 1,
  // The server's summary (8 turns, 2 of them beyond what is listed here): never recomputed.
  p50AgentMs: 911,
  maxAgentMs: 2500,
  p50ReplyMs: 1361,
  maxReplyMs: 2501,
  measuredFirstSoundTurns: 1,
  p50FirstSoundMs: 1500,
  maxFirstSoundMs: 1500,
});

function deps(o: { userId?: string | null; list?: CallListResponse; call?: CallDetailResponse | null; page?: ConnectorsPageView | null } = {}) {
  const seen: { list: unknown[]; call: unknown[] } = { list: [], call: [] };
  const d: VoxCallsDeps = {
    userId: async () => (o.userId === undefined ? "user-mock" : o.userId),
    isAdmin: async () => false,
    loadPage: async () => (o.page === undefined ? PAGE : o.page),
    env: { CLIENT_AGENT: "all" },
    listCalls: async (q) => {
      seen.list.push(q);
      return o.list ?? listOf([]);
    },
    getCall: async (userId, id) => {
      seen.call.push({ userId, id });
      return o.call === undefined ? null : o.call;
    },
  };
  return { d, seen };
}

const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node)));
// The pages with the account TABS (the shell OFF): this test checks each page and its tab bar; the shell-ON
// pages (no tabs; the rail marks the current item) are covered by vox-app-shell-pages / suite 95.
const listPage = async (l: VoxLocale, d: VoxCallsDeps, sp: Record<string, string> = {}) => wrap(l, await renderCallsPage(l, sp, d, undefined, false));
const callPage = async (l: VoxLocale, id: string, d: VoxCallsDeps) => wrap(l, await renderCallPage(l, id, d, undefined, false));

/** The words a customer reads for p50 / max (approved 25/12). */
const DELAY = { fr: { p50: "Délai habituel", max: "Le plus long" }, en: { p50: "Typical delay", max: "Longest" } };
const P50_LABEL = /class="vx-calls__k">(?:Délai habituel|Typical delay)</g;
const NO_FIGURE = /data-p50|>(?:Délai habituel|Typical delay|Le plus long|Longest)</;

/** The new rule: every p50 drawn carries its count beside it (same group), its label never stands alone, and « p50 » is never written. */
function p50WithCount(html: string, where: string) {
  const groups = html.split("data-p50").slice(1).map((g) => g.slice(0, g.indexOf('class="vx-calls__fig"')));
  assert.ok(groups.length > 0, `${where}: some p50`);
  for (const g of groups) assert.match(g, /data-count="(over|firstSoundOver)"/, `${where}: p50 without its count`);
  assert.equal((html.match(P50_LABEL) ?? []).length, groups.length, `${where}: a p50 label outside its group`);
  assert.doesNotMatch(text(html), /\bp50\b|\bmax\b|\d \/ \d/, `${where}: no trade word, no count that reads like a score`);
}

async function thrown(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e);
  }
}

const rowOf = (html: string, id: string) => {
  const i = html.indexOf(`data-call="${id}"`);
  assert.ok(i >= 0, `row ${id}`);
  return html.slice(i, html.indexOf("</tr>", i));
};
const turnOf = (html: string, k: number) => {
  const i = html.indexOf(`data-turn="${k}"`);
  assert.ok(i >= 0, `turn ${k}`);
  return html.slice(i, html.indexOf("</tr>", i));
};

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 1. Method strings: the shared constants, never retyped ─────────────
  assert.equal(CALL_METHODS.en.reply, REPLY_METHOD);
  assert.equal(CALL_METHODS.en.agent, AGENT_METHOD);
  assert.equal(CALL_METHODS.en.firstSound, FIRST_SOUND_METHOD);
  assert.equal(CALL_METHODS.fr.reply, REPLY_METHOD_FR);
  assert.equal(CALL_METHODS.fr.agent, AGENT_METHOD_FR);
  assert.equal(CALL_METHODS.fr.firstSound, FIRST_SOUND_METHOD_FR);
  // The VP's French wording (pinned).
  assert.equal(REPLY_METHOD_FR, "de la fin de la parole de l'appelant au premier son de la vraie réponse, mesuré par le serveur de Vox Tamara");
  assert.equal(AGENT_METHOD_FR, "de l'envoi de la requête à la réponse de votre agent (un délai dépassé compte comme le temps attendu), mesuré par le serveur de Vox Tamara");
  assert.equal(FIRST_SOUND_METHOD_FR, "de la fin de la parole de l'appelant au premier son, phrase d'attente comprise, mesuré par le serveur de Vox Tamara");
  for (const m of [REPLY_METHOD_FR, AGENT_METHOD_FR, FIRST_SOUND_METHOD_FR]) assert.ok(m.endsWith("mesuré par le serveur de Vox Tamara") && !/\d/.test(m));
  const figuresSrc = code(read("app/vox-site/[locale]/compte/_calls/figures.ts"));
  assert.match(figuresSrc, /import \{\s*AGENT_METHOD,\s*AGENT_METHOD_FR,\s*FIRST_SOUND_METHOD,\s*FIRST_SOUND_METHOD_FR,\s*REPLY_METHOD,\s*REPLY_METHOD_FR,[\s\S]*?\} from "@\/lib\/calls\/turn-metrics-shared";/);
  // No vox file, no vox copy types a method sentence of its own.
  const fragments = [REPLY_METHOD, AGENT_METHOD, FIRST_SOUND_METHOD, REPLY_METHOD_FR, AGENT_METHOD_FR, FIRST_SOUND_METHOD_FR].map((m) => m.slice(10, 50));
  for (const s of voxSources(ROOT)) for (const f of fragments) assert.ok(!code(s.src).includes(f), `${s.file}: method retyped (${f})`);
  for (const l of VOX_LOCALES) for (const f of fragments) assert.ok(!JSON.stringify(VOX_CALLS_MESSAGES[l]).includes(f) && !JSON.stringify(VOX_MESSAGES[l]).includes(f), `${l}: method in copy`);
  console.log("  ✓ method strings: the shared constants, not retyped");

  // ── 2. Rounding UP to 0.01 s, integer math ─────────────────────────────
  const CASES: [number, number, string, string][] = [
    [0, 0, "0,00", "0.00"],
    [1, 1, "0,01", "0.01"],
    [9, 1, "0,01", "0.01"],
    [10, 1, "0,01", "0.01"],
    [11, 2, "0,02", "0.02"],
    [999, 100, "1,00", "1.00"],
    [1000, 100, "1,00", "1.00"],
    [1001, 101, "1,01", "1.01"],
    [1360, 136, "1,36", "1.36"],
    [1361, 137, "1,37", "1.37"],
    [2500, 250, "2,50", "2.50"],
    [2501, 251, "2,51", "2.51"],
    [60000, 6000, "60,00", "60.00"],
  ];
  for (const [ms, cs, fr, en] of CASES) {
    assert.equal(roundUpCentiseconds(ms), cs, `${ms} ms → ${cs} cs`);
    assert.equal(formatSeconds(ms, "fr"), `${fr}${NBSP}s`, `fr ${ms}`);
    assert.equal(formatSeconds(ms, "en"), `${en}${NBSP}s`, `en ${ms}`);
  }
  for (const bad of [null, undefined, -1, 1.5, Number.NaN, Infinity, "1361" as unknown as number]) {
    assert.equal(roundUpCentiseconds(bad), null, `${String(bad)} → null`);
    assert.equal(formatSeconds(bad as number | null, "fr"), null, `${String(bad)} → not measured`);
  }
  assert.doesNotMatch(figuresSrc, /Math\.(round|ceil|floor|trunc)|toFixed|toPrecision|Intl\.NumberFormat|\/\s*1000/, "integer math only, no float rounding");
  assert.equal(formatDuration(108), "1:48");
  assert.equal(formatDuration(0), null);
  assert.equal(formatDuration(null), null);
  // The list row: null summary → null (one "non mesuré"); the reply method; never a discarded note.
  assert.equal(listFigures(null, "fr"), null);
  const lf = listFigures(summary({ agentFailedTurns: 2 }), "fr")!;
  assert.equal(lf.reply.method, REPLY_METHOD_FR);
  assert.equal(listFigures(summary(), "en")!.reply.method, REPLY_METHOD);
  assert.deepEqual(lf.notes.map((x) => x.key), ["failed"]);
  console.log("  ✓ rounding: up to the next 0.01 s, integer math, fr comma / en dot");

  // ── 3–7. List and detail rules, both locales ───────────────────────────
  for (const l of VOX_LOCALES) {
    const t = C(l);
    const NM = t.figures.notMeasured;
    const s137 = formatSeconds(1361, l)!;
    const s251 = formatSeconds(2501, l)!;

    const rich = item({ responseSummary: summary({ agentFailedTurns: 1, unmeasuredReplyTurns: 2, turnsWithoutAgent: 3, mode: "voice", totalTurns: 11, measuredReplyTurns: 5 }) });
    const lead = item({ responseSummary: summary({ turnsWithoutAgent: 1, mode: "lead" }) });
    const nullMode = item({ responseSummary: summary({ turnsWithoutAgent: 2, mode: null }) });
    const zeros = item({ responseSummary: summary() });
    const noSummary = item({ responseSummary: null, fromNumber: "" });
    const nullFig = item({ responseSummary: summary({ p50ReplyMs: null, maxReplyMs: null, measuredReplyTurns: 0, unmeasuredReplyTurns: 7 }) });
    const voiceAgentNumber = item({ toNumber: "+33100000001", responseSummary: summary() });
    const { d, seen } = deps({ list: listOf([rich, lead, nullMode, zeros, noSummary, nullFig, voiceAgentNumber]) });
    const html = await listPage(l, d);

    // 4. Headline = reply p50 / max with the measured count; no agent / first-sound figure in the list.
    const z = rowOf(html, zeros.id);
    assert.ok(z.includes(`data-figure="${s137}"`) && z.includes(`data-figure="${s251}"`), `${l}: p50 / max reply`);
    const M = CALL_METHODS[l];
    assert.ok(text(z).includes(`${DELAY[l].p50} ${s137.replace(NBSP, " ")} ${l === "fr" ? "(5 tours mesurés sur 7)" : "(5 of 7 turns measured)"} ${DELAY[l].max} ${s251.replace(NBSP, " ")}`), `${l}: p50 with its count beside it`);
    assert.ok(text(html).includes(M.reply), `${l}: the list shows the reply method, in its language`);
    assert.ok(!text(html).includes(M.agent) && !text(html).includes(M.firstSound), `${l}: no agent / first-sound method in the list`);
    assert.ok(!text(html).includes(CALL_METHODS[l === "fr" ? "en" : "fr"].reply), `${l}: never the other language's method`);
    p50WithCount(html, `${l} list`);
    assert.doesNotMatch(text(html), /\d\s?ms\b|millisec/i, `${l}: never ms`);

    // 5. Counts only when > 0.
    assert.doesNotMatch(z, /data-note=/, `${l}: zero counts → no note`);
    const r = rowOf(html, rich.id);
    for (const k of ["failed", "unmeasured", "withoutAgentVoice"]) assert.match(r, new RegExp(`data-note="${k}"`), `${l}: ${k} shown when > 0`);
    assert.match(r, /data-note="failed" data-tone="red"/, `${l}: failures red`);
    assert.match(r, /data-note="unmeasured" data-tone="neutral"/, `${l}: unmeasured neutral`);
    assert.ok(text(r).includes(t.notes.failed.includes("# tour en échec") ? "1 tour en échec, non mesuré" : "1 turn failed, not measured"), `${l}: ICU singular`);
    assert.ok(text(r).includes(l === "fr" ? "2 tours non mesurés" : "2 turns not measured"), `${l}: ICU plural`);

    // 6. Without agent: by the CALL's mode.
    assert.match(r, /data-note="withoutAgentVoice" data-tone="red"/, `${l}: voice → red`);
    assert.ok(text(r).includes(l === "fr" ? "3 tours sans réponse de votre agent" : "3 turns without an answer from your agent"), `${l}: voice wording`);
    assert.match(rowOf(html, lead.id), /data-note="withoutAgentLead" data-tone="neutral"/, `${l}: lead → neutral`);
    assert.ok(text(rowOf(html, lead.id)).includes(l === "fr" ? "1 tour où Tamara a répondu seule" : "1 turn Tamara answered alone"), `${l}: lead wording`);
    assert.match(rowOf(html, nullMode.id), /data-note="withoutAgentLead" data-tone="neutral"/, `${l}: null mode → neutral`);
    // The connector on +33100000001 is in voice mode today: the call's own (lead) mode decides.
    assert.doesNotMatch(rowOf(html, voiceAgentNumber.id), /withoutAgent/, `${l}: no count, no label`);
    const leadOnVoiceAgent = callNotes({ ...summary({ turnsWithoutAgent: 1, mode: "lead" }) });
    assert.deepEqual(leadOnVoiceAgent, [{ key: "withoutAgentLead", n: 1, tone: "neutral" }]);

    // 3. null → non mesuré.
    const ns = rowOf(html, noSummary.id);
    assert.match(ns, /data-measured="no"/);
    assert.ok(text(ns).includes(NM) && !/\d[,.]\d\d\s?s/.test(text(ns).replace(/\d{1,2}:\d{2}/g, "")), `${l}: null summary → ${NM}, no figure`);
    assert.ok(text(ns).includes(t.list.hiddenCaller), `${l}: hidden caller`);
    const nf = rowOf(html, nullFig.id);
    assert.doesNotMatch(nf, NO_FIGURE, `${l}: 0 measured turns → no p50 / max`);
    assert.ok(text(nf).includes(l === "fr" ? "aucun tour mesuré (7 tours)" : "no measured turn (7 turns)"), `${l}: 0 measured → "aucun tour mesuré (7 tours)"`);
    // ICU: one total turn.
    const one = rowOf(await listPage(l, deps({ list: listOf([{ ...nullFig, responseSummary: summary({ totalTurns: 1, measuredReplyTurns: 0, unmeasuredReplyTurns: 1, p50ReplyMs: null, maxReplyMs: null }) }]) }).d), nullFig.id);
    assert.ok(text(one).includes(l === "fr" ? "aucun tour mesuré (1 tour)" : "no measured turn (1 turn)"), `${l}: ICU singular`);
    assert.doesNotMatch(nf, /0[,.]00/, `${l}: never 0 for null`);

    // 7. Discarded: never in the list.
    assert.doesNotMatch(html, /data-note="discarded"/);
    assert.ok(!text(html).includes(l === "fr" ? "non transmise" : "not sent"), `${l}: no discarded wording in the list`);

    // Agent by number (the account's agents), the call's date links to its detail.
    assert.ok(text(rowOf(html, voiceAgentNumber.id)).includes("devis-atelier") && text(z).includes("agent-commandes"), `${l}: agent name by number`);
    assert.ok(z.includes(`href="/${l}/compte/appels/${zeros.id}"`), `${l}: row → detail`);
    assert.ok(!html.includes("LABEL-ADMIN-ONLY"), `${l}: never the admin's label`);
    assert.deepEqual(Object.keys(seen.list[0] as object).sort(), ["cursor", "period", "userId"]);

    // ── Detail ──
    const call = detail(RICH);
    const dh = await callPage(l, call.id, deps({ call }).d);
    const dt = text(dh);
    for (const m of Object.values(CALL_METHODS[l])) assert.ok(dt.includes(m), `${l}: detail shows ${m.slice(0, 20)}…`);
    p50WithCount(dh, `${l} detail`);
    // 8. From the summary: the agent p50 911 → 0,92 s (no recomputation from the turns: their p50 would be 910 → 0,91 s).
    assert.ok(dh.includes(`data-figure="${formatSeconds(911, l)}"`) && !dh.includes(`data-figure="${formatSeconds(910, l)}"></b></td><td data-label="${t.detail.turnNotes}"`), `${l}: summary p50, not recomputed`);
    // What was said comes first, then the measures.
    const blocks = [...dh.matchAll(/id="vx-calls-([a-z]+)"/g)].map((m) => m[1]);
    assert.deepEqual(blocks, ["summary", "transcript", "times", "turns"], `${l}: summary, transcript, times, turns`);
    const timesBlock = dh.slice(dh.indexOf('id="vx-calls-times"'), dh.indexOf('id="vx-calls-turns"'));
    assert.ok(timesBlock.includes(`data-figure="${formatSeconds(911, l)}"`), `${l}: the agent p50 is the server's (911)`);
    assert.ok(timesBlock.includes(`data-figure="${s137}"`) && timesBlock.includes(`data-figure="${s251}"`), `${l}: reply p50 / max`);
    // Counts + notes at call level.
    assert.match(timesBlock, /data-note="failed" data-tone="red"/);
    assert.match(timesBlock, /data-note="discarded" data-tone="neutral"/, `${l}: discarded in the detail, neutral`);
    assert.ok(text(timesBlock).includes(l === "fr" ? "1 phrase de l'appelant non transmise : vide ou remplacée par la suivante" : "1 caller sentence not sent: empty or replaced by the next one"));
    // One red signal per fact: the listed timed-out turn carries the red pill → the call-level line is neutral.
    assert.match(timesBlock, /data-note="timedOut" data-tone="neutral"/, `${l}: timeouts counted, neutral beside the red pill`);
    assert.equal((dh.match(/data-flag="timedOut"/g) ?? []).length, 1);
    // The timed-out turns beyond the 50 listed (no pill on the page) → the line is the red signal.
    const hidden = detail(times(RICH_TURNS.filter((x) => !x.agentTimedOut), { ...RICH, turns: RICH_TURNS.filter((x) => !x.agentTimedOut), totalTurns: 9, agentTimedOutTurns: 2 }));
    const hh = await callPage(l, hidden.id, deps({ call: hidden }).d);
    assert.match(hh, /data-note="timedOut" data-tone="red"/, `${l}: no pill shown → the line is red`);
    assert.doesNotMatch(hh, /data-flag="timedOut"/);
    assert.equal(detailFigures(times([{ agentMs: 100 }], { agentTimedOutTurns: 0 }), l)!.agent.timedOut, null, "0 timeouts → no line");
    assert.doesNotMatch(timesBlock, /data-note="unmeasured"|data-note="withoutAgent/, `${l}: zero counts hidden in the detail`);
    // One turn, and one measured among several: the right singular.
    const over = (measured: number, total: number) => voxCallsT(l)("figures.over", { measured, total });
    assert.deepEqual([over(1, 1), over(1, 7), over(7, 7)], l === "fr" ? ["(1 tour mesuré sur 1)", "(1 tour mesuré sur 7)", "(7 tours mesurés sur 7)"] : ["(1 of 1 turn measured)", "(1 of 7 turns measured)", "(7 of 7 turns measured)"], `${l}: singular and plural`);
    // First sound: call level over its own count, never the headline.
    assert.ok(text(timesBlock).includes(l === "fr" ? `Délai habituel ${formatSeconds(1500, "fr")!.replace(NBSP, " ")} (1 tour avec phrase d'attente)` : `Typical delay ${formatSeconds(1500, "en")!.replace(NBSP, " ")} (1 turn with a waiting phrase)`), `${l}: first-sound count`);
    assert.ok(timesBlock.indexOf(t.detail.reply.replace(/'/g, "&#x27;")) < timesBlock.indexOf(t.detail.firstSound), `${l}: reply first`);
    // Truncated: 6 of 8 listed.
    assert.ok(dt.includes(l === "fr" ? "6 premiers tours sur 8" : "First 6 turns of 8"), `${l}: truncated line`);
    // Turns: timeout pill (red, with words), retried, first sound only on the filler turn.
    assert.match(turnOf(dh, 2), /class="vx-pill vx-pill--unreachable" data-flag="timedOut">[^<]+</);
    assert.ok(turnOf(dh, 2).includes(t.detail.timedOut) && turnOf(dh, 2).includes(`data-figure="${formatSeconds(2500, l)}"`), `${l}: timed-out turn counts the time waited`);
    assert.ok(turnOf(dh, 3).includes(`data-flag="retried">${t.detail.retried}<`), `${l}: retried`);
    assert.doesNotMatch(turnOf(dh, 1) + turnOf(dh, 3) + turnOf(dh, 6), /data-flag="(timedOut|firstSound)"/);
    assert.ok(text(turnOf(dh, 4)).includes(t.detail.firstSoundLine.replace("{x}", formatSeconds(1500, l)!).replace(/\s+/g, " ")), `${l}: first sound on the filler turn`);
    assert.equal((dh.match(/data-flag="firstSound"/g) ?? []).length, 1, `${l}: first sound only where heldWithFiller`);
    assert.equal((turnOf(dh, 5).match(/data-figure="none"/g) ?? []).length, 2, `${l}: a turn without figures → ${NM}`);
    assert.doesNotMatch(dt, /\d\s?ms\b|millisec/i);

    // A filler turn whose first sound is absent, or a first sound on a non-filler turn: no line.
    const odd = detailFigures(times([{ replyMs: 900, heldWithFiller: true }, { replyMs: 900, firstSoundMs: 400 }]), l)!;
    assert.deepEqual(odd.turns.map((x) => x.firstSound), [null, null]);
    assert.equal(odd.firstSound, null, "no first-sound row when measuredFirstSoundTurns = 0");

    // Voice-mode call with turnsWithoutAgent: red, beside the failures.
    const voice = detail(times([{ agentMs: 500, replyMs: 800 }, {}], { mode: "voice", totalTurns: 2, measuredAgentTurns: 1, measuredReplyTurns: 1, turnsWithoutAgent: 1, p50AgentMs: 500, maxAgentMs: 500, p50ReplyMs: 800, maxReplyMs: 800 }));
    const vh = await callPage(l, voice.id, deps({ call: voice }).d);
    assert.match(vh, /data-note="withoutAgentVoice" data-tone="red"/, `${l}: detail voice → red`);
    assert.doesNotMatch(vh, /data-truncated/, `${l}: every turn listed → no truncation line`);
    const leadCall = detail(times([{}], { mode: null, totalTurns: 1, turnsWithoutAgent: 1 }));
    const lh = await callPage(l, leadCall.id, deps({ call: leadCall }).d);
    assert.match(lh, /data-note="withoutAgentLead" data-tone="neutral"/, `${l}: detail null mode → neutral`);
    const lt = lh.slice(lh.indexOf('id="vx-calls-times"'), lh.indexOf('id="vx-calls-turns"'));
    assert.doesNotMatch(lt, NO_FIGURE, `${l}: 0 measured → no p50 / max in the detail`);
    assert.equal((text(lt).match(l === "fr" ? /aucun tour mesuré \(1 tour\)/g : /no measured turn \(1 turn\)/g) ?? []).length, 2, `${l}: reply and agent rows say "aucun tour mesuré"`);

    // A null call (old call, no client agent): one "non mesuré", no figure, no method claim.
    const old = detail(null, { summary: null, transcript: [] });
    const oh = await callPage(l, old.id, deps({ call: old }).d);
    assert.match(oh, /data-measured="no"/);
    assert.ok(text(oh).includes(t.detail.none) && text(oh).includes(NM), `${l}: null call → ${NM}`);
    assert.doesNotMatch(text(oh).replace(/\d{1,2}:\d{2}/g, ""), /\d[,.]\d\d\s?s\b/, `${l}: no figure on a null call`);
    assert.doesNotMatch(oh, /vx-calls-turns/, `${l}: no turn table`);

    // > 50 turns: "50 premiers tours sur 73"; figures still the summary's.
    const fifty = detail(times(Array.from({ length: 50 }, () => ({ agentMs: 600, replyMs: 900 })), { totalTurns: 73, measuredAgentTurns: 73, measuredReplyTurns: 73, p50AgentMs: 600, maxAgentMs: 4200, p50ReplyMs: 900, maxReplyMs: 4501 }));
    const fh = await callPage(l, fifty.id, deps({ call: fifty }).d);
    assert.ok(text(fh).includes(l === "fr" ? "50 premiers tours sur 73" : "First 50 turns of 73"), `${l}: >50 turns`);
    assert.ok(fh.includes(`data-figure="${formatSeconds(4501, l)}"`), `${l}: max from the summary (beyond the 50 listed)`);
    assert.equal((fh.match(/data-turn="/g) ?? []).length, 50);
  }
  console.log("  ✓ list + detail: headline reply, null → non mesuré, counts > 0 only, mode label, discarded detail-only, summary not recomputed, 50-turn line, pills");

  // ── 9. Pages: auth, 404, noindex, h1, empty state, paging ─────────────
  for (const l of VOX_LOCALES) {
    const none = deps({ userId: null }).d;
    for (const run of [() => renderCallsPage(l, {}, none), () => renderCallPage(l, uuid(), none)]) {
      assert.match(await thrown(run), new RegExp(`^NEXT_REDIRECT;[a-z]+;/${l}/connexion;30[37];`), `${l}: no session → /${l}/connexion`);
    }
    assert.match(await thrown(() => renderCallsPage(l, {}, deps({ page: null }).d)), new RegExp(`/${l}/connexion`), `${l}: no account → sign-in`);
    const foreign = deps({ call: null });
    assert.match(await thrown(() => renderCallPage(l, uuid(), foreign.d)), /NEXT_HTTP_ERROR_FALLBACK;404/, `${l}: not the account's call → 404`);
    const bad = deps({ call: detail(RICH) });
    assert.match(await thrown(() => renderCallPage(l, "not-a-uuid", bad.d)), /NEXT_HTTP_ERROR_FALLBACK;404/, `${l}: bad id → 404`);
    assert.equal(bad.seen.call.length, 0, "a bad id never reaches the reader");
    // The detail asks the reader for THIS account's call.
    const own = deps({ call: detail(RICH) });
    const id = uuid();
    await callPage(l, id, own.d);
    assert.deepEqual(own.seen.call, [{ userId: "user-mock", id }]);

    for (const meta of [await listMeta({ params: Promise.resolve({ locale: l }) }), await callMeta({ params: Promise.resolve({ locale: l, id }) })]) {
      assert.deepEqual(meta.robots, { index: false, follow: false }, `${l}: noindex`);
      assert.ok(String(meta.title).length > 0 && String(meta.description).length > 0);
    }

    // Empty state + one h1 + the nav.
    const empty = await listPage(l, deps({ list: listOf([]) }).d);
    assert.match(empty, /data-calls="empty"/);
    assert.ok(text(empty).includes(C(l).empty.title) && empty.includes(`href="/${l}/compte/agents"`), `${l}: empty state`);
    assert.equal((empty.match(/<h1\b/g) ?? []).length, 1);
    assert.match(empty, new RegExp(`<a(?=[^>]*aria-current="page")(?=[^>]*data-section="calls")[^>]*href="/${l}/compte/appels"`), `${l}: nav, current = calls`);
    assert.doesNotMatch(empty, /<table/, `${l}: no table when empty`);

    // Paging: the API's nextCursor → "older"; a cursor page → "back to the latest".
    const period = { since: new Date("2026-10-31T00:00:00.000Z"), until: new Date("2026-11-30T00:00:00.000Z") };
    const cur = encodeCursor({ period, createdAt: "2026-11-20T10:00:00.000000Z", id: uuid() });
    const first = await listPage(l, deps({ list: listOf([item()], cur) }).d);
    assert.ok(first.includes(`href="/${l}/compte/appels?cursor=${encodeURIComponent(cur)}"`), `${l}: older link carries the API cursor`);
    assert.ok(!text(first).includes(C(l).list.newest));
    const p2 = deps({ list: listOf([item()]) });
    const second = await listPage(l, p2.d, { cursor: cur });
    assert.ok(text(second).includes(C(l).list.newest) && !text(second).includes(C(l).list.older), `${l}: last page`);
    const q = p2.seen.list[0] as { cursor: { id: string }; period: { since: Date } };
    assert.equal(q.cursor.id, decodeCursor(cur)!.id, "the cursor is passed through");
    assert.equal(q.period.since.toISOString(), period.since.toISOString(), "a cursor carries its period");
  }
  // listQuery: ?jours= among 30 | 90 | 365, else 30; a bad or filtered cursor = first page.
  const now = new Date("2026-11-30T12:00:00.000Z");
  const days = (sp: Record<string, string>) => Math.round((listQuery(sp, now).period.until.getTime() - listQuery(sp, now).period.since.getTime()) / 86_400_000);
  assert.equal(days({}), 30);
  assert.equal(days({ jours: "90" }), 90);
  assert.equal(days({ jours: "365" }), 365);
  assert.equal(days({ jours: "400" }), 30);
  assert.equal(listQuery({ cursor: "garbage" }, now).cursor, null);
  const filtered = encodeCursor({ period: { since: new Date("2026-11-01T00:00:00Z"), until: now }, createdAt: "2026-11-20T10:00:00.000000Z", id: uuid(), outcome: "booked" });
  assert.equal(listQuery({ cursor: filtered }, now).cursor, null, "an outcome-filtered cursor is not this list's");
  // The real reader: the API's (lib/calls/query.ts), detail read with admin = false.
  const src = code(read("app/vox-site/[locale]/compte/_calls/source.ts"));
  assert.match(src, /import\("@\/lib\/calls\/query"\)/);
  assert.match(src, /getCallDetail\(userId, id, \{ admin: false \}\)/);
  assert.match(src, /outcome: null/);
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  assert.match(await thrown(() => renderCallsPage("fr", {}, deps().d)), /NEXT_HTTP_ERROR_FALLBACK;404/, "reception site → 404");
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.match(await thrown(() => renderCallsPage("he", {}, deps().d)), /NEXT_HTTP_ERROR_FALLBACK;404/, "no Hebrew on vox → 404");
  console.log("  ✓ pages: auth, 404s, noindex, one h1, empty state, the API's paging and period");

  // ── 10. Isolation + the copy ───────────────────────────────────────────
  const CALLS_DIR = path.join("app", "vox-site", "[locale]", "compte");
  const importsCalls = (src: string) => /["'](?:[^"']*\/_calls\/[^"']*|@\/messages\/vox\/calls\/[^"']*)["']/.test(code(src));
  const offenders = voxSources(ROOT)
    .filter((s) => importsCalls(s.src))
    .map((s) => path.relative(ROOT, s.file))
    .filter((f) => !f.startsWith(CALLS_DIR + path.sep));
  assert.deepEqual(offenders, [], "only the compte/ tree imports the figure module and its copy");
  // No public vox page (anything outside compte/) imports from compte/ at all.
  const publicToAccount = voxSources(ROOT)
    .filter((s) => s.file.includes(`${path.sep}app${path.sep}vox-site${path.sep}`) && !path.relative(ROOT, s.file).startsWith(CALLS_DIR + path.sep))
    .filter((s) => /["'][^"']*\/compte\/[^"']*["']/.test(code(s.src)))
    .map((s) => path.relative(ROOT, s.file));
  assert.deepEqual(publicToAccount, [], "no public vox page imports the customer space");
  for (const f of ["components/vox/sections.tsx", "app/vox-site/[locale]/page.tsx", "app/vox-site/[locale]/tarifs/page.tsx", "app/vox-site/[locale]/fonctionnement/page.tsx", "app/vox-site/[locale]/aide/page.tsx", "app/vox-site/[locale]/layout.tsx"]) {
    assert.ok(!importsCalls(read(f)), `${f}: no calls import`);
  }
  // Mutant: a public page importing the figures is caught.
  assert.ok(importsCalls(`import { formatSeconds } from "../compte/_calls/figures";`) && importsCalls(`import fr from "@/messages/vox/calls/fr.json";`));
  // The calls copy is not in VOX_MESSAGES (shipped on every vox page).
  for (const l of VOX_LOCALES) assert.doesNotMatch(JSON.stringify(VOX_MESSAGES[l]), /VoxCalls|\bp50\b|Délai habituel|Typical delay|tours mesurés|turns? measured|measured turn|non mesuré/, `${l}: calls copy not in VOX_MESSAGES`);
  // The copy: fr/en parity, no figure outside ICU args, no ms / median / p95.
  const flat = (o: unknown, pre = ""): [string, string][] =>
    typeof o === "string" ? [[pre, o]] : Object.entries(o as object).flatMap(([k, v]) => flat(v, pre ? `${pre}.${k}` : k));
  const keys = (l: VoxLocale) => flat(VOX_CALLS_MESSAGES[l]).map(([k]) => k).sort();
  assert.deepEqual(keys("en"), keys("fr"), "fr/en parity");
  for (const l of VOX_LOCALES) {
    for (const [k, v] of flat(VOX_CALLS_MESSAGES[l])) {
      const bare = v.replace(/\{[a-zA-Z]+\}/g, "").replace(/\{[a-zA-Z]+, plural,[^]*$/, (m) => m.replace(/=0|#|\{[a-zA-Z]+\}/g, ""));
      assert.doesNotMatch(bare, /\d/, `${l} ${k}: no figure typed in the copy`);
      assert.doesNotMatch(v, /\bms\b|millisec|médiane|median|p50|p95|centile|percentile|%/i, `${l} ${k}: no other measure word`);
      assert.ok(v.trim().length > 0);
    }
  }
  console.log("  ✓ isolation: figures + copy only in compte/; the copy types no figure");

  console.log("vox-calls: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
