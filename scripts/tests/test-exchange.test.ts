// The connection test's question and answer (lib/connectors/test-exchange.ts):
// the cleaning, the demo's own question, and the field handed over by the
// signed test (lib/tools/client-agent-test.ts). The route's rules (whose
// session, nothing stored) are in connectors-write-db.test.ts, 8b.
// Run with:  npx tsx scripts/tests/test-exchange.test.ts
import assert from "node:assert/strict";

import { demoTestQuestion, exchangeAnswer, EXCHANGE_ANSWER_MAX } from "../../lib/connectors/test-exchange";
import type { DemoPublished } from "../../lib/demo-agent/contract";
import { handleSampleAgent, type SampleAgentDeps } from "../../lib/sample-agent-handler";
import { SAMPLE_AGENT_URL, SAMPLE_QUESTIONS } from "../../lib/sample-agent";
import { clientAgentTestQuestion, diagnoseClientAgent, runClientAgentTest, runPublicAgentTest, type TestFetch } from "../../lib/tools/client-agent-test";

const reply = (status: number, body: string) => ({ status, headers: {}, body: Buffer.from(body) }) as never;

async function main() {
  // 1. Cleaning.
  const HTML = '<b>Oui</b> <a href="https://x.example.com">ici</a> <script>alert(1)</script>';
  assert.equal(exchangeAnswer(HTML), HTML, "markup and links: the same characters, nothing interpreted");
  assert.equal(exchangeAnswer("  9 h\n\n\tà \u202e18\u200b h\u0000 "), "9 h à 18 h", "one line; control, invisible and direction characters gone");
  assert.equal(exchangeAnswer("משעה 9 עד 18"), "משעה 9 עד 18");
  for (const blank of ["", "   ", "\n\t", "\u200b\u200e\ufeff", "\u202e \u0007", "…", "\ud800"]) assert.equal(exchangeAnswer(blank), null, JSON.stringify(blank));
  assert.equal(exchangeAnswer("a".repeat(EXCHANGE_ANSWER_MAX))!.length, EXCHANGE_ANSWER_MAX, "at the limit: whole");
  const cut = exchangeAnswer("é😀".repeat(400))!;
  assert.deepEqual([[...cut].length, cut.endsWith("…"), cut.isWellFormed()], [EXCHANGE_ANSWER_MAX, true, true], "longer: cut, visibly, never inside a character");

  // 2. The demo's own question.
  const published = {
    prepared: { name: "Mock", questions: { fr: [{ question: "Vous livrez ?", answer: "Oui." }], en: [{ question: "Do you deliver?", answer: "Yes." }] } },
  } as unknown as DemoPublished;
  const none = async () => null;
  for (const l of ["fr", "en", "he"] as const) assert.equal(await demoTestQuestion(SAMPLE_AGENT_URL, l, none), SAMPLE_QUESTIONS[l].budget);
  assert.equal(await demoTestQuestion(SAMPLE_AGENT_URL, "fr", async () => published), "Vous livrez ?");
  assert.equal(await demoTestQuestion(SAMPLE_AGENT_URL, "en", async () => published), "Do you deliver?");
  assert.equal(await demoTestQuestion(SAMPLE_AGENT_URL, "he", async () => published), null, "no Hebrew question in a published text: the general one");
  assert.equal(await demoTestQuestion(SAMPLE_AGENT_URL, "fr", async () => Promise.reject(new Error("down"))), SAMPLE_QUESTIONS.fr.budget);
  for (const other of ["https://bot.example.com/hook", `${SAMPLE_AGENT_URL}/`, `${SAMPLE_AGENT_URL}?x=1`]) {
    assert.equal(await demoTestQuestion(other, "fr", async () => assert.fail("not read")), null, other);
  }

  // 3. The demo passes with its new question exactly as with the general one.
  const deps = { consume: async () => ({ ok: true }), onLimiterDown() {}, ipKey: () => "mock", safeEqual: () => false } as unknown as SampleAgentDeps;
  const demo: TestFetch = async (url, init) => {
    const r = await handleSampleAgent(new Request(url, { method: "POST", headers: init.headers as Record<string, string>, body: init.body as string }), deps);
    return reply(r.status, await r.text());
  };
  for (const language of ["fr", "en", "he"] as const) {
    const run = async (question?: string) => {
      let heard = "";
      const r = await runClientAgentTest({ url: SAMPLE_AGENT_URL, secret: null, language, question }, { fetch: demo, now: () => 0, onAnswer: (a) => void (heard = a) });
      return { r, heard };
    };
    const own = (await demoTestQuestion(SAMPLE_AGENT_URL, language, none))!;
    const [before, after] = [await run(), await run(own)];
    assert.deepEqual(after.r, before.r, `${language}: the same verdict`);
    assert.equal(after.r.ok, true);
    assert.match(after.heard, /400/, `${language}: it answers the question (the budget it was given)`);
    assert.ok(!/400/.test(before.heard), `${language}: presence, the general question got a general answer`);
  }

  // 4. The field a call speaks, in both roles; the results never carry it.
  const url = "https://bot.example.com/hook";
  for (const mode of ["lead", "voice"]) {
    for (const [body, spoken] of [
      ['{"answer":" Marker ","reply":"old","debug":"internal"}', "Marker"],
      ['{"reply":"Marker"}', "Marker"],
      ['{"answer":"","reply":"Marker"}', null],
      ['{"debug":"Marker"}', null],
    ] as const) {
      const heard: string[] = [];
      const r = await runClientAgentTest({ url, secret: null, language: "fr", mode }, { fetch: async () => reply(200, body), onAnswer: (a) => void heard.push(a) });
      assert.deepEqual([r.ok, heard], [spoken !== null, spoken === null ? [] : [spoken]], `${mode}: ${body}`);
      assert.ok(!JSON.stringify(r).includes("Marker"));
    }
    const failed = await runClientAgentTest({ url, secret: null, language: "fr", mode }, { fetch: async () => reply(500, '{"answer":"Marker"}'), onAnswer: () => assert.fail("a failed test hands nothing over") });
    assert.equal(failed.ok, false);
  }

  // 5. The hourly check and the public test: the general question, today's shapes.
  const sent: string[] = [];
  const seen: TestFetch = async (_u, i) => (sent.push(JSON.parse(i.body as string).question), reply(200, '{"answer":"Marker"}'));
  assert.deepEqual(await diagnoseClientAgent({ url, secret: null, language: "fr" }, { fetch: seen, now: () => 0 }), { ok: true, ms: 0, mode: "lead", budgetMs: 2500 });
  assert.deepEqual(await runPublicAgentTest({ url, language: "fr" }, { fetch: seen, now: () => 0 }), { ok: true, ms: 0 });
  assert.deepEqual(sent, [clientAgentTestQuestion("fr"), clientAgentTestQuestion("fr")]);

  console.log("test-exchange: OK");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
