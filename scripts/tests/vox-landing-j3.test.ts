// J3: the vox landing's three FLAGGED hero blocks (mockup F4), each behind a
// server-read flag and passed through PromiseHero's `extras`:
//   - flags: each off → nothing rendered (no wrapper, no side column); on →
//     rendered; listen only for a SERVED same-origin /vox/ audio path, demo
//     only for an E.164 number (app/vox-site/[locale]/hero-flags.ts);
//   - the tester: the request is POST /api/public/agent-test with a body of
//     EXACTLY { url, language }; every answer → its calm sentence (no code);
//     fitsVoice true / false → the VP's exact sentences; the 0.1 s round-up;
//     a 404 hides the block; the SERVER HTML holds no figure, flag on;
//   - listen: never an empty player (a file that fails to load removes it);
//   - demo: a tel: href and the formatted number, no figure, no speed claim;
//   - no supplier / other channel / other site named; no auth / account
//     string on the landing with every block on;
//   - each rule is shown to fail on a mutant.
// Provoked states (declared): process.env PUBLIC_AGENT_TEST /
// VOX_LISTEN_SAMPLE_URL / VOX_DEMO_NUMBER are set and restored around each
// render; the in-memory PUBLIC_FILES set gets the fake served path
// /vox/call-sample.mp3 for the "listen on" renders and loses it after.
// globalThis.fetch is replaced by a recorder (never the network).
// Mock data only, no DB, no local time. Run with:
//   npx tsx scripts/tests/vox-landing-j3.test.ts   (and under TZ=UTC)
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// "react" as the two driven client components see it (the hook driver).
const DRIVER = join(__dirname, "lib", "react-hook-driver.ts");
const DRIVEN = [join("components", "vox", "AgentTester.tsx"), join("components", "vox", "ListenPlayer.tsx")];
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const parent = rest[0] as { filename?: string } | undefined;
  if (req === "react" && DRIVEN.some((f) => parent?.filename?.endsWith(f))) return DRIVER;
  return resolveNext.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const params = (locale: string) => Promise.resolve({ locale });
const dec = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
const textOf = (html: string) => dec(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const nb = (s: string) => s.replace(/ /g, " ");
/** A time figure ("1,8 s", "2.2 s", with or without a no-break space). */
const FIGURE = /\d+[,.]\d(?:\s| |&nbsp;)?s\b/;
const SUPPLIERS = /openai|grok|xai\b|twilio|livekit|elevenlabs|deepgram|cartesia|gemini|google|anthropic|claude|whatsapp|aitamara|leads\.|réception|reception/i;
const ENV_KEYS = ["PUBLIC_AGENT_TEST", "VOX_LISTEN_SAMPLE_URL", "VOX_DEMO_NUMBER"] as const;
const SAMPLE = "/vox/call-sample.mp3";
const DEMO = "+33100000000";

function check(name: string, fn: () => void) {
  fn();
  console.log(`  ✓ ${name}`);
}

/** The first element (props walked) of a type in a tree. */
function find(node: unknown, pred: (type: unknown, props: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, pred);
      if (f) return f;
    }
    return null;
  }
  if (!isValidElement(node)) return null;
  const props = node.props as Record<string, unknown>;
  if (pred(node.type, props)) return props;
  for (const v of Object.values(props)) {
    const f = find(v, pred);
    if (f) return f;
  }
  return null;
}

async function main() {
  const { VOX_MESSAGES } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  type VoxLocale = (typeof VOX_LOCALES)[number];
  const { voxClientMessages } = await import("../../components/vox/client-messages");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { createTranslator } = await import("next-intl");
  const { default: VoxRootLayout } = await import("../../app/vox-site/[locale]/layout");
  const { default: HomePage } = await import("../../app/vox-site/[locale]/page");
  const { voxHeroFlags } = await import("../../app/vox-site/[locale]/hero-flags");
  const { demoNumber, listenSamplePath, VOX_E164, VOX_LISTEN_SAMPLE_PATH } = await import("../../lib/vox-hero-flag-rules");
  const { PUBLIC_FILES } = await import("../../lib/public-files");
  const { formatPhone } = await import("../../lib/format-phone");
  const { AgentTester, AgentTesterView } = await import("../../components/vox/AgentTester");
  const { VOX_SAMPLE_AGENT_LIVE } = await import("../../components/vox/sample-agent");
  const { ListenPlayer, LISTEN_BARS } = await import("../../components/vox/ListenPlayer");
  const { DemoCall } = await import("../../components/vox/DemoCall");
  const { PUBLIC_AGENT_TEST_PATH, publicAgentTestBody, runPublicAgentTest } = await import("../../components/vox/public-agent-test");
  const T = await import("../../components/vox/test-result");
  const { driver } = await import("./lib/react-hook-driver-state");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");
  const { setRequestHeaders } = await import("./lib/site-render-harness");

  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const tr = (l: VoxLocale) => createTranslator({ locale: l, messages: VOX_MESSAGES[l], namespace: "Vox" });
  const say = (l: VoxLocale, m: { key: string; values?: { seconds: string } } | null) => (m ? nb((tr(l) as unknown as (k: string, v?: object) => string)(m.key, m.values)) : null);
  const renderPublic = (l: VoxLocale, node: ReactNode) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxClientMessages(l, "public") }, node)));
  const served = PUBLIC_FILES as Set<string>;

  async function landing(l: VoxLocale, env: Partial<Record<(typeof ENV_KEYS)[number], string>>, serve = false): Promise<string> {
    const saved = ENV_KEYS.map((k) => [k, process.env[k]] as const);
    for (const k of ENV_KEYS) delete process.env[k];
    Object.assign(process.env, env);
    if (serve) served.add(SAMPLE);
    try {
      const tree = (await HomePage({ params: params(l) })) as ReactElement;
      return renderToStaticMarkup((await VoxRootLayout({ children: tree, params: params(l) })) as ReactElement);
    } finally {
      served.delete(SAMPLE);
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }
  const heroOf = (html: string) => html.slice(html.indexOf('data-vx-scene="hero"'), html.indexOf('id="inclus"')); // the hero + the try band under it (22/12)
  const blocks = (html: string) => ({
    tester: /data-vx-try=""/.test(html),
    listen: /data-vx-listen=""/.test(html),
    demo: /data-vx-demo=""/.test(html),
    side: /vx-hero__side/.test(html),
  });

  // ── 1. The flags (server rules) ───────────────────────────────────────────
  console.log("1. flags");
  const isServed = (p: string) => p === SAMPLE;
  check("listen: only a served same-origin /vox/ audio path", () => {
    assert.equal(listenSamplePath(SAMPLE, isServed), SAMPLE);
    assert.equal(listenSamplePath(` ${SAMPLE} `, isServed), SAMPLE, "surrounding spaces are trimmed");
    // a wrong SHAPE is off even if something were served there
    for (const bad of [
      undefined,
      "",
      "https://cdn.example.test/vox/call-sample.mp3",
      "//cdn.example.test/vox/call-sample.mp3",
      "/vox/../vox/call-sample.mp3",
      "/vox/sub/call-sample.mp3",
      "/vox/call-sample.mp3?x=1",
      "/vox/call-sample.jpg",
      "/videos/call-sample.mp3",
      "vox/call-sample.mp3",
      "data:audio/mp3;base64,AAAA",
    ])
      assert.equal(listenSamplePath(bad, () => true), null, `off for ${String(bad)}`);
    assert.equal(listenSamplePath("/vox/absent.mp3", isServed), null, "a file the app does not serve = off");
    // mutant: a rule that skips the served check would show an empty player
    const noServeCheck = (raw: string) => (VOX_LISTEN_SAMPLE_PATH.test(raw) ? raw : null);
    assert.notEqual(noServeCheck("/vox/absent.mp3"), null, "mutant: shape-only accepts a missing file");
    // mutant: a looser shape lets another origin in (the CSP would block it: media falls back to default-src 'self')
    const loose = /^.*\/vox\/[a-z0-9-]+\.mp3$/;
    assert.ok(loose.test("https://cdn.example.test/vox/call-sample.mp3") && !VOX_LISTEN_SAMPLE_PATH.test("https://cdn.example.test/vox/call-sample.mp3"));
  });
  check("demo: only E.164", () => {
    assert.equal(demoNumber(DEMO), DEMO);
    assert.equal(demoNumber(` ${DEMO}\n`), DEMO);
    for (const bad of [undefined, "", "+33 1 00 00 00 00", "0100000000", "+0100000000", "+331", "+3310000000000000", "tel:+33100000000", "+33-1-00-00-00-00", "+33100000000x"])
      assert.equal(demoNumber(bad), null, `off for ${String(bad)}`);
    const loose = /^\+?\d[\d\s-]{6,}$/; // mutant: digits and spaces
    assert.ok(loose.test("+33 1 00 00 00 00") && !VOX_E164.test("+33 1 00 00 00 00"), "mutant: a spaced number is caught");
  });
  check("voxHeroFlags reads the environment (server) and PUBLIC_FILES", () => {
    assert.deepEqual(voxHeroFlags({}, () => true), { tester: false, listen: null, demo: null }, "unset = all off");
    assert.deepEqual(voxHeroFlags({ PUBLIC_AGENT_TEST: "on", VOX_LISTEN_SAMPLE_URL: SAMPLE, VOX_DEMO_NUMBER: DEMO }, isServed), { tester: true, listen: SAMPLE, demo: DEMO });
    assert.equal(voxHeroFlags({ PUBLIC_AGENT_TEST: "ON " }).tester, true, "#525's reader: any case");
    for (const v of ["1", "true", "yes", "off", ""]) assert.equal(voxHeroFlags({ PUBLIC_AGENT_TEST: v }).tester, false, `"${v}" is off`);
    assert.equal(voxHeroFlags({ VOX_LISTEN_SAMPLE_URL: SAMPLE }).listen, null, "the real PUBLIC_FILES has no sample today: off");
  });
  check("no client file reads the environment", () => {
    for (const f of ["components/vox/AgentTester.tsx", "components/vox/ListenPlayer.tsx", "components/vox/public-agent-test.ts", "components/vox/test-result.ts", "components/vox/DemoCall.tsx"]) {
      const src = readFileSync(join(__dirname, "..", "..", f), "utf8");
      assert.doesNotMatch(src.replace(/\/\/.*$/gm, ""), /process\.env|hero-flags|PUBLIC_AGENT_TEST\b/, `${f}: no env read`);
    }
  });

  // ── 2. The landing: off → nothing, on → the block ─────────────────────────
  console.log("2. the landing, each flag");
  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox;
    const off = await landing(l, {});
    assert.deepEqual(blocks(off), { tester: false, listen: false, demo: false, side: false }, `${l}: all off → nothing, not even the side column`);
    assert.doesNotMatch(heroOf(off), /<form|<input|<audio|tel:/, `${l}: no J3 element`);
    for (const s of [V.tryAgent.label, V.tryAgent.title, V.listen.title, V.demo.title]) assert.ok(!textOf(off).includes(s), `${l}: no J3 copy off`);
    // each flag alone
    const tester = await landing(l, { PUBLIC_AGENT_TEST: "on" });
    assert.deepEqual(blocks(tester), { tester: true, listen: false, demo: false, side: false }, `${l}: tester only`);
    const t = textOf(heroOf(tester));
    // the sample option live (#658): the sample is the default choice (no address field); off: the address field.
    // VP 14/12: no « Tamara enverra une requête d'essai… » line any more: the status line alone says what happens
    if (VOX_SAMPLE_AGENT_LIVE) {
      // VP 14/12 (one gesture): with the sample chosen a chip click sends: no « Tester l'agent » button, the sample's idle line
      assert.ok(t.includes(V.tryAgent.title) && !t.includes(V.tryAgent.start) && t.includes(V.tryAgent.sampleStatus), `${l}: title, no button, the sample's idle line`);
      assert.match(heroOf(tester), /<option value="sample"/, `${l}: the sample option`);
    } else {
      assert.ok(t.includes(V.tryAgent.title) && t.includes(V.tryAgent.label) && t.includes(V.tryAgent.start) && t.includes(V.tryAgent.status), `${l}: title, label, button, the status line`);
      assert.match(heroOf(tester), /<input[^>]*type="url"/, `${l}: a URL field`);
    }
    // 22/12: the tester sits in its own full-width band, right under the hero (photo → engines line → band)
    const hero = heroOf(tester);
    assert.ok(hero.indexOf('class="vx-media"') > 0 && hero.indexOf('class="vx-models"') > hero.indexOf('class="vx-media"') && hero.indexOf('id="essai"') > hero.indexOf('class="vx-models"') && hero.indexOf("data-vx-try") > hero.indexOf('id="essai"'), `${l}: photo → engines line → band → try card`);
    const listenUnserved = await landing(l, { VOX_LISTEN_SAMPLE_URL: SAMPLE });
    assert.deepEqual(blocks(listenUnserved), { tester: false, listen: false, demo: false, side: false }, `${l}: listen set but the file is absent → nothing`);
    const listen = await landing(l, { VOX_LISTEN_SAMPLE_URL: SAMPLE }, true);
    assert.deepEqual(blocks(listen), { tester: false, listen: true, demo: false, side: true }, `${l}: listen only`);
    assert.match(heroOf(listen), new RegExp(`<audio src="${SAMPLE}" preload="metadata"`), `${l}: the same-origin sample`);
    const demo = await landing(l, { VOX_DEMO_NUMBER: DEMO });
    assert.deepEqual(blocks(demo), { tester: false, listen: false, demo: true, side: true }, `${l}: demo only`);
    const badDemo = await landing(l, { VOX_DEMO_NUMBER: "+33 1 00 00 00 00" });
    assert.deepEqual(blocks(badDemo), { tester: false, listen: false, demo: false, side: false }, `${l}: an invalid number → nothing`);
    // all on: still no figure in the SERVER HTML, no supplier, no auth / account copy
    const all = await landing(l, { PUBLIC_AGENT_TEST: "on", VOX_LISTEN_SAMPLE_URL: SAMPLE, VOX_DEMO_NUMBER: DEMO }, true);
    assert.deepEqual(blocks(all), { tester: true, listen: true, demo: true, side: true });
    const main = all.slice(all.indexOf("<main"), all.indexOf("</main>"));
    assert.doesNotMatch(main, FIGURE, `${l}: the server HTML holds no time figure, flag on`);
    // #692: the gate-on public messages (a superset of the gate-off ones: + the voice row's copy) are the widest that ship.
    assert.doesNotMatch(JSON.stringify(voxClientMessages(l, "public", { voiceTry: true })), FIGURE, `${l}: the shipped messages hold no figure`);
    const j3 = textOf(heroOf(all).slice(heroOf(all).indexOf("data-vx-try")));
    assert.doesNotMatch(j3, SUPPLIERS, `${l}: no supplier, channel or other site in the J3 blocks`);
    const leaves = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(leaves) : []);
    const elsewhere = new Set(Object.entries(V).filter(([k]) => k !== "auth" && k !== "account").flatMap(([, v]) => leaves(v)));
    // VP 14/12: the try card names the mic button by its REAL label (the one account string the landing shows, on purpose)
    const micLabel = V.account.voiceStyle.mic.idle;
    const probe = [...leaves(V.auth), ...leaves(V.account)].filter((s) => s !== micLabel && s.length >= 16 && !/^\{/.test(s) && ![...elsewhere].some((e) => e.includes(s)));
    assert.ok(probe.length > 50);
    assert.deepEqual(probe.filter((s) => textOf(all).includes(s)), [], `${l}: no auth / account string, every block on`);
    assert.deepEqual(probe.filter((s) => JSON.stringify(voxClientMessages(l, "public", { voiceTry: true })).includes(JSON.stringify(s).slice(1, -1))), [], `${l}: none in the public messages`);
  }
  // mutant: a page that always renders the tester would fail "off → nothing"
  assert.equal(blocks('<form class="vx-try" data-vx-try="">').tester, true, "mutant: an always-on tester is seen");
  console.log("  ✓ fr/en: off → no block, no side column; each flag alone → its block only; listen needs a served file; all on → no figure, no supplier, no auth/account copy");

  // ── 3. The tester: request, answers, sentences ────────────────────────────
  console.log("3. the tester");
  const realFetch = globalThis.fetch;
  type Call = { url: string; method?: string; body: unknown; raw: string };
  const answering = (status: number, body: unknown, calls: Call[] = []) =>
    (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, raw: String(init?.body), body: JSON.parse(String(init?.body)) });
      return body === undefined ? new Response(null, { status }) : new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }) as typeof fetch;

  await (async () => {
    for (const l of VOX_LOCALES) {
      const calls: Call[] = [];
      await runPublicAgentTest("https://agent.example.test/voice", l, answering(200, { ok: true, ms: 1800, fitsVoice: true }, calls));
      assert.equal(calls.length, 1);
      assert.equal(calls[0].url, PUBLIC_AGENT_TEST_PATH);
      assert.equal(PUBLIC_AGENT_TEST_PATH, "/api/public/agent-test", "same-origin path");
      assert.equal(calls[0].method, "POST");
      assert.deepEqual(Object.keys(calls[0].body as object), ["url", "language"], `${l}: exactly { url, language }`);
      assert.deepEqual(calls[0].body, { url: "https://agent.example.test/voice", language: l });
    }
    // mutant: a body with an extra field is caught by the key list
    assert.notDeepEqual(Object.keys(JSON.parse(JSON.stringify({ url: "u", language: "fr", site: "vox" }))), ["url", "language"]);
    assert.equal(publicAgentTestBody("u", "en"), '{"url":"u","language":"en"}');
  })();
  console.log("  ✓ POST /api/public/agent-test, body exactly { url, language } (fr/en)");

  const VP = {
    fr: {
      both: "Votre agent a répondu en 1,8 s sur cet essai : il convient aux deux modes.",
      lead: "Votre agent a répondu en 2,2 s sur cet essai : il convient seulement quand Tamara mène la conversation.",
    },
    en: {
      both: "Your agent answered in 1.8 s on this try: it suits both modes.",
      lead: "Your agent answered in 2.2 s on this try: it suits only the mode where Tamara leads the conversation.",
    },
  } as const;
  const outcomeText = async (l: VoxLocale, status: number, body: unknown) => say(l, T.publicTestMessage(await runPublicAgentTest("https://agent.example.test/voice", l, answering(status, body)), l));

  console.log("  fitsVoice true / false → the VP's exact sentences (fr/en)");
  for (const l of VOX_LOCALES) {
    assert.equal(await outcomeText(l, 200, { ok: true, ms: 1800, fitsVoice: true }), VP[l].both, `${l}: fits both`);
    assert.equal(await outcomeText(l, 200, { ok: true, ms: 2200, fitsVoice: false }), VP[l].lead, `${l}: lead only`);
    // the 0.1 s ROUND-UP (the dashboard's formatter): 2101 → 2,2 ; 1701 → 1,8
    assert.equal(await outcomeText(l, 200, { ok: true, ms: 2101, fitsVoice: false }), VP[l].lead, `${l}: 2101 ms rounds UP to 2.2`);
    assert.equal(await outcomeText(l, 200, { ok: true, ms: 1701, fitsVoice: true }), VP[l].both, `${l}: 1701 ms rounds UP to 1.8`);
    for (const s of [VP[l].both, VP[l].lead]) {
      assert.ok(s.includes(l === "fr" ? "sur cet essai" : "on this try"), `${l}: always "this try"`);
      assert.doesNotMatch(s, /Tamara (?:répond|answers)|vitesse de Tamara|Tamara's speed/i, `${l}: never Tamara's speed`);
    }
    // a pass without a readable time: no figure, no guess
    assert.equal(await outcomeText(l, 200, { ok: true, fitsVoice: true }), VOX_MESSAGES[l].Vox.testResult.ok);
  }
  // mutant: rounding to nearest says 2,1 s for 2101 ms
  const nearest = (ms: number) => `${(Math.round(ms / 100) / 10).toFixed(1).replace(".", ",")} s`;
  assert.notEqual(nearest(2101), T.formatTestSeconds(2101, "fr"), "mutant: round-to-nearest is caught");
  // mutant: ignoring fitsVoice would say "both modes" for a 2.2 s agent
  assert.notEqual(say("fr", { key: "testResult.fitsBoth", values: { seconds: "2,2 s" } }), VP.fr.lead);
  console.log("    1800/true, 2200/false, 2101 → 2,2 (up), 1701 → 1,8 (up); no time → no figure");

  console.log("  every reason and refusal → its calm sentence, no code");
  for (const l of VOX_LOCALES) {
    const R = VOX_MESSAGES[l].Vox.testResult as Record<string, string>;
    for (const reason of T.PUBLIC_TEST_REASONS) assert.equal(await outcomeText(l, 200, { ok: false, reason }), nb(R[reason]), `${l}: ${reason}`);
    assert.deepEqual([...T.PUBLIC_TEST_REASONS].sort(), ["bad_shape", "blocked_address", "http_status", "network", "timeout", "too_large"], "the route's reasons");
    assert.equal(await outcomeText(l, 200, { ok: false, reason: "something_new" }), nb(R.generic), `${l}: an unknown reason → generic`);
    const refused = VOX_MESSAGES[l].Vox.tryAgent.refused as Record<string, string>;
    for (const [status, key] of [[400, "invalid_body"], [403, "forbidden"], [429, "rate_limited"], [503, "unavailable"]] as const) {
      const s = await outcomeText(l, status, status === 403 ? undefined : { error: key });
      assert.equal(s, nb(refused[key]), `${l}: ${status} → ${key}`);
      assert.doesNotMatch(s ?? "", /\b\d{3}\b|_/, `${l}: ${status}: no raw code`);
    }
    assert.equal(await outcomeText(l, 500, undefined), nb(R.generic), `${l}: another status → generic`);
    const thrown = await runPublicAgentTest("u", l, (async () => {
      throw new Error("offline");
    }) as typeof fetch);
    assert.deepEqual(thrown, { kind: "failed", reason: "generic" }, `${l}: a network failure → generic`);
    assert.equal(T.publicTestMessage(await runPublicAgentTest("u", l, answering(404, undefined)), l), null, `${l}: 404 → no sentence (the block hides)`);
    // every sentence of the tester is calm: no figure of ours, no supplier
    for (const s of [...Object.values(refused), ...T.PUBLIC_TEST_REASONS.map((r) => R[r])]) {
      assert.doesNotMatch(s, /\d/, `${l}: "${s}" holds no number`);
      assert.doesNotMatch(s, SUPPLIERS, `${l}: "${s}" names no supplier`);
    }
  }
  // mutant: a mapping that shows the status code
  assert.match("Erreur 429", /\b\d{3}\b/, "mutant: a raw code is caught");
  console.log("    6 reasons + unknown → generic; 400/403/429/503 → sentences; 500 / thrown → generic; 404 → hidden");

  // ── 3b. The tester driven (no DOM): before / after, and the 404 ───────────
  const drive = async (l: VoxLocale, status: number, body: unknown) => {
    let el: ReactElement | null = null;
    const Probe = () => {
      driver.cursor = 0;
      el = AgentTester({ locale: l }) as ReactElement;
      return el;
    };
    const calls: Call[] = [];
    driver.store = [];
    globalThis.fetch = answering(status, body, calls);
    try {
      const before = renderPublic(l, h(Probe));
      const view = () => (el as unknown as ReactElement).props as { onUrl: (v: string) => void; onSubmit: (e: unknown) => Promise<void> };
      // an empty submit sends nothing
      await view().onSubmit({ preventDefault() {} });
      const empty = renderPublic(l, h(Probe));
      assert.equal(calls.length, 0, `${l}: no request without an address`);
      view().onUrl("  https://agent.example.test/voice ");
      renderPublic(l, h(Probe));
      await view().onSubmit({ preventDefault() {} });
      const after = renderPublic(l, h(Probe));
      return { before, empty, after, calls };
    } finally {
      driver.store = null;
      globalThis.fetch = realFetch;
    }
  };
  for (const l of VOX_LOCALES) {
    const ok = await drive(l, 200, { ok: true, ms: 1800, fitsVoice: true });
    assert.doesNotMatch(ok.before, FIGURE, `${l}: no figure before the visitor's test`);
    assert.match(ok.before, /role="status"><\/p>/, `${l}: the live region starts empty`);
    assert.ok(textOf(ok.empty).includes(VOX_MESSAGES[l].Vox.tryAgent.empty), `${l}: "paste an address first"`);
    assert.deepEqual(ok.calls.map((c) => c.body), [{ url: "https://agent.example.test/voice", language: l }], `${l}: the trimmed address, once`);
    assert.ok(nb(textOf(ok.after)).includes(VP[l].both), `${l}: the VP sentence after the test`);
    assert.match(ok.after, /vx-try__res--ok/, `${l}: the pass line`);
    const off = await drive(l, 404, undefined);
    assert.ok(off.before.includes("data-vx-try"), `${l}: shown before the test`);
    assert.equal(off.after, "", `${l}: a 404 hides the WHOLE block (no empty container)`);
  }
  // mutant: a view that keeps its form on "off" is caught
  assert.notEqual(renderPublic("fr", h(AgentTesterView, { locale: "fr", url: "", state: { kind: "failed", reason: "generic" }, onUrl() {}, onSubmit() {} })), "");
  assert.equal(renderPublic("fr", h(AgentTesterView, { locale: "fr", url: "", state: { kind: "off" }, onUrl() {}, onSubmit() {} })), "");
  console.log("  ✓ driven fr/en: no figure before, empty live region, empty submit sends nothing, the VP sentence after, a 404 removes the block");

  // ── 4. Listen: never an empty player ───────────────────────────────────────
  console.log("4. listen");
  for (const l of VOX_LOCALES) {
    let el: ReactElement | null = null;
    const Probe = () => {
      driver.cursor = 0;
      el = ListenPlayer({ src: SAMPLE }) as ReactElement;
      return el;
    };
    driver.store = [];
    try {
      const html = renderPublic(l, h(Probe));
      assert.match(html, /<button type="button" class="vx-listen__b" aria-pressed="false" aria-label="[^"]+"><\/button>/, `${l}: a labelled toggle`);
      assert.ok(textOf(html).includes(VOX_MESSAGES[l].Vox.listen.title), `${l}: the title`);
      assert.equal((html.match(/class="vx-listen__bar /g) ?? []).length, LISTEN_BARS.length, `${l}: the drawn waveform`);
      assert.doesNotMatch(html, /vx-listen__time/, `${l}: no length before the file says it`);
      assert.doesNotMatch(html, FIGURE);
      const audio = find(el, (t) => t === "audio") as { onError: () => void; src: string };
      assert.equal(audio.src, SAMPLE);
      audio.onError();
      assert.equal(renderPublic(l, h(Probe)), "", `${l}: a file that fails to load removes the player`);
    } finally {
      driver.store = null;
    }
  }
  // mutant: a player that ignores the error would still render
  assert.notEqual(renderPublic("fr", h(ListenPlayer, { src: SAMPLE })), "", "mutant baseline: a healthy player renders");
  console.log("  ✓ fr/en: labelled toggle, title, drawn waveform, no time before metadata; a load error renders nothing");
  // The vox CSP allows media from 'self' ONLY (lib/vox-headers.ts): the player
  // plays the same-origin path directly, never through a blob: / object URL /
  // data: URI (those would need media-src blob: / data:).
  const indirectAudio = (src: string) => /createObjectURL|\bBlob\b|blob:|data:audio|data:|FileReader|fetch\(/.test(src.replace(/^\s*\/\/.*$/gm, ""));
  const playerSrc = readFileSync(join(__dirname, "..", "..", "components/vox/ListenPlayer.tsx"), "utf8");
  assert.ok(!indirectAudio(playerSrc), "the player never builds an object URL / data: URI");
  assert.match(playerSrc, /<audio\s[^>]*src=\{src\}/, "the <audio> plays the server's path as is");
  assert.ok(indirectAudio(`${playerSrc}\nconst u = URL.createObjectURL(new Blob([]));`), "mutant: an object URL is caught");
  assert.ok(indirectAudio(`${playerSrc}\nconst u = "data:audio/mp3;base64,AAAA";`), "mutant: a data: URI is caught");
  console.log("  ✓ the player plays the same-origin path directly (no object URL, no data:), so media-src 'self' suffices");

  // ── 5. Demo ───────────────────────────────────────────────────────────────
  console.log("5. demo");
  for (const l of VOX_LOCALES) {
    const html = renderToStaticMarkup(DemoCall({ locale: l, e164: DEMO }) as ReactElement);
    assert.match(html, new RegExp(`<a class="vx-demo__num" href="tel:\\${DEMO}" dir="ltr"`), `${l}: a tel: link`);
    assert.ok(html.includes(`>${formatPhone(DEMO)}</a>`) && formatPhone(DEMO) === "+33 1 00 00 00 00", `${l}: the number formatted`);
    assert.match(html, /<h2 class="vx-demo__t">/);
    const text = textOf(html);
    assert.doesNotMatch(text, FIGURE, `${l}: no figure`);
    assert.doesNotMatch(text, /rapide|instantan|latence|seconde|fast|instant|latency|second|\bms\b/i, `${l}: no speed claim`);
    assert.doesNotMatch(text, SUPPLIERS, `${l}: no supplier`);
  }
  assert.match("Il répond en 0,8 s", FIGURE, "mutant: a figure is caught");
  console.log("  ✓ fr/en: tel: href, formatted number, no figure, no speed claim, no supplier");

  // ── 6. The J3 copy: no supplier, no other site, the 12 px floor is CSS ────
  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox;
    const copy = JSON.stringify([V.tryAgent, V.listen, V.demo, V.testResult]);
    assert.doesNotMatch(copy, SUPPLIERS, `${l}: J3 copy names no supplier / channel / site`);
    assert.doesNotMatch(copy, FIGURE, `${l}: no figure in the copy`);
  }
  assert.match("Propulsé par OpenAI", SUPPLIERS, "mutant: a supplier is caught");
  console.log("6. ✓ J3 copy: no supplier, channel or other site; no figure");

  console.log("vox-landing-j3: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
