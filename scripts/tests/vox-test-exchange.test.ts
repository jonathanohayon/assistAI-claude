// 25/12: under a passed test, the question asked and the agent's answer (npx tsx scripts/tests/vox-test-exchange.test.ts).
// The agent wrote the answer: shown as text whatever it holds, only while its test still counts, never kept.
import assert from "node:assert/strict";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxMessages } from "../../components/vox/i18n";
import { TestExchange } from "../../components/vox/TestExchange";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { createConnectorEditor } from "../../lib/connectors/client/connector-editor-store";
import { testOutcome, type FetchLike, type TestState } from "../../lib/connectors/client/connector-requests";
import { createWizard } from "../../lib/connectors/client/wizard-store";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const WORDS = {
  fr: { question: "Question posée\u00a0:", answer: "Votre agent a répondu\u00a0:", demo: "L&#x27;agent de démo a répondu\u00a0:" },
  en: { question: "Question asked:", answer: "Your agent answered:", demo: "The demo agent answered:" },
} as const;
const draw = (l: "fr" | "en", test: TestState, demo = false) => renderToStaticMarkup(h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(TestExchange, { test, demo })));

const said = { question: "Livrez-vous le samedi ?", answer: 'Oui <b onclick="x()">samedi</b> https://boutique.example.com/a <a href="https://boutique.example.com">ici</a>' };
const pass = { ok: true, ms: 300, mode: "lead", lastTestAt: "2026-12-25T12:00:00.000Z" };

async function main() {
  // ── 1. What is read from the answer ──
  assert.deepEqual(testOutcome(200, { ...pass, exchange: said }), { kind: "ok", ms: 300, exchange: said });
  for (const bad of [undefined, null, "x", {}, { question: "q" }, { question: "q", answer: 3 }, { question: " ", answer: "a" }, { question: "q", answer: " " }]) {
    assert.deepEqual(testOutcome(200, { ...pass, exchange: bad }), { kind: "ok", ms: 300 }, `not the shape: ${JSON.stringify(bad)}`);
  }
  assert.ok(!JSON.stringify([testOutcome(200, { ok: false, reason: "timeout", exchange: said }), testOutcome(429, { exchange: said })]).includes("samedi"), "only a passed test");

  // ── 2. On screen: text only ──
  for (const l of ["fr", "en"] as const) {
    const html = draw(l, { kind: "ok", ms: 300, exchange: said });
    assert.ok(html.includes(`${WORDS[l].question} <bdi>Livrez-vous le samedi ?</bdi>`) && html.includes(`${WORDS[l].answer} <bdi>`), `${l}: both lines`);
    assert.ok(!/<(a|b)[ >]/.test(html) && html.includes("&lt;b onclick=") && html.includes("&lt;a href="), `${l}: a tag and a link stay characters`);
    assert.ok(draw(l, { kind: "ok", ms: 300, exchange: said }, true).includes(WORDS[l].demo), `${l}: the demo agent is named`);
    for (const none of [null, "running", "mode_changed", { kind: "ok", ms: 300 }, { kind: "failed", reason: "timeout" }] as TestState[]) assert.equal(draw(l, none), "", `${l}: nothing for ${JSON.stringify(none)}`);
  }

  // ── 3. Gone with the test it came from, never in the draft ──
  const agent = { id: "a1", name: "atelier", mode: "lead" as const, enabled: true, derived: false, secretSet: true, state: "online" as const, lastTestAt: null, lastTestOk: null };
  const server = (async (url: string, init?: { method?: string }) =>
    new Response(JSON.stringify(String(url).endsWith("/test") ? { ...pass, exchange: said } : { connector: { ...agent, id: "a1" }, generatedSecret: "mock" }), { status: init?.method === "POST" && !String(url).endsWith("/test") ? 201 : 200 })) as unknown as FetchLike;
  const held = (s: { test: TestState }) => JSON.stringify(s.test ?? null).includes("samedi");
  const edits: [string, (e: ReturnType<typeof createConnectorEditor>) => Promise<void>][] = [
    ["address", async (e) => (e.setUrl("https://autre.example.com/x"), e.save())],
    ["role", async (e) => (e.setMode("voice"), e.save())],
    ["secret", (e) => e.confirmRegenerate()],
  ];
  for (const [what, change] of edits) {
    const e = createConnectorEditor({ connector: agent, writable: true, fetchImpl: server, saved: { url: "https://agent.example.com/x" } });
    await e.runTest("fr");
    assert.ok(held(e.get()), "shown after a pass");
    assert.ok(!JSON.stringify([e.get().draft, e.get().base, e.get().connector]).includes("samedi") && !e.get().dirty, "never in what is typed, saved or unsaved");
    await change(e);
    assert.ok(!held(e.get()), `another ${what} → gone`);
  }
  const w = createWizard({ writable: true, numbersOpen: false, allowedPorts: [443], voiceIds: [], fetchImpl: server, initialUrl: "https://agent.example.com/x" });
  w.setName("atelier");
  await w.submitDetails();
  await w.submitDetails();
  await w.runTest("fr");
  assert.ok(held(w.get()) && !JSON.stringify([w.get().draft, w.get().base]).includes("samedi"), "the set-up holds it too, outside the draft");
  w.back();
  w.setUrl("https://autre.example.com/x");
  await w.submitDetails();
  assert.ok(!held(w.get()), "the set-up: another address → gone");
  console.log("vox-test-exchange: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
