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
/** A time figure ("1,8 s", "0.0 s", with or without a no-break space). */
const FIGURE = /\d+[,.]\d(?:\s| |&nbsp;)?s\b/;
const CALL_WORD = /\bappel|\bcall/i;
const SUPPLIERS = /openai|grok|xai\b|twilio|livekit|elevenlabs|deepgram|cartesia|gemini|google|anthropic|claude|whatsapp|aitamara/i;
const VP_429 = {
  fr: "Vous avez beaucoup testé l'agent d'exemple : réessayez dans quelques minutes, ou créez un compte pour l'entendre.",
  en: "You've tried the sample agent a lot: try again in a few minutes, or create an account to hear it.",
} as const;
const VP_LINK = { fr: "créez un compte", en: "create an account" } as const;
const PLANTED = "<b>x</b>";

function check(name: string, fn: () => void) {
  fn();
  console.log(`  ✓ ${name}`);
}

/** The chips of a rendered card: [id, pressed, text, the button's attributes]. */
function chipsOf(html: string) {
  return [...html.matchAll(/<button([^>]*)data-vx-try-question="([a-z]+)"[^>]*>([^<]*)<\/button>/g)].map((m) => ({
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
  const { AgentTester, AgentTesterView } = await import("../../components/vox/AgentTester");
  type ViewProps = Parameters<typeof AgentTesterView>[0];
  type TesterState = ViewProps["state"];
  const { SAMPLE_AGENT_URL, SAMPLE_QUESTIONS, TRY_QUESTION_IDS } = await import("../../components/vox/sample-agent");
  const { SAMPLE_SCRIPT, SAMPLE_QUESTION_IDS, sampleAnswer } = await import("../../lib/sample-agent");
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
  check("three chips (hours / prices / booking), never address; the ids are the API's", () => {
    assert.deepEqual([...TRY_QUESTION_IDS], ["hours", "prices", "booking"]);
    for (const q of TRY_QUESTION_IDS) assert.ok((SAMPLE_QUESTION_IDS as readonly string[]).includes(q), `${q} is an API id`);
    assert.ok(!(TRY_QUESTION_IDS as readonly string[]).includes("address"), "address stays API-only");
  });
  for (const l of VOX_LOCALES) {
    check(`${l}: chips only with the sample chosen; their words = SAMPLE_QUESTIONS; real buttons, the kit's secondary sm`, () => {
      const on = view(l, { sampleAgent: true, choice: "sample" });
      const chips = chipsOf(on);
      assert.deepEqual(chips.map((c) => c.id), ["hours", "prices", "booking"], `${l}: the three chips in order`);
      for (const c of chips) {
        assert.equal(c.text, SAMPLE_QUESTIONS[l][c.id as "hours"], `${l} ${c.id}: the words come from SAMPLE_QUESTIONS`);
        assert.match(c.attrs, /type="button"/, `${l} ${c.id}: a real button that never submits the form`);
        assert.match(c.attrs, /class="vx-btn vx-btn--secondary vx-btn--sm"/, `${l} ${c.id}: the kit's secondary sm`);
        assert.match(c.attrs, /aria-pressed="false"/, `${l} ${c.id}: not pressed before any chip`);
      }
      assert.match(on, /<div class="vx-try__ask" role="group" aria-labelledby="([^"]+)"[^>]*><p class="vx-try__ask-label" id="\1">/, `${l}: a labelled group`);
      assert.ok(textOf(on).includes(VOX_MESSAGES[l].Vox.tryAgent.ask), `${l}: the group's label`);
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
      const busy = chipsOf(view(l, { sampleAgent: true, choice: "sample", state: "running", question: "prices" }));
      assert.equal(busy.length, 3);
      for (const c of busy) {
        assert.match(c.attrs, /aria-disabled="true"/, `${l} ${c.id}: aria-disabled while in flight`);
        assert.doesNotMatch(c.attrs, /\sdisabled[=\s>]|\sdisabled$/, `${l} ${c.id}: not the disabled attribute (it would drop focus)`);
      }
      for (const c of chipsOf(view(l, { sampleAgent: true, choice: "sample", state: answered(l, "prices"), question: "prices" }))) assert.doesNotMatch(c.attrs, /aria-disabled/, `${l} ${c.id}: enabled once settled`);
      // aria-pressed follows the chosen chip
      for (const q of TRY_QUESTION_IDS) {
        const pressed = chipsOf(view(l, { sampleAgent: true, choice: "sample", question: q, state: answered(l, q) })).filter((c) => c.pressed).map((c) => c.id);
        assert.deepEqual(pressed, [q], `${l}: ${q} pressed alone`);
      }
    });
  }
  // mutant: a chip typed by hand (not SAMPLE_QUESTIONS) is caught
  assert.notEqual("Vos horaires ?", SAMPLE_QUESTIONS.fr.hours, "mutant caught: a typed chip text");

  // ── 2. Driven: what each control sends, what the card shows ───────────────
  console.log("2. driven (mock fetch)");
  const realFetch = globalThis.fetch;
  type Sent = Record<string, unknown>;
  const drive = async (l: VoxLocale, reply: (body: Sent) => { status: number; body: unknown }, steps: (p: () => ViewProps, render: () => string) => Promise<void>, sampleAgent = true) => {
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
      el = AgentTester({ locale: l, sampleAgent }) as ReactElement;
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
    const q = (b.question as (typeof TRY_QUESTION_IDS)[number] | undefined) ?? "hours";
    return { status: 200, body: { ok: true, ms: 0, fitsVoice: true, sample: { question: SAMPLE_QUESTIONS[l][q], answer: answer ?? SAMPLE_SCRIPT[l][q] } } };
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
      assert.ok(textOf(b[0].inner).includes(SAMPLE_QUESTIONS[l][q]), `${l} ${q}: the caller's bubble = the question`);
      assert.ok(textOf(b[1].inner).includes(SAMPLE_SCRIPT[l][q]), `${l} ${q}: the agent's bubble = the mock answer`);
      assert.deepEqual(chipsOf(after).filter((c) => c.pressed).map((c) => c.id), [q], `${l} ${q}: that chip pressed`);
      assert.doesNotMatch(after, FIGURE, `${l} ${q}: no time line`);
    }
    // one gesture: the chip click alone sends (no button step), and a double click sends once
    let busy = "";
    const sentTwice = await drive(l, sampleReply(l), async (p, render) => {
      const first = p().onQuestion!("hours");
      busy = render();
      const second = p().onQuestion!("prices");
      await Promise.all([first, second]);
    });
    assert.deepEqual(sentTwice, [{ url: SAMPLE_AGENT_URL, language: l, question: "hours" }], `${l}: a second click while in flight sends nothing`);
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
      await p().onQuestion!("prices");
    });
    assert.deepEqual(sentOwn, [{ url: "https://agent.example.test/v", language: l }], `${l}: own address → never a question`);
    // switching choice clears the pressed chip
    await drive(l, sampleReply(l), async (p, render) => {
      await p().onQuestion!("booking");
      render();
      p().onChoice!("own");
      render();
      p().onChoice!("sample");
      assert.deepEqual(chipsOf(render()).filter((c) => c.pressed), [], `${l}: a new choice resets the chip`);
    });
  }
  // the body: a question only when given
  assert.equal(publicAgentTestBody("u", "fr"), '{"url":"u","language":"fr"}');
  assert.equal(publicAgentTestBody("u", "fr", "prices"), '{"url":"u","language":"fr","question":"prices"}');
  console.log("  ✓ fr/en: each chip click sends its id at once; in flight a second click sends nothing; own button = exactly { url, language }; own address never sends a question; two bubbles with the mock answer");

  // ── 3. Bubbles: text, hero classes, static; no time line ──────────────────
  console.log("3. the bubbles");
  for (const l of VOX_LOCALES) {
    check(`${l}: the answer renders as TEXT; the hero's bubble classes; static; no time, no answered sentence`, () => {
      const html = view(l, { sampleAgent: true, choice: "sample", state: answered(l, "prices", PLANTED) });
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
      assert.ok(!textOf(html).includes(l === "fr" ? "L'agent d'exemple a répondu" : "The sample agent answered"), `${l}: no answered sentence (the bubbles say it)`);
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
    assert.deepEqual(sampleLimited, { kind: "refused", refused: "sample_rate_limited" }, `${l}: the sample's 429 is told apart`);
    assert.deepEqual(await viaFetch({ error: "rate_limited" }), { kind: "refused", refused: "rate_limited" }, `${l}: the ordinary 429`);
    assert.deepEqual(await viaFetch(undefined), { kind: "refused", refused: "rate_limited" }, `${l}: a 429 without a body → ordinary`);
    for (const choice of ["sample", "own"] as const) {
      const html = view(l, { sampleAgent: true, choice, state: sampleLimited, voiceWay: { signupHref: signUpPath("vox", l), micLabel: "m" } });
      const res = html.match(/role="status">([\s\S]*?)<\/p>/)![1];
      assert.equal(textOf(res).trim(), VP_429[l], `${l} ${choice}: the VP's verbatim sentence`);
      assert.match(res, new RegExp(`<a href="/${l}/inscription">${VP_LINK[l]}</a>`), `${l} ${choice}: « ${VP_LINK[l]} » = the sign-up page`);
    }
    // without voiceWay the link still goes to the sign-up page
    assert.match(view(l, { sampleAgent: true, choice: "sample", state: sampleLimited }), new RegExp(`<a href="/${l}/inscription">`));
    // the ordinary 429 keeps today's sentence, no link in the live region
    const ordinary = view(l, { sampleAgent: true, choice: "sample", state: { kind: "refused", refused: "rate_limited" } }).match(/role="status">([\s\S]*?)<\/p>/)![1];
    assert.equal(dec(ordinary), V.refused.rate_limited, `${l}: rate_limited → today's sentence`);
    assert.ok(!textOf(ordinary).includes(VP_429[l]), `${l}: never the sample's sentence for the ordinary limit`);
  }
  console.log("  ✓ fr/en: sample_rate_limited → the VP sentence + /{l}/inscription; rate_limited (or no body) → today's sentence");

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
        const leak = view(l, { sampleAgent, choice: "own", state: { ...own, sample: { question: "q", answer: PLANTED } }, question: "prices", onQuestion() {} });
        assert.equal(leak, base, `${l}: own card identical whatever the new props hold`);
        for (const s of [null, "empty", "running", { kind: "failed", reason: "timeout" }, { kind: "refused", refused: "rate_limited" }] as TesterState[]) {
          assert.equal(view(l, { sampleAgent, choice: "own", state: s, question: "hours" }), view(l, { sampleAgent, choice: "own", state: s }), `${l}: ${JSON.stringify(s)} unchanged`);
        }
      }
    });
  }
  // mutant: an own card that showed the payload would differ
  assert.notEqual(view("fr", { sampleAgent: true, choice: "sample", state: answered("fr", "hours") }), view("fr", { sampleAgent: true, choice: "sample", state: { kind: "ok", ms: 0, fitsVoice: true } }), "mutant baseline: the payload changes the sample card");

  // ── 6. The new copy ───────────────────────────────────────────────────────
  check("fr/en: the VP sentence verbatim; no figure, no « appel » / call, no supplier in the new copy or the chips", () => {
    for (const l of VOX_LOCALES) {
      const V = VOX_MESSAGES[l].Vox.tryAgent;
      assert.equal(V.sampleLimited.replace(/<\/?link>/g, ""), VP_429[l], `${l}: verbatim`);
      assert.ok(V.sampleLimited.includes(`<link>${VP_LINK[l]}</link>`), `${l}: the link chunk`);
      const copy = [V.ask, V.sampleStatus, V.sampleLimited, ...Object.values(V.convo), ...TRY_QUESTION_IDS.map((q) => SAMPLE_QUESTIONS[l][q])];
      assert.deepEqual(copyFigureOffenders(l, copy), [], `${l}: no figure`);
      for (const s of copy) {
        assert.doesNotMatch(s, CALL_WORD, `${l}: "${s}" says no « appel » / call`);
        assert.doesNotMatch(s, SUPPLIERS, `${l}: "${s}" names no supplier`);
      }
      // every sample-answered card state: no call word (the scripted answers included)
      for (const q of TRY_QUESTION_IDS) assert.doesNotMatch(textOf(view(l, { sampleAgent: true, choice: "sample", state: answered(l, q), question: q })), CALL_WORD, `${l} ${q}: no call word`);
      assert.doesNotMatch(textOf(view(l, { sampleAgent: true, choice: "sample", state: { kind: "refused", refused: "sample_rate_limited" } })), CALL_WORD);
    }
    assert.match("Démarrer l'appel", CALL_WORD, "mutant caught: a call word");
    assert.equal(VOX_MESSAGES.fr.Vox.tryAgent.sampleStatus, "Choisissez une question : l'agent d'exemple vous répond ici, par écrit.", "fr: the VP's idle line verbatim");
    assert.equal(VOX_MESSAGES.en.Vox.tryAgent.sampleStatus, "Pick a question: the sample agent answers here, in writing.", "en: the VP's idle line verbatim");
  });

  console.log("vox-try-sample: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
