// Task F (VP, BE #660): the home's try card with the SAMPLE agent chosen.
//   1. chips: three preset question chips (hours / prices / booking, never
//      address) ONLY with the sample chosen; their words = SAMPLE_QUESTIONS
//      (imported); real <button type="button">, the kit's secondary sm look,
//      aria-pressed on the chosen one; a chip CLICK SENDS its id as
//      `question` at once (VP 14/12, one gesture): no « Tester l'agent »
//      button with the sample, the sample's idle line; while a request is in
//      flight the chips are aria-disabled and a second click sends nothing;
//      the own-URL button (her idle line) sends EXACTLY { url, language };
//   2. bubbles: only when the answer carries `sample`; the hero's bubble
//      classes (question, then answer); the answer is TEXT (a planted
//      "<b>x</b>" renders literally); static (none of the engine's hooks);
//   3. no time line for the sample (ms is always 0), no answered sentence;
//   4. the sample's own 429 → the VP's verbatim sentence + the sign-up link;
//      the ordinary 429 keeps today's sentence;
//   5. a visitor's own address: the card is EXACTLY as in PR 2 (no chips, no
//      bubbles, the timing line), whatever the new props hold;
//   6. the new copy: no figure, no « appel » / "call", no supplier.
// Every sensor is shown RED on a planted mutant.
// Provoked states (declared): globalThis.fetch is replaced by a recorder that
// answers mock bodies (never the network), restored after each drive.
// Mock data only, no DB, no local time. Run with:
//   npx tsx scripts/tests/vox-try-sample.test.ts   (and under TZ=UTC)
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// "react" as the driven client component sees it (the hook driver).
const DRIVER = join(__dirname, "lib", "react-hook-driver.ts");
const DRIVEN = [join("components", "vox", "AgentTester.tsx")];
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const parent = rest[0] as { filename?: string } | undefined;
  if (req === "react" && DRIVEN.some((f) => parent?.filename?.endsWith(f))) return DRIVER;
  return resolveNext.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const dec = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
const textOf = (html: string) => dec(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
/** The same whitespace folding for an expected text (the French « ? » takes a narrow no-break space). */
const ws = (t: string) => t.replace(/\s+/g, " ");
/** A time figure ("1,8 s", "0.0 s", with or without a no-break space). */
const FIGURE = /\d+[,.]\d(?:\s| |&nbsp;)?s\b/;
const CALL_WORD = /\bappel|\bcall/i;
const SUPPLIERS = /openai|grok|xai\b|twilio|livekit|elevenlabs|deepgram|cartesia|gemini|google|anthropic|claude|whatsapp|aitamara/i;
const VP_429 = {
  fr: "Vous avez beaucoup testé l'agent de démo : réessayez dans quelques minutes, ou créez un compte pour l'entendre.",
  en: "You've tried the demo agent a lot: try again in a few minutes, or create an account to hear it.",
} as const;
const VP_LINK = { fr: "créez un compte", en: "create an account" } as const;
const PLANTED = "<b>x</b>";

function check(name: string, fn: () => void) {
  fn();
  console.log(`  ✓ ${name}`);
}

/** The chips of a rendered card: [id, pressed, text, the button's attributes]. */
function chipsOf(html: string) {
  return [...html.matchAll(/<button([^>]*)data-vx-try-question="([a-z0-9]+)"[^>]*>([^<]*)<\/button>/g)].map((m) => ({
    id: m[2],
    attrs: m[0].slice(0, m[0].indexOf(">")),
    pressed: /aria-pressed="true"/.test(m[0]),
    text: dec(m[3]),
  }));
}

/** The bubbles of a rendered card: [who, raw inner HTML]. */
function bubblesOf(html: string) {
  const convo = html.match(/<ol class="vx-try__convo"[^>]*>([\s\S]*?)<\/ol>/);
  if (!convo) return [];
  return [...convo[1].matchAll(/<li class="vx-bubble vx-bubble--(you|agent)"[^>]*>([\s\S]*?)<\/li>/g)].map((m) => ({ who: m[1], inner: m[2] }));
}

/** An answer bubble that rendered HTML instead of text: RED. */
const answerRendersHtml = (html: string) => bubblesOf(html).some((b) => /<b>/.test(b.inner));

async function main() {
  const { VOX_MESSAGES } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  type VoxLocale = (typeof VOX_LOCALES)[number];
  const { voxClientMessages } = await import("../../components/vox/client-messages");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { AgentTester, AgentTesterView, createRetryLock } = await import("../../components/vox/AgentTester");
  type ViewProps = Parameters<typeof AgentTesterView>[0];
  type TesterState = ViewProps["state"];
  const { SAMPLE_AGENT_URL, SAMPLE_QUESTIONS, TRY_QUESTION_IDS } = await import("../../components/vox/sample-agent");
  const { SAMPLE_QUESTION_IDS, sampleAnswer } = await import("../../lib/sample-agent");
  const { runPublicAgentTest, publicAgentTestBody } = await import("../../components/vox/public-agent-test");
  const T = await import("../../components/vox/test-result");
  const { signUpPath } = await import("../../lib/auth/sign-in-path");
  const { copyFigureOffenders } = await import("./lib/vox-source-rules");
  const { driver } = await import("./lib/react-hook-driver-state");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");
  const { setRequestHeaders } = await import("./lib/site-render-harness");

  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const renderPublic = (l: VoxLocale, node: ReactNode) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxClientMessages(l, "public") }, node)));
  const view = (l: VoxLocale, p: Partial<ViewProps>) =>
    renderPublic(l, h(AgentTesterView, { locale: l, url: "https://agent.example.test/v", state: null, onUrl() {}, onSubmit() {}, onChoice() {}, ...p }));
  const answered = (l: VoxLocale, id: (typeof TRY_QUESTION_IDS)[number], answer?: string): TesterState => ({
    kind: "ok",
    ms: 0,
    fitsVoice: true,
    sample: { question: SAMPLE_QUESTIONS[l][id], answer: answer ?? sampleAnswer(SAMPLE_QUESTIONS[l][id], l) },
  });

  // ── 1. The chips ───────────────────────────────────────────────────────────
  console.log("1. the chips");
  check("three chips (budget / milk drinks / a good espresso); the ids are exactly the API's", () => {
    assert.deepEqual([...TRY_QUESTION_IDS], ["budget", "milk", "espresso"]);
    for (const q of TRY_QUESTION_IDS) assert.ok((SAMPLE_QUESTION_IDS as readonly string[]).includes(q), `${q} is an API id`);
    assert.deepEqual([...SAMPLE_QUESTION_IDS], [...TRY_QUESTION_IDS], "every API id is a chip (no API-only id left)");
  });
  for (const l of VOX_LOCALES) {
    check(`${l}: chips only with the sample chosen; their words = SAMPLE_QUESTIONS; real buttons, the kit's secondary sm`, () => {
      const on = view(l, { sampleAgent: true, choice: "sample" });
      const chips = chipsOf(on);
      assert.deepEqual(chips.map((c) => c.id), ["budget", "milk", "espresso"], `${l}: the three chips in order`);
      for (const c of chips) {
        assert.equal(c.text, SAMPLE_QUESTIONS[l][c.id as "budget"], `${l} ${c.id}: the words come from SAMPLE_QUESTIONS`);
        assert.match(c.attrs, /type="button"/, `${l} ${c.id}: a real button that never submits the form`);
        assert.match(c.attrs, /class="vx-btn vx-btn--secondary vx-btn--sm"/, `${l} ${c.id}: the kit's secondary sm`);
        assert.match(c.attrs, /aria-pressed="false"/, `${l} ${c.id}: not pressed before any chip`);
      }
      // VP 14/12: the group's name is an aria-label only (no visible « Choisissez une question »); the instruction sits above the chips
      const ask = VOX_MESSAGES[l].Vox.tryAgent.ask;
      assert.ok(on.includes(`role="group" aria-label="${ask.replace(/'/g, "&#x27;")}"`), `${l}: the group's aria-label`);
      // (the instruction starts with the same words, so: no element whose whole text is the label)
      const labelNode = new RegExp(`>\\s*${ask.replace(/'/g, "&#x27;")}\\s*<`);
      assert.doesNotMatch(on, labelNode, `${l}: no visible group label`);
      assert.match(`<p class="vx-try__ask-label">${ask.replace(/'/g, "&#x27;")}</p>`, labelNode, `${l}: mutant caught: a visible label paragraph`);
      assert.doesNotMatch(on, /vx-try__ask-label/, `${l}: no label paragraph`);
      for (const p of [{ sampleAgent: true, choice: "own" as const }, { sampleAgent: false, choice: "own" as const }, { sampleAgent: false, choice: "sample" as const }]) {
        const html = view(l, p);
        assert.deepEqual(chipsOf(html), [], `${l} ${JSON.stringify(p)}: no chip`);
        assert.doesNotMatch(html, /vx-try__ask|data-vx-try-question/, `${l} ${JSON.stringify(p)}: no chip group`);
      }
      // VP 14/12: the sample state has no « Tester l'agent » button and its own idle line; the own URL keeps both of hers
      const V = VOX_MESSAGES[l].Vox.tryAgent;
      assert.doesNotMatch(on, /type="submit"/, `${l}: no submit button with the sample`);
      assert.ok(!textOf(on).includes(V.start), `${l}: no « ${V.start} » with the sample`);
      assert.ok(textOf(on).includes(V.sampleStatus), `${l}: the sample's idle line`);
      assert.ok(!textOf(on).includes(V.status), `${l}: not the own-URL idle line`);
      for (const sampleAgent of [true, false]) {
        const own = view(l, { sampleAgent, choice: "own" });
        assert.match(own, /<button type="submit"[^>]*>[^<]*<\/button>/, `${l} own: the submit button`);
        assert.ok(textOf(own).includes(V.start), `${l} own: « ${V.start} »`);
        assert.ok(textOf(own).includes(V.status), `${l} own: her idle line`);
        assert.ok(!textOf(own).includes(V.sampleStatus), `${l} own: never the sample's idle line`);
      }
      // in flight: every chip aria-disabled (never `disabled`: focus stays on the pressed chip); settled: none
      const busy = chipsOf(view(l, { sampleAgent: true, choice: "sample", state: "running", question: "milk" }));
      assert.equal(busy.length, 3);
      for (const c of busy) {
        assert.match(c.attrs, /aria-disabled="true"/, `${l} ${c.id}: aria-disabled while in flight`);
        assert.doesNotMatch(c.attrs, /\sdisabled[=\s>]|\sdisabled$/, `${l} ${c.id}: not the disabled attribute (it would drop focus)`);
      }
      for (const c of chipsOf(view(l, { sampleAgent: true, choice: "sample", state: answered(l, "milk"), question: "milk" }))) assert.doesNotMatch(c.attrs, /aria-disabled/, `${l} ${c.id}: enabled once settled`);
      // aria-pressed follows the chosen chip
      for (const q of TRY_QUESTION_IDS) {
        const pressed = chipsOf(view(l, { sampleAgent: true, choice: "sample", question: q, state: answered(l, q) })).filter((c) => c.pressed).map((c) => c.id);
        assert.deepEqual(pressed, [q], `${l}: ${q} pressed alone`);
      }
    });
  }
  // mutant: a chip typed by hand (not SAMPLE_QUESTIONS) is caught
  assert.notEqual("Vos horaires ?", SAMPLE_QUESTIONS.fr.budget, "mutant caught: a typed chip text");

  // ── 2. Driven: what each control sends, what the card shows ───────────────
  console.log("2. driven (mock fetch)");
  const realFetch = globalThis.fetch;
  type Sent = Record<string, unknown>;
  const drive = async (l: VoxLocale, reply: (body: Sent) => { status: number; body: unknown }, steps: (p: () => ViewProps, render: () => string) => Promise<void>, sampleAgent = true, demo: ViewProps["demo"] = null) => {
    const sent: Sent[] = [];
    globalThis.fetch = (async (_u: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Sent;
      sent.push(body);
      const r = reply(body);
      return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;
    driver.store = [];
    let el: ReactElement | null = null;
    const Probe = () => {
      driver.cursor = 0;
      el = AgentTester({ locale: l, sampleAgent, demo }) as ReactElement;
      return el;
    };
    const render = () => renderPublic(l, h(Probe));
    try {
      render();
      await steps(() => (el as unknown as ReactElement).props as ViewProps, render);
    } finally {
      driver.store = null;
      globalThis.fetch = realFetch;
    }
    return sent;
  };
  const sampleReply = (l: VoxLocale, answer?: string) => (b: Sent) => {
    const q = (b.question as (typeof TRY_QUESTION_IDS)[number] | undefined) ?? "budget";
    return { status: 200, body: { ok: true, ms: 0, fitsVoice: true, sample: { question: SAMPLE_QUESTIONS[l][q], answer: answer ?? sampleAnswer(SAMPLE_QUESTIONS[l][q], l) } } };
  };
  for (const l of VOX_LOCALES) {
    for (const q of TRY_QUESTION_IDS) {
      let after = "";
      const sent = await drive(l, sampleReply(l), async (p, render) => {
        await p().onQuestion!(q);
        after = render();
      });
      assert.deepEqual(sent, [{ url: SAMPLE_AGENT_URL, language: l, question: q }], `${l}: the ${q} chip sends its id as question`);
      const b = bubblesOf(after);
      assert.deepEqual(b.map((x) => x.who), ["you", "agent"], `${l} ${q}: two bubbles, the question then the answer`);
      assert.ok(textOf(b[0].inner).includes(ws(SAMPLE_QUESTIONS[l][q])), `${l} ${q}: the caller's bubble = the question`);
      assert.ok(textOf(b[1].inner).includes(ws(sampleAnswer(SAMPLE_QUESTIONS[l][q], l))), `${l} ${q}: the agent's bubble = the mock answer`);
      assert.deepEqual(chipsOf(after).filter((c) => c.pressed).map((c) => c.id), [q], `${l} ${q}: that chip pressed`);
      assert.doesNotMatch(after, FIGURE, `${l} ${q}: no time line`);
    }
    // one gesture: the chip click alone sends (no button step), and a double click sends once
    let busy = "";
    const sentTwice = await drive(l, sampleReply(l), async (p, render) => {
      const first = p().onQuestion!("budget");
      busy = render();
      const second = p().onQuestion!("milk");
      await Promise.all([first, second]);
    });
    assert.deepEqual(sentTwice, [{ url: SAMPLE_AGENT_URL, language: l, question: "budget" }], `${l}: a second click while in flight sends nothing`);
    assert.equal(chipsOf(busy).filter((c) => /aria-disabled="true"/.test(c.attrs)).length, 3, `${l}: the chips are aria-disabled while in flight`);
    assert.doesNotMatch(busy, /type="submit"/, `${l}: still no button in flight`);
    // the own-URL button: exactly { url, language }, no question, never bubbles
    let ownAfter = "";
    const sentButton = await drive(l, () => ({ status: 200, body: { ok: true, ms: 1800, fitsVoice: true } }), async (p, render) => {
      p().onChoice!("own");
      render();
      p().onUrl("https://agent.example.test/v");
      render();
      await p().onSubmit({ preventDefault() {} } as never);
      ownAfter = render();
    });
    assert.deepEqual(sentButton, [{ url: "https://agent.example.test/v", language: l }], `${l}: the own-URL button sends exactly { url, language }`);
    assert.deepEqual(Object.keys(sentButton[0]), ["url", "language"]);
    assert.deepEqual(bubblesOf(ownAfter), [], `${l}: the own answer shows no bubbles`);
    assert.match(ownAfter, FIGURE, `${l}: the own answer keeps its time line`);
    // a visitor's own address never carries a question, even if a chip handler were called
    const sentOwn = await drive(l, () => ({ status: 200, body: { ok: true, ms: 1800, fitsVoice: true } }), async (p, render) => {
      p().onChoice!("own");
      render();
      p().onUrl("https://agent.example.test/v");
      render();
      await p().onQuestion!("milk");
    });
    assert.deepEqual(sentOwn, [{ url: "https://agent.example.test/v", language: l }], `${l}: own address → never a question`);
    // switching choice clears the pressed chip
    await drive(l, sampleReply(l), async (p, render) => {
      await p().onQuestion!("espresso");
      render();
      p().onChoice!("own");
      render();
      p().onChoice!("sample");
      assert.deepEqual(chipsOf(render()).filter((c) => c.pressed), [], `${l}: a new choice resets the chip`);
    });
  }
  // the body: a question only when given
  assert.equal(publicAgentTestBody("u", "fr"), '{"url":"u","language":"fr"}');
  assert.equal(publicAgentTestBody("u", "fr", "milk"), '{"url":"u","language":"fr","question":"milk"}');
  console.log("  ✓ fr/en: each chip click sends its id at once; in flight a second click sends nothing; own button = exactly { url, language }; own address never sends a question; two bubbles with the mock answer");

  // ── 2b. A published demo (lib/demo-agent): its name, its questions, and what a tab left open does ──
  {
    const { tryDemo, publicDemoQuestions, demoQuestionId } = await import("../../lib/demo-agent/public");
    const qa = (n: string) => ({ question: `Question ${n} ?`, answer: `Réponse ${n}.` });
    const published = (name: string, tag: string) =>
      ({
        text: "x",
        at: "2026-12-24T08:00:00.000Z",
        version: 1,
        prepared: { name, greeting: { fr: "f", en: "e" }, questions: { fr: ["un", "deux", "trois"].map((n) => qa(`${n} ${tag}`)), en: ["one", "two", "three"].map((n) => qa(`${n} ${tag}`)) }, names: [] },
      }) as Parameters<typeof tryDemo>[0];
    const option = (html: string) => dec(html.match(/<option value="sample"[^>]*>([^<]*)<\/option>/)![1]);
    const status = (html: string) => textOf(html.match(/role="status">([\s\S]*?)<\/p>/)![1]).trim();
    const A = published("Atelier Exemple", "A");
    const B = published("Comptoir Exemple", "B");
    for (const l of VOX_LOCALES) {
      const V = VOX_MESSAGES[l].Vox.tryAgent;
      const shows = (html: string) => chipsOf(html).map((c) => [c.id, c.text]);
      const coffee = TRY_QUESTION_IDS.map((q) => [q, SAMPLE_QUESTIONS[l][q]]);
      const of = (p: typeof A) => publicDemoQuestions(p)[l].map((q) => [q.id, q.text]);
      // nothing published: the card exactly as before
      assert.equal(tryDemo(null, l), null);
      const plain = view(l, { sampleAgent: true, choice: "sample", demo: null });
      assert.equal(plain, view(l, { sampleAgent: true, choice: "sample" }));
      assert.deepEqual([option(plain), shows(plain)], [V.sample, coffee], `${l}: nothing published → the coffee shop`);
      // published: its name and its own questions, nothing left of the coffee shop
      const on = view(l, { sampleAgent: true, choice: "sample", demo: tryDemo(A, l) });
      assert.deepEqual([option(on), shows(on)], [l === "fr" ? "Démo : Atelier Exemple" : "Demo: Atelier Exemple", of(A)], `${l}: the published demo`);
      assert.doesNotMatch(on, /café|coffee/i, `${l}: no coffee left`);
      assert.match(on, /data-vx-try-published=""/, `${l}: its questions wrap`);
      // several lines in a full pill = its round corner crosses the first and last words (seen at 320 and 390)
      assert.match(readFileSync("app/vox-site/vox.css", "utf8"), /\.vx-try__chips\[data-vx-try-published\] \.vx-btn \{[^}]*border-radius: var\(--vx-radius-card\);/, `${l}: a long question stays inside its button's corners`);
      assert.doesNotMatch(plain, /data-vx-try-published/, `${l}: the coffee shop's chips are drawn as before`);
      // a name: shown whole when it fits the field at 320 px, else « Agent de démo », never cut. Characters are not
      // enough: « Maison Exemple Lyon2 » (20) is 7 px too wide there, « Atelier des Tilleuls » (20) fits.
      const named = (n: string) => `${l === "fr" ? "Démo : " : "Demo: "}${n}`;
      for (const [n, want] of [
        ["Atelier des Tilleuls", named("Atelier des Tilleuls")],
        ["Machines à café", named("Machines à café")],
        ["Maison Dupont", named("Maison Dupont")],
        ["Café des Tilleuls".normalize("NFD"), named("Café des Tilleuls".normalize("NFD"))],
        ["Maison Exemple Lyon2", V.convo.agent],
        ["MAISON EXEMPLE", V.convo.agent],
        ["i".repeat(21), V.convo.agent],
      ] as const)
        assert.equal(option(view(l, { sampleAgent: true, choice: "sample", demo: tryDemo(published(n, "A"), l) })), want, `${l}: ${n}`);
      // a published chip sends ITS id
      const id = demoQuestionId(publicDemoQuestions(A)[l][1].text);
      let html = "";
      const ok = await drive(l, () => ({ status: 200, body: { ok: true, ms: 0, fitsVoice: true, sample: { question: "q", answer: "a" } } }), async (p, render) => {
        await p().onQuestion!(id);
        html = render();
      }, true, tryDemo(A, l));
      assert.deepEqual([ok.map((b) => b.question), bubblesOf(html).length, option(html)], [[id], 2, option(on)], `${l}: the published chip's id is sent`);
      // the tab was open before: 409 → today's questions, one sentence, no name we don't know; the next chip works
      const changed = { status: 409, body: { error: "question_changed", questions: publicDemoQuestions(B) } };
      for (const [from, first] of [[null, "milk"], [A, id]] as const) {
        const sent = await drive(l, () => changed, async (p, render) => {
          await p().onQuestion!(first);
          html = render();
          assert.deepEqual([option(html), shows(html), status(html)], [V.convo.agent, of(B), V.changed], `${l}: today's questions, from ${from ? "another demo" : "the coffee shop"}`);
          assert.deepEqual(chipsOf(html).filter((c) => c.pressed || /aria-disabled/.test(c.attrs)), [], `${l}: free, none pressed`);
          await p().onQuestion!(of(B)[0][0]);
        }, true, tryDemo(from, l));
        assert.deepEqual(sent.map((b) => b.question), [first, of(B)[0][0]]);
      }
      // reading an answer when the demo changes: nothing asks the server until the next pick, so the answer stays; the pick brings the change
      let picks = 0;
      const reading = await drive(l, () => (++picks === 1 ? { status: 200, body: { ok: true, ms: 0, fitsVoice: true, sample: { question: "q", answer: "KEPT" } } } : changed), async (p, render) => {
        await p().onQuestion!(id);
        html = render();
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(render(), html, `${l}: the card doesn't move on its own`);
        assert.ok(textOf(bubblesOf(html)[1].inner).includes("KEPT") && picks === 1, `${l}: the answer is still there, nothing asked`);
        assert.deepEqual(shows(html), of(A));
        await p().onQuestion!(id);
        html = render();
      }, true, tryDemo(A, l));
      assert.deepEqual([reading.length, bubblesOf(html), status(html), shows(html)], [2, [], V.changed, of(B)], `${l}: the change comes with the next pick`);
      // taken back to the coffee shop: the server doesn't know the id (400) → the coffee shop's questions, never « this address can't be read »
      await drive(l, () => ({ status: 400, body: { error: "invalid_body" } }), async (p, render) => {
        await p().onQuestion!(id);
        html = render();
      }, true, tryDemo(A, l));
      assert.deepEqual([option(html), shows(html), status(html)], [V.sample, coffee, V.changed], `${l}: back to the coffee shop`);
      // … a 400 to anything else keeps its own sentence; a 409 we can't read is an ordinary failure
      await drive(l, () => ({ status: 400, body: { error: "invalid_body" } }), async (p, render) => {
        await p().onQuestion!("milk");
        assert.equal(status(render()), V.refused.invalid_body);
      });
      for (const body of [{ error: "question_changed" }, { error: "question_changed", questions: { [l]: [{ id: 1, text: "x" }] } }, { error: "other", questions: publicDemoQuestions(B) }])
        await drive(l, () => ({ status: 409, body }), async (p, render) => {
          await p().onQuestion!("milk");
          html = render();
          assert.ok(status(html) && status(html) !== V.changed, `${l}: an unreadable 409 says it failed`);
          assert.deepEqual(shows(html), coffee);
        });
    }
    console.log("  ✓ fr/en: a published demo shows its name (whole, or « Agent de démo ») and its questions; published or taken back while the tab is open → today's questions and one sentence");
  }

  // ── 3. Bubbles: text, hero classes, static; no time line ──────────────────
  console.log("3. the bubbles");
  for (const l of VOX_LOCALES) {
    check(`${l}: the answer renders as TEXT; the hero's bubble classes; static; no time, no answered sentence`, () => {
      const html = view(l, { sampleAgent: true, choice: "sample", state: answered(l, "milk", PLANTED) });
      assert.ok(html.includes("&lt;b&gt;x&lt;/b&gt;"), `${l}: the planted answer shows literally`);
      assert.equal(answerRendersHtml(html), false, `${l}: no HTML from the answer`);
      assert.doesNotMatch(html, /<b>/, `${l}: no <b> anywhere`);
      // through the driven card too (the real fetch path)
      const b = bubblesOf(html);
      assert.equal(b.length, 2);
      // the hero's classes (HomeHero.tsx: vx-bubble vx-bubble--{who}), but NOT its motion hooks (the engine loops [data-vx-convo] / [data-vx-bubble])
      assert.doesNotMatch(html, /data-vx-convo|data-vx-bubble[=\s>]/, `${l}: static bubbles (no engine hook, nothing under reduce)`);
      // no time line: no figure, no sampleAnswered sentence, the live region holds only the screen-reader answer
      assert.doesNotMatch(html, FIGURE, `${l}: no figure`);
      assert.ok(!textOf(html).includes(l === "fr" ? "L'agent de démo a répondu" : "The demo agent answered"), `${l}: no answered sentence (the bubbles say it)`);
      const res = html.match(/<p class="([^"]+)" id="[^"]+" role="status">([\s\S]*?)<\/p>/)!;
      assert.equal(res[1], "vx-try__res vx-try__res--sample", `${l}: the sample's live region`);
      assert.match(res[2], /^<span class="vx-sr">[^<]*<\/span>$/, `${l}: only the screen-reader line in the live region`);
      assert.ok(dec(res[2]).includes(PLANTED), `${l}: it announces the answer (as text)`);
      // bubbles only with `sample` present: a sample pass without it keeps PR 2's answered line, no bubbles
      const bare = view(l, { sampleAgent: true, choice: "sample", state: { kind: "ok", ms: null, fitsVoice: true } });
      assert.deepEqual(bubblesOf(bare), [], `${l}: no sample payload → no bubbles`);
      assert.ok(textOf(bare).includes(VOX_MESSAGES[l].Vox.tryAgent.sampleAnswered.ok), `${l}: … and PR 2's line`);
      // a malformed sample payload is dropped (never rendered)
      assert.equal(T.sampleOf(T.publicTestOutcome(200, { ok: true, ms: 0, fitsVoice: true, sample: { question: 1, answer: "x" } })), null);
      assert.equal(T.sampleOf(T.publicTestOutcome(200, { ok: true, ms: 0, fitsVoice: true, sample: "x" })), null);
    });
  }
  // presence: the sensor sees a planted answer that renders HTML
  assert.equal(answerRendersHtml('<ol class="vx-try__convo"><li class="vx-bubble vx-bubble--you">q</li><li class="vx-bubble vx-bubble--agent"><b>x</b></li></ol>'), true, "mutant caught: an answer rendered as HTML");
  assert.match("0,0 s", FIGURE, "mutant caught: the sample's 0 ms written as a time");

  // ── 4. The sample's 429 ───────────────────────────────────────────────────
  console.log("4. the 429s");
  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox.tryAgent;
    const viaFetch = async (body: unknown) =>
      runPublicAgentTest(SAMPLE_AGENT_URL, l, (async () => new Response(body === undefined ? null : JSON.stringify(body), { status: 429, headers: { "Retry-After": "60" } })) as typeof fetch);
    const sampleLimited = await viaFetch({ error: "sample_rate_limited" });
    assert.deepEqual(sampleLimited, { kind: "refused", refused: "sample_rate_limited", retryAfterS: 60 }, `${l}: the sample's 429 is told apart, with its Retry-After`);
    assert.deepEqual(await viaFetch({ error: "rate_limited" }), { kind: "refused", refused: "rate_limited" }, `${l}: the ordinary 429`);
    assert.deepEqual(await viaFetch(undefined), { kind: "refused", refused: "rate_limited" }, `${l}: a 429 without a body → ordinary`);
    for (const choice of ["sample", "own"] as const) {
      const html = view(l, { sampleAgent: true, choice, state: sampleLimited, voiceWay: { signupHref: signUpPath("vox", l), micLabel: "m" } });
      const res = html.match(/role="status">([\s\S]*?)<\/p>/)![1];
      assert.equal(textOf(res).trim(), VP_429[l], `${l} ${choice}: the VP's verbatim sentence`);
      assert.match(res, new RegExp(`<a href="/${l}/inscription">${VP_LINK[l]}</a>`), `${l} ${choice}: « ${VP_LINK[l]} » = the sign-up page`);
      // VP 14/12: the link is INSIDE the sentence (text before and after it), and the « hear » line is gone (sample only)
      const [before, after] = dec(res).split(/<a [^>]*>[^<]*<\/a>/);
      assert.ok(before.trim().length > 0 && after.trim().length > 0, `${l} ${choice}: the link sits inside the sentence`);
      if (choice === "sample") assert.doesNotMatch(html, /data-vx-try-hear/, `${l}: no « hear » line in the sample's limit (the same invitation twice)`);
    }
    // without voiceWay the link still goes to the sign-up page
    assert.match(view(l, { sampleAgent: true, choice: "sample", state: sampleLimited }), new RegExp(`<a href="/${l}/inscription">`));
    // the ordinary 429 keeps today's sentence, no link in the live region
    const ordinary = view(l, { sampleAgent: true, choice: "sample", state: { kind: "refused", refused: "rate_limited" } }).match(/role="status">([\s\S]*?)<\/p>/)![1];
    assert.equal(dec(ordinary), V.refused.rate_limited, `${l}: rate_limited → today's sentence`);
    assert.ok(!textOf(ordinary).includes(VP_429[l]), `${l}: never the sample's sentence for the ordinary limit`);
  }
  console.log("  ✓ fr/en: sample_rate_limited → the VP sentence + /{l}/inscription; rate_limited (or no body) → today's sentence");

  // ── 4b. VP 14/12: the instruction, the pressed chip, the limit state ──────
  console.log("4b. VP 14/12: instruction above the chips, the selected chip, the limit lock");
  const instructionAbove = (html: string) => {
    const ins = html.indexOf("data-vx-try-instruction");
    const chips = html.indexOf('class="vx-try__chips"');
    return ins >= 0 && chips > ins && html.indexOf("data-vx-try-question") > ins;
  };
  const limitedState: TesterState = { kind: "refused", refused: "sample_rate_limited", retryAfterS: 60 };
  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox.tryAgent;
    check(`${l}: the instruction above the chips in every sample state (idle, in flight, answered, limited), never a live region`, () => {
      const states: [string, Partial<ViewProps>][] = [
        ["idle", { state: null }],
        ["in flight", { state: "running", question: "milk" }],
        ["answered", { state: answered(l, "milk"), question: "milk" }],
        ["limited", { state: limitedState, question: "budget", locked: true }],
        ["failed", { state: { kind: "failed", reason: "timeout" } }],
      ];
      for (const [name, p] of states) {
        const html = view(l, { sampleAgent: true, choice: "sample", voiceWay: { signupHref: signUpPath("vox", l), micLabel: "m" }, ...p });
        const ins = html.match(/<p class="vx-try__ask-hint" id="([^"]+)" data-vx-try-instruction="">([^<]*)<\/p>/);
        assert.ok(ins, `${l} ${name}: the instruction`);
        assert.equal(dec(ins![2]), V.sampleStatus, `${l} ${name}: its words = tryAgent.sampleStatus`);
        assert.ok(instructionAbove(html), `${l} ${name}: above the chips`);
        assert.equal(html.split(V.sampleStatus.replace(/'/g, "&#x27;")).length - 1, 1, `${l} ${name}: shown once`);
        assert.ok(html.includes(`aria-describedby="${ins![1]}"`), `${l} ${name}: the group is described by it`);
        assert.doesNotMatch(ins![0], /role=|aria-live/, `${l} ${name}: not a live region`);
      }
      // the own-URL card: untouched (no instruction)
      assert.doesNotMatch(view(l, { sampleAgent: true, choice: "own" }), /data-vx-try-instruction/, `${l} own: no instruction`);
    });
    check(`${l}: the pressed chip = aria-pressed on that chip only (the CSS selected state keys on it); none in the limit`, () => {
      const html = view(l, { sampleAgent: true, choice: "sample", state: answered(l, "espresso"), question: "espresso" });
      const chips = chipsOf(html);
      assert.deepEqual(chips.map((c) => [c.id, c.pressed]), [["budget", false], ["milk", false], ["espresso", true]]);
      for (const c of chips) assert.match(c.attrs, /class="vx-btn vx-btn--secondary vx-btn--sm"/, `${l} ${c.id}: the same kit class (the selected look is aria-pressed's rule)`);
    });
    check(`${l}: the limit → the link inside the sentence, no « hear » line, no chip pressed, chips aria-disabled while locked`, () => {
      const html = view(l, { sampleAgent: true, choice: "sample", state: limitedState, question: "budget", locked: true, voiceWay: { signupHref: signUpPath("vox", l), micLabel: "m" } });
      const res = html.match(/role="status">([\s\S]*?)<\/p>/)![1];
      assert.match(res, new RegExp(`^[^<]+<a href="/${l}/inscription">${VP_LINK[l]}</a>[^<]+$`), `${l}: <a href="/${l}/inscription"> inside the sentence`);
      assert.doesNotMatch(html, /data-vx-try-hear/, `${l}: the invitation line is not rendered`);
      const chips = chipsOf(html);
      assert.equal(chips.length, 3);
      assert.deepEqual(chips.filter((c) => c.pressed), [], `${l}: no chip pressed`);
      for (const c of chips) assert.match(c.attrs, /aria-disabled="true"/, `${l} ${c.id}: aria-disabled while locked`);
      // unlocked (Retry-After passed): the sentence stays, the chips are enabled again, still none pressed
      const after = chipsOf(view(l, { sampleAgent: true, choice: "sample", state: limitedState, question: "budget", locked: false }));
      for (const c of after) assert.doesNotMatch(c.attrs, /aria-disabled/, `${l} ${c.id}: enabled after the lock`);
      // presence: the sensors see a hear line and a pressed chip outside the limit
      const answeredHtml = view(l, { sampleAgent: true, choice: "sample", state: answered(l, "budget"), question: "budget", voiceWay: { signupHref: signUpPath("vox", l), micLabel: "m" } });
      assert.match(answeredHtml, /data-vx-try-hear/, `${l}: control: the hear line shows when answered`);
      assert.equal(chipsOf(answeredHtml).filter((c) => c.pressed).length, 1, `${l}: control: a pressed chip when answered`);
    });
  }
  // Retry-After: the header's seconds; 60 when absent or not delta-seconds
  check("Retry-After → seconds (default 60 when absent / invalid)", () => {
    const cases: [string | null, number][] = [["120", 120], ["0", 0], [" 30 ", 30], [null, 60], ["", 60], ["abc", 60], ["-5", 60], ["1.5", 60], ["Wed, 21 Oct 2026 07:28:00 GMT", 60], ["9999999", 60], ["86400", 86_400]];
    for (const [hdr, want] of cases) assert.equal(T.retryAfterSeconds(hdr), want, `Retry-After ${JSON.stringify(hdr)} → ${want}`);
    assert.deepEqual(T.publicTestOutcome(429, { error: "sample_rate_limited" }, "90"), { kind: "refused", refused: "sample_rate_limited", retryAfterS: 90 });
    assert.deepEqual(T.publicTestOutcome(429, { error: "rate_limited" }, "90"), { kind: "refused", refused: "rate_limited" }, "the ordinary 429 carries no lock");
  });
  // Driven, fake timers: the 429 locks the chips for Retry-After seconds, clicks are ignored meanwhile, then unlocked; an unmount clears the timer
  {
    const { mock } = await import("node:test");
    for (const [hdr, seconds] of [["45", 45], [null, 60]] as const) {
      for (const l of VOX_LOCALES) {
        mock.timers.enable({ apis: ["setTimeout"] });
        const sent: Sent[] = [];
        let n = 0;
        globalThis.fetch = (async (_u: string, init?: RequestInit) => {
          sent.push(JSON.parse(String(init?.body)) as Sent);
          n++;
          if (n === 1) return new Response(JSON.stringify({ error: "sample_rate_limited" }), { status: 429, headers: hdr === null ? {} : { "Retry-After": hdr } });
          return new Response(JSON.stringify(sampleReply(l)(sent[sent.length - 1]).body), { status: 200 });
        }) as typeof fetch;
        driver.store = [];
        let el: ReactElement | null = null;
        const Probe = () => {
          driver.cursor = 0;
          el = AgentTester({ locale: l, sampleAgent: true }) as ReactElement;
          return el;
        };
        const render = () => renderPublic(l, h(Probe));
        const p = () => (el as unknown as ReactElement).props as ViewProps;
        try {
          render();
          await p().onQuestion!("budget");
          let html = render();
          assert.equal(p().locked, true, `${l} ${hdr}: locked after the 429`);
          assert.equal(chipsOf(html).filter((c) => /aria-disabled="true"/.test(c.attrs)).length, 3, `${l} ${hdr}: the chips aria-disabled`);
          assert.deepEqual(chipsOf(html).filter((c) => c.pressed), [], `${l} ${hdr}: no chip pressed`);
          await p().onQuestion!("milk");
          assert.equal(sent.length, 1, `${l} ${hdr}: a click while locked sends nothing`);
          mock.timers.tick(seconds * 1000 - 1);
          render();
          assert.equal(p().locked, true, `${l} ${hdr}: still locked 1 ms before ${seconds} s`);
          mock.timers.tick(1);
          html = render();
          assert.equal(p().locked, false, `${l} ${hdr}: unlocked after ${seconds} s`);
          assert.equal(chipsOf(html).filter((c) => /aria-disabled/.test(c.attrs)).length, 0, `${l} ${hdr}: the chips enabled again`);
          await p().onQuestion!("milk");
          assert.equal(sent.length, 2, `${l} ${hdr}: a click after the lock sends`);
        } finally {
          driver.store = null;
          globalThis.fetch = realFetch;
          mock.timers.reset();
        }
      }
    }
    // unmount: the effect's cleanup clears the pending lock timer (no update after the card is gone);
    // control: the same drive WITHOUT the cleanup unlocks at 30 s (the sensor sees a live timer)
    for (const unmount of [true, false]) {
      mock.timers.enable({ apis: ["setTimeout"] });
      globalThis.fetch = (async () => new Response(JSON.stringify({ error: "sample_rate_limited" }), { status: 429, headers: { "Retry-After": "30" } })) as typeof fetch;
      driver.store = [];
      driver.effects = [];
      try {
        let el: ReactElement | null = null;
        const Probe = () => {
          driver.cursor = 0;
          el = AgentTester({ locale: "fr", sampleAgent: true }) as ReactElement;
          return el;
        };
        renderPublic("fr", h(Probe));
        const cleanups = driver.effects.map((e) => e()).filter((c): c is () => void => typeof c === "function");
        assert.ok(cleanups.length >= 1, "the card registers an unmount cleanup");
        await ((el as unknown as ReactElement).props as ViewProps).onQuestion!("budget");
        renderPublic("fr", h(Probe));
        assert.equal(((el as unknown as ReactElement).props as ViewProps).locked, true, "locked before");
        if (unmount) for (const c of cleanups) c();
        mock.timers.tick(30_000);
        renderPublic("fr", h(Probe));
        assert.equal(((el as unknown as ReactElement).props as ViewProps).locked, unmount, unmount ? "unmounted: the cleared timer never fires" : "control (no unmount): the timer fires and unlocks");
      } finally {
        driver.store = null;
        driver.effects = null;
        globalThis.fetch = realFetch;
        mock.timers.reset();
      }
    }
    // the lock controller itself: lock → true, false after the seconds; dispose before → never false
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const seen: boolean[] = [];
      const lock = createRetryLock((v) => seen.push(v));
      lock.lock(10);
      mock.timers.tick(9_999);
      assert.deepEqual(seen, [true]);
      mock.timers.tick(1);
      assert.deepEqual(seen, [true, false], "unlocked after 10 s");
      const seen2: boolean[] = [];
      const lock2 = createRetryLock((v) => seen2.push(v));
      lock2.lock(10);
      lock2.dispose();
      mock.timers.tick(60_000);
      assert.deepEqual(seen2, [true], "dispose clears the pending unlock");
    } finally {
      mock.timers.reset();
    }
    console.log("  ✓ fr/en: driven 429 (Retry-After 45, and absent → 60) locks the chips, a click meanwhile sends nothing, unlocked at exactly the seconds (fake timers); unmount clears the timer");
  }

  // ── 5. A visitor's own address: the card exactly as in PR 2 ───────────────
  console.log("5. own address unchanged");
  for (const l of VOX_LOCALES) {
    check(`${l}: own address → no chips, no bubbles, the timing line; the new props change nothing`, () => {
      const own: TesterState = { kind: "ok", ms: 1800, fitsVoice: true };
      for (const sampleAgent of [true, false]) {
        const base = view(l, { sampleAgent, choice: "own", state: own });
        // PR 2's structure: the address field, the timed pass line, no chip, no bubble
        assert.match(base, /<input[^>]*type="url"/);
        assert.match(base, /<p class="vx-try__res vx-try__res--ok" id="[^"]+" role="status">[^<]*<\/p>/, `${l}: the timed pass line`);
        assert.match(base, FIGURE, `${l}: the time is shown`);
        assert.doesNotMatch(base, /vx-try__ask|vx-try__convo|vx-bubble|vx-try__res--sample/);
        // the new props (a pressed chip, a sample payload) leave the own card byte-identical
        const leak = view(l, { sampleAgent, choice: "own", state: { ...own, sample: { question: "q", answer: PLANTED } }, question: "milk", onQuestion() {} });
        assert.equal(leak, base, `${l}: own card identical whatever the new props hold`);
        for (const s of [null, "empty", "running", { kind: "failed", reason: "timeout" }, { kind: "refused", refused: "rate_limited" }] as TesterState[]) {
          assert.equal(view(l, { sampleAgent, choice: "own", state: s, question: "budget" }), view(l, { sampleAgent, choice: "own", state: s }), `${l}: ${JSON.stringify(s)} unchanged`);
        }
      }
    });
  }
  // mutant: an own card that showed the payload would differ
  assert.notEqual(view("fr", { sampleAgent: true, choice: "sample", state: answered("fr", "budget") }), view("fr", { sampleAgent: true, choice: "sample", state: { kind: "ok", ms: 0, fitsVoice: true } }), "mutant baseline: the payload changes the sample card");

  // ── 6. The new copy ───────────────────────────────────────────────────────
  check("fr/en: the VP sentence verbatim; no figure, no « appel » / call, no supplier in the new copy or the chips", () => {
    for (const l of VOX_LOCALES) {
      const V = VOX_MESSAGES[l].Vox.tryAgent;
      assert.equal(V.sampleLimited.replace(/<\/?link>/g, ""), VP_429[l], `${l}: verbatim`);
      assert.ok(V.sampleLimited.includes(`<link>${VP_LINK[l]}</link>`), `${l}: the link chunk`);
      // ONE exemption (VP's chip wording, 21/12): the fictional shop's budget in the budget chip (« 400 euros »), the
      // example caller's words, not a figure about our product. Only that amount, only in that chip.
      const BUDGET_CHIP = /\b400 euros\b/;
      const chips = TRY_QUESTION_IDS.map((q) => (q === "budget" ? SAMPLE_QUESTIONS[l][q].replace(BUDGET_CHIP, "") : SAMPLE_QUESTIONS[l][q]));
      assert.ok(BUDGET_CHIP.test(SAMPLE_QUESTIONS[l].budget), `${l}: presence: the exemption matches the budget chip`);
      assert.deepEqual(copyFigureOffenders(l, [SAMPLE_QUESTIONS[l].budget.replace(BUDGET_CHIP, "500 euros")]).length, 1, `${l}: presence: another amount in the chip IS a figure`);
      const copy = [V.ask, V.sampleStatus, V.sampleLimited, ...Object.values(V.convo), ...chips];
      assert.deepEqual(copyFigureOffenders(l, copy), [], `${l}: no figure`);
      for (const s of copy) {
        assert.doesNotMatch(s, CALL_WORD, `${l}: "${s}" says no « appel » / call`);
        assert.doesNotMatch(s, SUPPLIERS, `${l}: "${s}" names no supplier`);
      }
      // every sample-answered card state: no call word (the scripted answers included)
      for (const q of TRY_QUESTION_IDS) assert.doesNotMatch(textOf(view(l, { sampleAgent: true, choice: "sample", state: answered(l, q), question: q })), CALL_WORD, `${l} ${q}: no call word`);
      assert.doesNotMatch(textOf(view(l, { sampleAgent: true, choice: "sample", state: { kind: "refused", refused: "sample_rate_limited", retryAfterS: 60 } })), CALL_WORD);
    }
    assert.match("Démarrer l'appel", CALL_WORD, "mutant caught: a call word");
    assert.equal(VOX_MESSAGES.fr.Vox.tryAgent.sampleStatus, "Choisissez une question : l'agent de démo vous répond ici, par écrit.", "fr: the VP's idle line verbatim");
    assert.equal(VOX_MESSAGES.en.Vox.tryAgent.sampleStatus, "Pick a question: the demo agent answers here, in writing.", "en: the VP's idle line verbatim");
  });

  // ── 7. A chip press focuses the chip (VP 15/12, Safari) ──────────────────
  // Safari never focuses a clicked button, so the chip's own onClick must. The REAL onClick of the
  // rendered chip (AgentTesterView called inside a render, its element tree walked) is invoked with a
  // fake event whose currentTarget records focus(). Mutant: a press without the focus() is RED.
  // The answer is announced by the EXISTING status line (no new region), and focus is never moved to it.
  console.log("7. a chip press focuses the chip");
  {
    type Press = (chip: { focus(): void }, off: boolean, send: () => void) => void;
    const { pressTryChip } = await import("../../components/vox/AgentTester");
    const findChip = (node: unknown, q: string): { props: { onClick(e: unknown): void } } | null => {
      if (Array.isArray(node)) {
        for (const n of node) {
          const f = findChip(n, q);
          if (f) return f;
        }
        return null;
      }
      if (!node || typeof node !== "object" || !("props" in node)) return null;
      const props = (node as { props: Record<string, unknown> }).props;
      if (props["data-vx-try-question"] === q) return node as { props: { onClick(e: unknown): void } };
      return findChip(props.children, q);
    };
    /** Clicks the rendered chip `q` (its real onClick), the chips off or not: focus() calls and questions sent. */
    const click = (l: VoxLocale, q: (typeof TRY_QUESTION_IDS)[number], off: boolean) => {
      let tree: unknown = null;
      const sent: string[] = [];
      const Probe = () => {
        tree = AgentTesterView({ locale: l, url: "", state: off ? "running" : null, onUrl() {}, onSubmit() {}, onChoice() {}, sampleAgent: true, choice: "sample", onQuestion: (x) => void sent.push(x) });
        return tree as ReactElement;
      };
      renderPublic(l, h(Probe));
      const chip = findChip(tree, q);
      assert.ok(chip, `${l}: the ${q} chip is in the card`);
      let focus = 0;
      chip!.props.onClick({ currentTarget: { focus: () => focus++ } });
      return { focus, sent };
    };
    for (const l of VOX_LOCALES) {
      for (const q of TRY_QUESTION_IDS) {
        assert.deepEqual(click(l, q, false), { focus: 1, sent: [q] }, `${l}: a click on the ${q} chip focuses it and sends it`);
      }
      // in flight (aria-disabled): the press still focuses the chip (keyboard order), sends nothing
      assert.deepEqual(click(l, "milk", true), { focus: 1, sent: [] }, `${l}: in flight, the click focuses the chip and sends nothing`);
      // the answer: announced by the card's ONE status line, and focus goes nowhere near it (no tabindex / autofocus)
      const html = view(l, { sampleAgent: true, choice: "sample", state: answered(l, "milk"), question: "milk" });
      const regions = html.match(/role="status"|aria-live=/g) ?? [];
      const res = html.match(/<p class="vx-try__res[^"]*" id="[^"]+" role="status">([\s\S]*?)<\/p>/);
      assert.ok(res && textOf(res[1]).includes(ws(sampleAnswer(SAMPLE_QUESTIONS[l].milk, l))), `${l}: the status line holds the answer`);
      assert.ok(regions.length >= 1 && !/tabindex|autofocus/i.test(res![0]), `${l}: the answer's region takes no focus (${regions.length} region(s))`);
    }
    // The sensor's presence: the same press without the focus() is RED.
    const run = (press: Press) => {
      let focus = 0;
      let sent = 0;
      press({ focus: () => focus++ }, false, () => sent++);
      return focus === 1 && sent === 1;
    };
    const noFocus: Press = (_chip, off, send) => {
      if (!off) send();
    };
    assert.ok(run(pressTryChip), "pressTryChip focuses then sends");
    assert.ok(!run(noFocus), "mutant: a press without focus() is RED");
  }
  console.log("  ✓ fr/en: the chip's real onClick focuses the pressed chip (also in flight, sending nothing); the status line announces the answer; no-focus mutant RED");

  console.log("vox-try-sample: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
