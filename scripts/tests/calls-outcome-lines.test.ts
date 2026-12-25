// The call's empty reason on the reception Calls page AND the vox "Appels"
// pages (list + detail). The server sets CallLine.emptyReason ("unavailable" |
// "no_conversation", the key ABSENT for a normal call); lib/calls/summary-slot.ts
// turns it into what the summary slot and the list line say:
//   1. "unavailable" → « L'assistant vocal a été momentanément indisponible. »
//      (list + detail; ONE key on reception: DashboardLogs.assistantUnavailable);
//   2. "no_conversation" OR an empty transcript → « Pas de résumé : aucune
//      conversation enregistrée. » (detail) / « Sans conversation » (list);
//   3. summary "" and older than SUMMARY_PENDING_MAX_MS → « Résumé indisponible. »;
//   4. summary "" and recent → « Résumé en cours… » (as before);
//   5. else the summary.
// Plus: a normal call (key absent) renders BYTE-IDENTICAL to the base's render
// of the same mocks (fixtures/call-outcome/null-main.json, captured on
// origin/feat/call-outcome-unavailable 0ff14ecf before any FE change; 25/12:
// in vox's two detail pages the same blocks were moved, summary and transcript
// first, by cutting the captured text, not by rendering it again); no
// supplier name anywhere; « Résumé en cours… » never shows once a reason is set.
// "now" is injected (mock clock). Mutants: listed in the PR / commit; each
// one fails this file. Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/calls-outcome-lines.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { VOX_CALLS_MESSAGES } from "../../app/vox-site/[locale]/compte/_calls/copy";
import type { CallDetailResponse, CallEmptyReason } from "../../lib/calls/contract";
import { lineNotice, SUMMARY_PENDING_MAX_MS, summarySlot } from "../../lib/calls/summary-slot";
import {
  CREATED_AT,
  detail,
  item,
  line,
  NOW_RECENT,
  nullCases,
  receptionDetail,
  receptionRow,
  voxDetail,
  voxList,
} from "./lib/call-outcome-render";

// The byte-identical fixture (null-main.json) was captured in Asia/Jerusalem
// and the rows print the call's local time: pin that zone so the comparison
// holds under any TZ the suite runs in (npm test runs in Jerusalem AND UTC).
// Node applies a TZ assignment at once; nothing renders before this line.
process.env.TZ = "Asia/Jerusalem";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");

const RECEPTION = ["fr", "en", "he"] as const;
const VOX = ["fr", "en"] as const;
const created = new Date(CREATED_AT).getTime();
const at = (ms: number) => new Date(created + ms);
const OLD = at(SUMMARY_PENDING_MAX_MS + 1);
const SUPPLIERS = /openai|xai|x\.ai|gemini|grok|google|anthropic|claude|elevenlabs|deepgram|cartesia|azure|mistral/i;

let failures = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures++;
    console.error(`  ✗ ${name}\n    ${(e as Error).message.split("\n").slice(0, 8).join("\n    ")}`);
  }
}

// ── The words ────────────────────────────────────────────────────────────
const R = (l: string) => messages(l).Calls;
const UNAVAILABLE = (l: string) => messages(l).DashboardLogs.assistantUnavailable as string;
const V = (l: (typeof VOX)[number]) => VOX_CALLS_MESSAGES[l].VoxCalls.notice;
const PENDING_WORDS = [...RECEPTION.map((l) => R(l).summaryPending as string), ...VOX.map((l) => V(l).pending)];

// ── The mocks: one per case ──────────────────────────────────────────────
const empty: Partial<CallDetailResponse> = { summary: "", hasSummary: false, transcript: [], hasTranscript: false };
const withReason = (r: CallEmptyReason, over: Partial<CallDetailResponse> = {}) => detail({ ...empty, emptyReason: r, ...over });
const CASES = {
  unavailable: withReason("unavailable"),
  noConversation: withReason("no_conversation"),
  /** No server reason (an older server, or a refused call before the field): the transcript decides. */
  emptyTranscript: detail({ ...empty }),
  /** The server's reason alone decides (call_skipped_empty), whatever turns were stored. */
  skippedWithTurns: detail({ summary: "", hasSummary: false, emptyReason: "no_conversation" }),
  missing: detail({ summary: "", hasSummary: false }),
  pending: detail({ summary: "", hasSummary: false }),
  summary: detail(),
};

test("the rule: the five cases, in order, with the 2-minute boundary", () => {
  assert.equal(SUMMARY_PENDING_MAX_MS, 120_000);
  assert.equal(summarySlot(CASES.unavailable, NOW_RECENT), "unavailable");
  // "unavailable" wins over everything, a summary included.
  assert.equal(summarySlot(detail({ emptyReason: "unavailable" }), NOW_RECENT), "unavailable");
  assert.equal(summarySlot(CASES.noConversation, NOW_RECENT), "no_conversation");
  assert.equal(summarySlot(CASES.noConversation, OLD), "no_conversation");
  assert.equal(summarySlot(CASES.emptyTranscript, NOW_RECENT), "no_conversation");
  assert.equal(summarySlot(CASES.emptyTranscript, OLD), "no_conversation");
  assert.equal(summarySlot(CASES.skippedWithTurns, NOW_RECENT), "no_conversation");
  // An unreadable stored transcript is still a conversation.
  assert.equal(summarySlot(detail({ ...empty, transcriptRaw: '{"x":1}' }), NOW_RECENT), "pending");
  assert.equal(summarySlot(CASES.pending, at(0)), "pending");
  assert.equal(summarySlot(CASES.pending, at(SUMMARY_PENDING_MAX_MS)), "pending");
  assert.equal(summarySlot(CASES.missing, at(SUMMARY_PENDING_MAX_MS + 1)), "missing");
  assert.equal(summarySlot(CASES.summary, OLD), "summary");
  // The list: only a "conversation" line changes.
  assert.equal(lineNotice(line({ emptyReason: "unavailable", hasTranscript: false })), "unavailable");
  assert.equal(lineNotice(line({ emptyReason: "no_conversation", hasTranscript: false })), "no_conversation");
  assert.equal(lineNotice(line({ hasTranscript: false })), "no_conversation");
  assert.equal(lineNotice(line()), null);
  assert.equal(lineNotice(line({ outcome: "booked", hasTranscript: false })), null);
});

test("a normal call (emptyReason ABSENT) renders byte-identical to the base", () => {
  const before = JSON.parse(read("scripts/tests/fixtures/call-outcome/null-main.json")) as Record<string, string>;
  assert.ok(!("emptyReason" in line()) && !("emptyReason" in detail()) && !("emptyReason" in item()), "mocks carry no key");
  const now = nullCases();
  assert.deepEqual(Object.keys(now).sort(), Object.keys(before).sort());
  for (const k of Object.keys(before)) assert.equal(now[k], before[k], `${k} changed`);
});

// ── Reception ────────────────────────────────────────────────────────────
for (const l of RECEPTION) {
  test(`reception list (${l}): the unavailable line, the calm empty badge, the usual badge`, () => {
    const u = receptionRow(l, line({ emptyReason: "unavailable", hasTranscript: false, hasSummary: false }));
    assert.match(u, /data-notice="unavailable"/);
    // The list says it SHORT (the full sentence would take 3 lines at 390 px); the detail says it in full.
    assert.ok(text(u).includes(R(l).noticeUnavailableShort), "short unavailable label");
    assert.ok(!text(u).includes(UNAVAILABLE(l)), "never the full sentence on the list");
    assert.ok(!text(u).includes(R(l).outcome_conversation), "no Conversation badge");
    for (const nc of [line({ emptyReason: "no_conversation", hasTranscript: false, hasSummary: false }), line({ hasTranscript: false })]) {
      const html = receptionRow(l, nc);
      assert.match(html, /data-notice="no_conversation"/);
      assert.ok(text(html).includes(R(l).noticeNoConversation));
      assert.ok(!text(html).includes(UNAVAILABLE(l)) && !text(html).includes(R(l).noticeUnavailableShort));
    }
    // Calm: the grey, never the red of an error.
    for (const html of [u, receptionRow(l, line({ hasTranscript: false }))]) {
      assert.match(html, /data-notice="[a-z_]+" class="[^"]*bg-\[#f1f5f9\] text-\[#475569\]/);
      assert.ok(!/#fee2e2|#991b1b|role="alert"/.test(html), "no alert style");
    }
    const normal = receptionRow(l, line());
    assert.ok(!normal.includes("data-notice"));
    assert.ok(text(normal).includes(R(l).outcome_conversation));
  });

  test(`reception detail (${l}): the five cases`, () => {
    const slotOf = (d: CallDetailResponse, now = NOW_RECENT) => text(receptionDetail(l, d, now));
    const u = slotOf(CASES.unavailable);
    assert.ok(u.includes(UNAVAILABLE(l)), "the full sentence on the detail");
    assert.ok(!u.includes(R(l).noticeUnavailableShort), "not the short label on the detail");
    for (const d of [CASES.noConversation, CASES.emptyTranscript]) {
      const html = receptionDetail(l, d, OLD);
      assert.match(html, /data-summary-slot="no_conversation"/);
      assert.ok(text(html).includes(R(l).summaryNoConversation));
      // Kept: "nothing was done" (a different fact). Dropped: the second "no conversation" line.
      assert.ok(text(html).includes(R(l).doneNothing));
      assert.ok(!text(html).includes(R(l).noTranscript), "no conversation said twice");
      assert.ok(!text(html).includes(R(l).conversationTitle), "no empty conversation block");
    }
    assert.ok(text(receptionDetail(l, CASES.skippedWithTurns, NOW_RECENT)).includes(R(l).summaryNoConversation));
    // The unavailable call keeps "no conversation saved": a different fact from the assistant's.
    assert.ok(u.includes(R(l).noTranscript));
    const missing = receptionDetail(l, CASES.missing, OLD);
    assert.match(missing, /data-summary-slot="missing"/);
    assert.ok(text(missing).includes(R(l).summaryMissing));
    assert.ok(text(receptionDetail(l, CASES.pending, at(SUMMARY_PENDING_MAX_MS))).includes(R(l).summaryPending));
    assert.ok(!text(receptionDetail(l, CASES.pending, at(SUMMARY_PENDING_MAX_MS + 1))).includes(R(l).summaryPending));
    assert.ok(slotOf(CASES.summary, OLD).includes(CASES.summary.summary!));
    // Calm: no alert, no red.
    for (const d of [CASES.unavailable, CASES.noConversation, CASES.missing]) {
      const html = receptionDetail(l, d, OLD);
      assert.ok(!/role="alert"|#991b1b|#fee2e2/.test(html), "no alert style");
      assert.match(html, /data-summary-slot="[a-z_]+" class="mt-1\.5 text-sm text-\[var\(--color-muted-foreground\)\]"/);
    }
  });
}

// ── Vox ──────────────────────────────────────────────────────────────────
for (const l of VOX) {
  test(`vox list (${l}): the reason in words in place of a figure`, () => {
    const html = voxList(l, [
      item({ id: "00000000-0000-4000-8000-0000000000a1", emptyReason: "unavailable", hasTranscript: false, hasSummary: false }),
      item({ id: "00000000-0000-4000-8000-0000000000a2", emptyReason: "no_conversation", hasTranscript: false, hasSummary: false }),
      item({ id: "00000000-0000-4000-8000-0000000000a3", hasTranscript: false, hasSummary: false }),
      item({ id: "00000000-0000-4000-8000-0000000000a4" }),
    ]);
    const row = (id: string) => {
      const i = html.indexOf(`data-call="${id}"`);
      assert.ok(i >= 0, id);
      return html.slice(i, html.indexOf("</tr>", i));
    };
    const a1 = row("00000000-0000-4000-8000-0000000000a1");
    assert.match(a1, /class="vx-calls__none" data-notice="unavailable"/);
    // Short on the list, the full sentence only on the detail.
    assert.ok(text(a1).includes(V(l).listUnavailable), "short label");
    assert.ok(!text(a1).includes(V(l).unavailable), "never the full sentence on the list");
    for (const id of ["00000000-0000-4000-8000-0000000000a2", "00000000-0000-4000-8000-0000000000a3"]) {
      assert.match(row(id), /data-notice="no_conversation"/);
      assert.ok(text(row(id)).includes(V(l).listNoConversation));
    }
    assert.ok(!row("00000000-0000-4000-8000-0000000000a4").includes("data-notice"));
    assert.ok(!/vx-pill--unreachable/.test(a1), "not the red pill");
  });

  test(`vox detail (${l}): the five cases, never a near-empty page`, () => {
    const slot = (d: CallDetailResponse, now = NOW_RECENT) => {
      const html = voxDetail(l, d, now);
      const m = html.match(/<section class="vx-calls__block" aria-labelledby="vx-calls-summary">([\s\S]*?)<\/section>/);
      assert.ok(m, "a summary block, always");
      return m![1];
    };
    const u = slot(CASES.unavailable);
    assert.match(u, /<p class="vx-note" data-summary-slot="unavailable">/);
    assert.ok(text(u).includes(V(l).unavailable));
    for (const d of [CASES.noConversation, CASES.emptyTranscript, CASES.skippedWithTurns]) {
      const s = slot(d, NOW_RECENT);
      assert.match(s, /data-summary-slot="no_conversation"/);
      assert.ok(text(s).includes(V(l).noConversation));
    }
    assert.ok(text(slot(CASES.missing, OLD)).includes(V(l).missing));
    assert.ok(text(slot(CASES.pending, at(SUMMARY_PENDING_MAX_MS))).includes(V(l).pending));
    assert.ok(!text(slot(CASES.pending, at(SUMMARY_PENDING_MAX_MS + 1))).includes(V(l).pending));
    assert.match(slot(CASES.summary, OLD), /<p class="vx-calls__text" dir="ltr">Mock summary/);
  });
}

// ── Across surfaces ──────────────────────────────────────────────────────
function everyRender(): string[] {
  const out: string[] = [];
  const reasons: CallDetailResponse[] = [CASES.unavailable, CASES.noConversation, CASES.emptyTranscript, CASES.skippedWithTurns];
  for (const l of RECEPTION)
    for (const d of reasons)
      for (const now of [NOW_RECENT, OLD]) out.push(receptionDetail(l, d, now), receptionRow(l, d, now));
  for (const l of VOX)
    for (const d of reasons) for (const now of [NOW_RECENT, OLD]) out.push(voxDetail(l, d, now), voxList(l, [item(d)]));
  return out;
}

test("« Résumé en cours… » never shows once a reason is set (or the transcript is empty)", () => {
  for (const html of everyRender()) for (const w of PENDING_WORDS) assert.ok(!text(html).includes(w), `pending words: ${w}`);
});

test("no supplier name: renders and the new words", () => {
  for (const html of everyRender()) assert.ok(!SUPPLIERS.test(text(html)), `supplier in ${text(html).slice(0, 120)}`);
  const words = [
    ...RECEPTION.flatMap((l) => [UNAVAILABLE(l), R(l).noticeUnavailableShort, R(l).noticeNoConversation, R(l).summaryNoConversation, R(l).summaryMissing]),
    ...VOX.flatMap((l) => Object.values(V(l))),
  ];
  for (const w of words) assert.ok(typeof w === "string" && w && !SUPPLIERS.test(w), `supplier / missing word: ${w}`);
});

test("the FR words are the VP's", () => {
  assert.equal(UNAVAILABLE("fr"), "L'assistant vocal a été momentanément indisponible.");
  assert.equal(V("fr").unavailable, UNAVAILABLE("fr"));
  assert.equal(V("en").unavailable, UNAVAILABLE("en"));
  assert.equal(R("fr").summaryNoConversation, "Pas de résumé : aucune conversation enregistrée.");
  assert.equal(V("fr").noConversation, R("fr").summaryNoConversation);
  assert.equal(R("fr").summaryMissing, "Résumé indisponible.");
  assert.equal(V("fr").pending, R("fr").summaryPending);
  // The short list label (the VP's): the same words on reception and vox.
  assert.equal(R("fr").noticeUnavailableShort, "Assistant indisponible");
  assert.equal(R("en").noticeUnavailableShort, "Assistant unavailable");
  assert.equal(V("fr").listUnavailable, R("fr").noticeUnavailableShort);
  assert.equal(V("en").listUnavailable, R("en").noticeUnavailableShort);
  // The HE line stays in ONE key (the VP decides it): reception reads DashboardLogs.assistantUnavailable.
  const he = read("messages/he.json");
  assert.equal(he.split(UNAVAILABLE("he")).length - 1, 1, "the HE line lives in one key");
  assert.ok(!/תמרה/.test(JSON.stringify(R("he"))), "Tamara stays Latin in HE");
});

if (failures) {
  console.error(`\n${failures} failed`);
  process.exit(1);
}
console.log("calls-outcome-lines: all assertions passed");
