// Direction C (Jonathan 13/12, board « Accueil C »), PR 2: the vox HOME.
//   1. the try card (components/vox/AgentTester.tsx): a kit card (radius
//      token, card shadow, no border, no heavy rule); the select's sample
//      option exists ONLY when the page passes the flag (VOX_SAMPLE_AGENT_LIVE,
//      a code constant), its words are the board's corrected ones (a hair
//      salon, never a shop), choosing it sends SAMPLE_AGENT_URL (imported,
//      never typed, never in the server HTML); with the flag off the card is
//      the address field alone; the home's static import graph reaches no
//      room SDK (the microphone SDK stays a click-time import elsewhere);
//   2. the feature grid: five cards = six cells (the meeting photo spans
//      two), 3 × 2 from 900 px with 300 px rows and a 20 px gap, one column
//      under it (the photo keeping the row height); mock numbers only, the
//      contract's field / status, the languages in words;
//   3. motion: the hero conversation, the status dot, the card entrances and
//      the try card's bars go through the engine (plan.ts / engine.ts) only:
//      reduced motion → nothing; a live switch to reduce cancels; loops paused
//      until seen; transform / opacity only; a loop planted outside the
//      engine is caught by the source guard;
//   4. the public header's heavy rule is softened to the hairline token;
//   5. the new copy: no figure, no other site, no supplier, no shop;
//   6. VP 14/12, the try card is HONEST: « Tester l'agent » (own URL only;
//      with the sample a chip click sends at once), a status line that says
//      what happens (the sample has its own idle line), no « appel » / "call" anywhere on the card
//      (its rendered text in every state: idle, in flight, answered, each
//      error), the voice bars only in flight, under it the line to the real
//      voice (the sign-up page + the mic button's REAL label);
//   7. the order of the home's sections (hero → grid → three steps → signal
//      path → contract → pricing), the three steps in kit cards with round
//      markers, and every header nav link on the home resolving to a section
//      id on the page or a real route (« Fonctionnement » → the three steps);
//      a planted dead anchor / route is RED;
//   8. the true words: the mic and languages cards pinned; the languages
//      card tied to tamara-voice CALL_START_LANGUAGES (a mutant list is RED);
//      nothing on the home says the SITE is in Hebrew (planted claims RED);
//      no vox copy (fr + en, help, contract, calls) says Tamara follows the
//      caller's language (VP 14/12: false; planted variants RED).
// Provoked states (declared): process.env VOICE_TRY is set to "on" for one landing render per locale
// and restored (#669: the voice row); process.env VOX_MIC_TEST is "on" (prod's value) for every home render
// but the C7 pair's "unset" one, and restored; process.env PUBLIC_AGENT_TEST is set to "on"
// for one render and restored; the router's pathname is provided ("/fr",
// "/fr/tarifs") through PathnameContext for the nav renders; globalThis.fetch is replaced by a recorder
// (never the network). Source + mini DOM only: no browser, no DB. Mock data only.
// Run with:  npx tsx scripts/tests/vox-home-c.test.ts   (and under TZ=UTC)
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import Module from "node:module";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { voxTestCardTitle } from "../../components/vox/test-card-title";

// "react" as AgentTester sees it (the hook driver), as in vox-landing-j3.
const DRIVER = path.join(__dirname, "lib", "react-hook-driver.ts");
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const parent = rest[0] as { filename?: string } | undefined;
  if (req === "react" && parent?.filename?.endsWith(path.join("components", "vox", "AgentTester.tsx"))) return DRIVER;
  return resolveNext.call(this, req, ...rest);
};

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const params = (locale: string) => Promise.resolve({ locale });
const dec = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
const textOf = (html: string) => dec(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
const SUPPLIERS = /openai|grok|xai\b|twilio|livekit|elevenlabs|deepgram|cartesia|gemini|google|anthropic|claude|whatsapp|vapi|retell/i;
const OTHER_SITES = /aitamara|leads\.|\bleads site|réception|reception|centre d'appels|call cent(?:er|re)|outbound|appels sortants/i;
const SHOP = /boutique|\bshop\b|magasin|\bstore\b/i;

/** Every rule (selector → body) of a stylesheet, comments stripped; @media bodies flattened with their query. */
function cssRules(src: string): { sel: string; body: string; media: string | null }[] {
  const out: { sel: string; body: string; media: string | null }[] = [];
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "");
  const walk = (s: string, media: string | null) => {
    let i = 0;
    while (i < s.length) {
      const open = s.indexOf("{", i);
      if (open < 0) break;
      const head = s.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < s.length && depth > 0) {
        if (s[j] === "{") depth++;
        else if (s[j] === "}") depth--;
        j++;
      }
      const inner = s.slice(open + 1, j - 1);
      if (head.startsWith("@media")) walk(inner, head);
      else if (head.startsWith("@")) walk(inner, media);
      else out.push({ sel: head.replace(/\s+/g, " "), body: inner, media });
      i = j;
    }
  };
  walk(code, null);
  return out;
}
const ruleOf = (rules: ReturnType<typeof cssRules>, sel: string, media: string | null = null) => rules.filter((r) => r.sel.split(",").map((x) => x.trim()).includes(sel) && r.media === media).map((r) => r.body).join("\n");

/**
 * A looping or self-animating motion outside the engine (components/vox/motion):
 * element.animate, an infinite WAAPI / motion loop, a requestAnimationFrame
 * loop or a style write in a vox component, or CSS motion in vox.css. The
 * engine owns reduced motion, so anything else would move under reduce.
 */
export function loopOutsideEngine(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    if (/components\/vox\/motion\//.test(file)) continue;
    const code = strip(src);
    if (/\.css$/.test(file)) {
      if (/@keyframes|animation\s*:|transition\s*:/.test(code)) out.push(`${file}: CSS motion`);
      continue;
    }
    if (!/\.(tsx?|mjs)$/.test(file)) continue;
    if (/\.animate\(|iterations\s*:\s*Infinity|repeat\s*:\s*(?:Infinity|Number\.POSITIVE_INFINITY)|requestAnimationFrame\(/.test(code)) out.push(`${file}: a loop outside the engine`);
  }
  return out;
}

/** Static (non-dynamic) imports of a source file, resolved inside the repo; bare packages returned as is. */
function staticImports(file: string): string[] {
  const src = strip(readFileSync(file, "utf8"));
  const specs = [...src.matchAll(/^\s*(?:import|export)\s+(?:type\s+)?(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm)].filter((m) => !/^\s*import\s+type\b|^\s*export\s+type\b/.test(m[0])).map((m) => m[1]);
  const out: string[] = [];
  for (const s of specs) {
    const base = s.startsWith("@/") ? path.join(ROOT, s.slice(2)) : s.startsWith(".") ? path.resolve(path.dirname(file), s) : null;
    if (!base) {
      out.push(s);
      continue;
    }
    const hit = [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts"), path.join(base, "index.tsx")].find((p) => existsSync(p) && !p.endsWith(path.sep) && /\.(tsx?)$/.test(p));
    if (hit) out.push(hit);
  }
  return out;
}
/** Every package the home page's STATIC import graph pulls in (dynamic import() is a click-time chunk). */
function homeGraphPackages(entries: readonly string[]): { packages: Set<string>; files: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const stack = entries.map((e) => path.join(ROOT, e));
  while (stack.length) {
    const f = stack.pop()!;
    if (files.has(f)) continue;
    files.add(f);
    for (const dep of staticImports(f)) {
      if (dep.startsWith(ROOT)) stack.push(dep);
      else packages.add(dep);
    }
  }
  return { packages, files };
}

async function main() {
  const { VOX_MESSAGES } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  type VoxLocale = (typeof VOX_LOCALES)[number];
  const { voxClientMessages } = await import("../../components/vox/client-messages");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { default: VoxRootLayout } = await import("../../app/vox-site/[locale]/layout");
  const { default: HomePage } = await import("../../app/vox-site/[locale]/page");
  const { AgentTester, AgentTesterView, tryTarget, TRY_BARS } = await import("../../components/vox/AgentTester");
  const { SAMPLE_AGENT_URL, VOX_SAMPLE_AGENT_LIVE } = await import("../../components/vox/sample-agent");
  const { FEATURE_CARDS, FeatureGrid } = await import("../../components/vox/FeatureGrid");
  const { HERO_BUBBLES } = await import("../../components/vox/HomeHero");
  const { MOCK_NUMBERS } = await import("../../components/vox/mock");
  const { VOX_CONTRACT, voxResponseExample } = await import("../../components/vox/contract-facts");
  const { startVoxMotion, voiceBarsLoop } = await import("../../components/vox/motion/engine");
  type MotionWindow = Parameters<typeof startVoxMotion>[0];
  type HoverWindow = Parameters<typeof voiceBarsLoop>[0];
  const P = await import("../../components/vox/motion/plan");
  const { FakeIO, fakeWindow, MiniDom } = await import("./lib/vox-mini-dom");
  type FakeAnimation = InstanceType<typeof import("./lib/vox-mini-dom").FakeAnimation>;
  const { copyFigureOffenders, tokenBlock } = await import("./lib/vox-source-rules");
  const { voxSources } = await import("./lib/vox-import-guard");
  const { driver } = await import("./lib/react-hook-driver-state");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");
  const { setRequestHeaders } = await import("./lib/site-render-harness");

  const css = read("app/vox-site/vox.css");
  const TOKENS = tokenBlock(css, ":root");
  const rules = cssRules(css);
  const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  // #692: the voice row's faces render under the public scope WITH its gated copy, as the page nests it (gate on).
  const renderPublic = (l: VoxLocale, node: ReactNode, gates: { voiceTry?: boolean } = {}) =>
    renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxClientMessages(l, "public", gates) }, node)));
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  // VOX_MIC_TEST (C7): "on" by default, as prod (scripts/lib/prod-switches.mjs); `mic: false` = unset.
  const landing = async (l: VoxLocale, tester: boolean, mic = true) => {
    const saved = process.env.PUBLIC_AGENT_TEST;
    const savedMic = process.env.VOX_MIC_TEST;
    if (tester) process.env.PUBLIC_AGENT_TEST = "on";
    else delete process.env.PUBLIC_AGENT_TEST;
    if (mic) process.env.VOX_MIC_TEST = "on";
    else delete process.env.VOX_MIC_TEST;
    try {
      return renderToStaticMarkup((await VoxRootLayout({ children: (await HomePage({ params: params(l) })) as ReactElement, params: params(l) })) as ReactElement);
    } finally {
      if (saved === undefined) delete process.env.PUBLIC_AGENT_TEST;
      else process.env.PUBLIC_AGENT_TEST = saved;
      if (savedMic === undefined) delete process.env.VOX_MIC_TEST;
      else process.env.VOX_MIC_TEST = savedMic;
    }
  };

  // ── 1. The try card ─────────────────────────────────────────────────────────
  {
    const WORDS = {
      fr: { sample: "Exemple : machines à café", own: "Votre agent (collez son adresse)", start: "Tester l'agent", title: "Essayez tout de suite, sans compte" },
      en: { sample: "Sample: coffee machines", own: "Your agent (paste its address)", start: "Test the agent", title: "Try it now, no account needed" },
    } as const;
    const view = (l: VoxLocale, sampleAgent: boolean, choice: "sample" | "own") =>
      renderPublic(l, h(AgentTesterView, { locale: l, url: "", state: null, onUrl() {}, onSubmit() {}, sampleAgent, choice, onChoice() {} }));
    for (const l of VOX_LOCALES) {
      const W = WORDS[l];
      const V = VOX_MESSAGES[l].Vox.tryAgent;
      assert.deepEqual({ sample: V.sample, own: V.own, start: V.start, title: V.title }, W, `${l}: the board's words (21/12: coffee machines)`);
      // flag ON: the select, the sample chosen by default, no address field
      const on = view(l, true, "sample");
      const opts = [...on.matchAll(/<option value="([a-z]+)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], dec(m[2])]);
      assert.deepEqual(opts, [["sample", W.sample], ["own", W.own]], `${l}: the two options`);
      assert.match(on, /<label class="vx-try__title" for="[^"]+-choice">/, `${l}: the select is labelled by the card's title`);
      assert.doesNotMatch(on, /<input/, `${l}: the sample needs no address field`);
      // VP 14/12 (one gesture): the sample has no « Tester l'agent » button, a chip sends; its own idle line
      assert.ok(!textOf(on).includes(W.start) && !/type="submit"/.test(on), `${l}: the sample → no « ${W.start} » button`);
      assert.ok(textOf(on).includes(V.sampleStatus) && !textOf(on).includes(V.status), `${l}: the sample's idle line`);
      for (const html of [view(l, true, "own"), view(l, false, "own")]) assert.ok(textOf(html).includes(W.start) && textOf(html).includes(V.status), `${l}: own URL → « ${W.start} » + her status line`);
      // VP 14/12: the « Tamara enverra une requête d'essai… » line is gone (the status line alone says what happens)
      for (const html of [on, view(l, true, "own"), view(l, false, "own")]) {
        assert.doesNotMatch(textOf(html), /requête d'essai|test request/i, `${l}: no « requête d'essai » line on the card`);
        assert.doesNotMatch(html, /vx-try__note/, `${l}: no note paragraph`);
      }
      // flag ON, own agent: the address field comes back
      const own = view(l, true, "own");
      assert.match(own, /<input[^>]*type="url"/, `${l}: own agent → the address field`);
      // flag OFF: no select, no sample option, the title + the address field
      const off = view(l, false, "own");
      assert.doesNotMatch(off, /<select|<option|value="sample"/, `${l}: flag off → no select, no sample option`);
      assert.ok(!textOf(off).includes(W.sample), `${l}: flag off → no sample words`);
      assert.match(off, /<p class="vx-try__title">/, `${l}: flag off → the title alone`);
      assert.match(off, /<input[^>]*type="url"/);
      // even if a stale "sample" choice reached a flag-off view, nothing of the sample shows
      assert.doesNotMatch(view(l, false, "sample"), /<select|value="sample"/);
      for (const html of [on, own, off]) {
        assert.ok(!html.includes(SAMPLE_AGENT_URL) && !OTHER_SITES.test(html), `${l}: the sample's address is never in the HTML`);
        assert.doesNotMatch(textOf(html), SHOP, `${l}: never a shop`);
        // the status line at rest: NO bars (VP 14/12: bars only in flight), an empty live region
        assert.match(html, /<div class="vx-try__status" data-vx-state="idle"><p class="vx-try__res" id="[^"]+" role="status"><\/p><\/div>/, `${l}: idle status line, empty live region, no bars`);
      }
      const running = renderPublic(l, h(AgentTesterView, { locale: l, url: "", state: "running", onUrl() {}, onSubmit() {}, sampleAgent: true, choice: "sample", onChoice() {} }));
      assert.match(running, /data-vx-state="live"/, `${l}: running → live`);
      assert.match(running, new RegExp(`<div class="vx-try__status" data-vx-state="live"><span class="vx-bars vx-try__bars" data-vx-bars="driven" aria-hidden="true">(?:<i></i>){${TRY_BARS}}</span>`), `${l}: in flight → the driven bars`);
      assert.ok(textOf(running).includes(VOX_MESSAGES[l].Vox.testResult.testing), `${l}: running → the shared "testing" words`);
    }
    // the address a test sends
    assert.equal(tryTarget("sample", "", true), SAMPLE_AGENT_URL, "sample + flag → SAMPLE_AGENT_URL");
    assert.equal(tryTarget("sample", "  https://agent.example.test/v ", false), "https://agent.example.test/v", "flag off → never the sample");
    assert.equal(tryTarget("own", "  https://agent.example.test/v ", true), "https://agent.example.test/v", "own → the trimmed address");
    assert.equal(tryTarget("own", "   ", true), "", "own, empty → nothing to send");
    assert.notEqual(tryTarget("sample", "", false), SAMPLE_AGENT_URL, "mutant guard: the flag gates the sample");
    // driven: flag on, the default choice is the sample, one click sends SAMPLE_AGENT_URL
    const realFetch = globalThis.fetch;
    for (const l of VOX_LOCALES) {
      const sent: unknown[] = [];
      globalThis.fetch = (async (_u: string, init?: RequestInit) => {
        sent.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ ok: true, fitsVoice: true }), { status: 200, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      driver.store = [];
      let el: ReactElement | null = null;
      const Probe = () => {
        driver.cursor = 0;
        el = AgentTester({ locale: l, sampleAgent: true }) as ReactElement;
        return el;
      };
      try {
        renderPublic(l, h(Probe));
        const props = () =>
          (el as unknown as ReactElement).props as { onSubmit: (e: unknown) => Promise<void>; onChoice: (c: "sample" | "own") => void; onQuestion: (q: "budget") => Promise<void>; choice: string };
        assert.equal(props().choice, "sample", `${l}: flag on → the sample is the default choice`);
        await props().onQuestion("budget");
        assert.deepEqual(sent, [{ url: SAMPLE_AGENT_URL, language: l, question: "budget" }], `${l}: a chip click → the sample's address, once, through the public test`);
        // switching to « Votre agent » with no address sends nothing
        props().onChoice("own");
        renderPublic(l, h(Probe));
        await props().onSubmit({ preventDefault() {} });
        assert.equal(sent.length, 1, `${l}: own agent, empty → no request`);
        // flag OFF: the default is the visitor's own agent
        driver.store = [];
        const Off = () => {
          driver.cursor = 0;
          el = AgentTester({ locale: l }) as ReactElement;
          return el;
        };
        renderPublic(l, h(Off));
        assert.equal(props().choice, "own", `${l}: flag off → own agent`);
        await props().onSubmit({ preventDefault() {} });
        assert.equal(sent.length, 1, `${l}: flag off, empty → nothing sent (never the sample)`);
      } finally {
        driver.store = null;
        globalThis.fetch = realFetch;
      }
    }
    // the page reads the CODE constant (live since #658) and passes the way to the real voice
    const page = read("app/vox-site/[locale]/page.tsx");
    // #669: + the voice row's prop, only under the server-read `voiceTry` (vox-claims C7 pins how it is read)
    assert.match(
      page,
      /<AgentTester\s+locale=\{locale\}\s+sampleAgent=\{VOX_SAMPLE_AGENT_LIVE\}\s+demo=\{tryDemo\(published, locale\)\}\s+voiceWay=\{micTest \? \{ signupHref: signUpPath\("vox", locale\), micLabel: voxTestCardTitle\(locale\) \} : undefined\}\s+voiceTry=\{voiceTry \? \{ signupHref: signUpPath\("vox", locale\) \} : undefined\}\s+\/>/,
      "the page passes the code constant + the published demo + (mic test on) the sign-up page and the mic button's real label + (voice try on) the voice row",
    );
    for (const l of VOX_LOCALES) {
      const html = await landing(l, true);
      const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
      assert.match(main, /data-vx-try=""/, `${l}: tester on → the try card`);
      if (VOX_SAMPLE_AGENT_LIVE) assert.match(main, /<option value="sample"/, `${l}: the flag is live → the sample option`);
      else assert.doesNotMatch(main, /<select|value="sample"/, `${l}: the flag is off (until #658) → no sample option`);
      assert.ok(!main.includes(SAMPLE_AGENT_URL), `${l}: the sample's address is not in the server HTML`);
      // 22/12: the card left the text column: its own band, right under the hero, before the grid
      const order = ['class="vx-acts"', 'class="vx-media"', 'id="essai"', "data-vx-try", 'id="inclus"'].map((s) => main.indexOf(s));
      assert.ok(order.every((x, i) => x > 0 && (i === 0 || x > order[i - 1])), `${l}: actions → photo → band → try card → grid (${order})`);
    }
    // the source never types the address, reads no env, opens no microphone
    const src = strip(read("components/vox/AgentTester.tsx"));
    assert.doesNotMatch(src, /https?:\/\/|aitamara|process\.env|getUserMedia|mic-room|mic-transport|livekit/i, "AgentTester: no typed address, no env, no microphone");
    assert.match(src, /import \{ SAMPLE_AGENT_URL\b[^}]*\} from "\.\/sample-agent";/, "the address is imported");
    // the home's static import graph reaches no room SDK (dynamic import() = a click-time chunk)
    const graph = homeGraphPackages(["app/vox-site/[locale]/page.tsx", "app/vox-site/[locale]/layout.tsx"]);
    assert.ok(graph.files.has(path.join(ROOT, "components/vox/AgentTester.tsx")) && graph.files.has(path.join(ROOT, "components/vox/motion/engine.ts")), "the walk reaches the try card and the engine");
    assert.deepEqual([...graph.packages].filter((p) => /livekit|@livekit/.test(p)), [], "no room SDK in the home's static graph");
    assert.ok(![...graph.files].some((f) => /components\/vox\/mic-room\.ts$/.test(f)), "mic-room is never a static import of the home");
    assert.match(read("components/vox/mic-transport.ts"), /loadRoom: \(\) => import\("\.\/mic-room"\)/, "the room step stays a dynamic import");
    // CSS: the kit card (radius token, card shadow, no border, no heavy rule)
    const tryCss = ruleOf(rules, ".vx-try");
    assert.match(tryCss, /border-radius: var\(--vx-radius-card\);/, "radius 24 from the token");
    assert.match(tryCss, /box-shadow: var\(--vx-shadow-card\);/, "the card shadow");
    assert.match(tryCss, /background: var\(--vx-surface-raised\);/, "white");
    assert.doesNotMatch(tryCss, /border(?!-radius)/, "no border, no heavy rule");
    assert.ok(rules.filter((r) => /(?:^|[\s,])\.vx-try(?:[\s,:]|$)/.test(r.sel)).every((r) => !/border(?!-radius)/.test(r.body)), "no rule gives the card a border back");
    assert.equal(TOKENS["--vx-radius-card"], "24px");
    // under 900 px (VP 14/12): the select spans the card, smaller inline padding, tokens only (the kit's breakpoint)
    const NARROW = "@media (max-width: 56.249rem)";
    assert.match(ruleOf(rules, ".vx-try__choice"), /inline-size: 100%;/, "the select's wrapper spans the card");
    assert.match(ruleOf(rules, ".vx-try", NARROW), /^\s*padding-inline: var\(--vx-space-3\);\s*$/, "390: the card's inline padding from a token");
    assert.match(ruleOf(rules, ".vx-try__choice select", NARROW), /padding-inline-start: var\(--vx-space-2\);\s*padding-inline-end: var\(--vx-space-7\);/, "390: the select's inline padding from tokens");
    assert.match(ruleOf(rules, ".vx-try__choice::after", NARROW), /inset-inline-end: var\(--vx-space-3\);/, "390: the caret follows");
    for (const r of rules.filter((x) => x.media === NARROW && /vx-try/.test(x.sel))) assert.doesNotMatch(r.body, /\d+px/, `390 ${r.sel}: tokens only`);
    console.log("  ✓ 1. try card: the kit card; sample option only with the flag (coffee machines), sends SAMPLE_AGENT_URL (imported, never in the HTML); flag off → the address field alone; no room SDK in the home's static graph");
  }

  // ── 2. The feature grid ─────────────────────────────────────────────────────
  {
    assert.deepEqual(FEATURE_CARDS.map((c) => c.key), ["numbers", "contract", "mic", "meeting", "languages"]);
    assert.equal(FEATURE_CARDS.reduce((n, c) => n + c.span, 0), 6, "six cells: 3 × 2");
    assert.deepEqual(FEATURE_CARDS.filter((c) => c.span === 2).map((c) => c.key), ["meeting"], "the meeting photo spans two");
    for (const l of VOX_LOCALES) {
      const F = VOX_MESSAGES[l].Vox.home.features;
      const html = renderToStaticMarkup(h(FeatureGrid, { locale: l, n: 1, micTest: true }));
      const cards = [...html.matchAll(/<li class="(vx-feat__card[^"]*)" data-vx-card="" data-vx-feat="([a-z]+)">/g)].map((m) => [m[2], m[1]]);
      assert.deepEqual(cards.map((c) => c[0]), FEATURE_CARDS.map((c) => c.key), `${l}: five cards, in order`);
      assert.deepEqual(Object.fromEntries(cards), {
        numbers: "vx-feat__card vx-feat__card--accent",
        contract: "vx-feat__card",
        mic: "vx-feat__card vx-feat__card--signal",
        meeting: "vx-feat__card vx-feat__card--photo",
        languages: "vx-feat__card",
      }, `${l}: ultramarine, white, yellow, photo, white`);
      assert.match(html, /<ul class="vx-feat" data-vx-cards="">/, `${l}: the cards rise as one group`);
      // numbers: the three mock numbers, nothing else
      const nums = [...html.matchAll(/<span dir="ltr">([^<]+)<\/span>/g)].map((m) => m[1]);
      assert.deepEqual(nums, MOCK_NUMBERS.slice(0, 3), `${l}: the site's mock numbers, exactly`);
      for (const n of nums) assert.match(n, /^\+33 1 00 00 00 0\d$/);
      // the code picture: the contract's request field and answer key, its OK status
      assert.ok(VOX_CONTRACT.fields.includes("question"), "the request field shown is the contract's");
      assert.match(voxResponseExample({ question: "", callerSaid: "", prevUser: "", prevAgent: "", answer: "x" }), /"answer": "x"/, "the answer key shown is the contract's");
      const code = dec(html.match(/<pre class="vx-feat__ill vx-feat__code" dir="ltr"[^>]*><code>([\s\S]*?)<\/code><\/pre>/)?.[1] ?? "").replace(/<[^>]+>/g, "");
      assert.equal(code, `POST ${F.contract.target}\n${JSON.stringify({ question: F.contract.question })}\n\n${VOX_CONTRACT.okStatus}\n${JSON.stringify({ answer: F.contract.answer })}`, `${l}: the POST / JSON pair`);
      // the meeting: the photo, badged « Bientôt »; the languages in their own names
      const meeting = html.slice(html.indexOf('data-vx-feat="meeting"'), html.indexOf('data-vx-feat="languages"'));
      assert.match(meeting, /<img [^>]*src="\/vox\/meeting-1280\.jpg"[^>]*loading="lazy"/, `${l}: the meeting photo, lazy`);
      assert.match(meeting, new RegExp(`<span class="vx-feat__badge">${F.meeting.badge}</span>`), `${l}: badged`);
      assert.equal(F.meeting.badge, l === "fr" ? "Bientôt" : "Coming soon");
      assert.match(html, /<li lang="he" dir="rtl" class="vx-feat__lang">עברית<\/li>/, `${l}: Hebrew in its own name and direction`);
      assert.match(F.languages.title, l === "fr" ? /^Trois langues/ : /^Three languages/, `${l}: « trois langues » in words`);
      // no figure in the visible text but the mock numbers; no logo
      // (the § number of the rail is generated by Section, not copy)
      const visible = textOf(html.replace(/<pre[\s\S]*?<\/pre>/g, "").replace(/<p class="vx-sec__n"><b>§ \d+<\/b>/, "")).replace(/\+33 1 00 00 00 0\d/g, "");
      assert.doesNotMatch(visible, /\d/, `${l}: no figure`);
      assert.doesNotMatch(html, /logo/i, `${l}: no customer logo`);
    }
    // the grid: one column, then 3 × 2 from 900 px; 300 px rows, 20 px gap
    const BP = "@media (min-width: 56.25rem)";
    const base = ruleOf(rules, ".vx-feat");
    assert.match(base, /grid-template-columns: minmax\(0, 1fr\);/, "390: one column");
    assert.match(base, /grid-auto-rows: minmax\(300px, auto\);/, "390: every card at least the row height (the photo keeps it)");
    assert.match(base, /gap: 20px;/, "20 px gap");
    const wide = ruleOf(rules, ".vx-feat", BP);
    assert.match(wide, /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/, "900+: three columns");
    assert.match(wide, /grid-auto-rows: 300px;/, "900+: 300 px rows");
    assert.match(ruleOf(rules, ".vx-feat__card--photo", BP), /grid-column: span 2;/, "the photo card spans two columns");
    assert.doesNotMatch(ruleOf(rules, ".vx-feat__card--photo"), /grid-column/, "390: it spans one");
    // C7: the mic card off → the contract card spans two from 900 px (no hole); not under 900 px.
    const NO_MIC = '.vx-feat:not(:has(> [data-vx-feat="mic"])) > [data-vx-feat="contract"]';
    assert.match(ruleOf(rules, NO_MIC, BP), /grid-column: span 2;/, "900+, mic card off: the contract card spans two");
    assert.equal(ruleOf(rules, NO_MIC), "", "390: no such rule (one column)");
    // The packing, as the browser fills a 3-column grid row by row (no dense flow): no empty cell, either way.
    const holes = (spans: number[]) => {
      let col = 0;
      let empty = 0;
      for (const w of spans) {
        if (col + w > 3) {
          empty += 3 - col;
          col = 0;
        }
        col = (col + w) % 3;
      }
      return empty + (col ? 3 - col : 0);
    };
    const spansOf = (mic: boolean) =>
      FEATURE_CARDS.filter((c) => mic || c.key !== "mic").map((c) => (c.key === "contract" && !mic ? 2 : c.span));
    assert.equal(holes(spansOf(true)), 0, "mic on: five cards, six cells, no hole");
    assert.equal(holes(spansOf(false)), 0, "mic off: four cards, six cells, no hole");
    assert.equal(holes(FEATURE_CARDS.filter((c) => c.key !== "mic").map((c) => c.span)), 1, "mutant: without the rule, one hole");
    // VP 14/12 (A): the meeting card's title is white on the ink scrim (like its line), never the global ultramarine h3;
    // the ultramarine card's title is white too (the browser suite 93 (g) measures both)
    assert.match(ruleOf(rules, ".vx-feat__card--photo .vx-feat__t"), /color: var\(--vx-on-inverse\);/, "the meeting title: white on the scrim");
    assert.match(ruleOf(rules, ".vx-feat__card--accent .vx-feat__t"), /color: var\(--vx-on-accent\);/, "the numbers title: white on ultramarine");
    assert.equal(TOKENS["--vx-on-inverse"], "#ffffff");
    const card = ruleOf(rules, ".vx-feat__card");
    assert.match(card, /border-radius: var\(--vx-radius-media\);/, "feature cards: radius 28 (token)");
    assert.match(card, /box-shadow: var\(--vx-shadow-card\);/);
    assert.doesNotMatch(card, /border:/, "no border");
    assert.match(ruleOf(rules, ".vx-media"), /border-radius: var\(--vx-radius-media\);/, "the hero photo frame: radius 28 (token)");
    assert.equal(TOKENS["--vx-radius-media"], "28px");
    // C7 (VP 14/12): the mic card follows the account's mic test (voxMicTestEnabled, the mic route's reader):
    // on → the card; unset → no card (the four others stay, in order). Rendered home and the grid alone.
    for (const l of VOX_LOCALES) {
      const micCard = (html: string) => (html.match(/data-vx-feat="mic"/g) ?? []).length;
      const F = VOX_MESSAGES[l].Vox.home.features;
      const on = await landing(l, true, true);
      const off = await landing(l, true, false);
      assert.equal(micCard(on), 1, `${l}: VOX_MIC_TEST=on → the mic card`);
      assert.ok(textOf(on).includes(F.mic.text), `${l}: on → its words`);
      assert.equal(micCard(off), 0, `${l}: VOX_MIC_TEST unset → no mic card`);
      assert.ok(!textOf(off).includes(F.mic.text) && !textOf(off).includes(F.mic.title), `${l}: unset → none of its words`);
      const offCards = [...off.matchAll(/data-vx-feat="([a-z]+)"/g)].map((m) => m[1]);
      assert.deepEqual(offCards, ["numbers", "contract", "meeting", "languages"], `${l}: unset → the four other cards, in order`);
      assert.equal(micCard(renderToStaticMarkup(h(FeatureGrid, { locale: l, n: 1 }))), 0, `${l}: the grid without the prop → no mic card`);
      // the try card's invitation to the mic test (tryAgent.hear) follows the same switch
      assert.equal((on.match(/data-vx-try-hear=""/g) ?? []).length, 1, `${l}: on → the try card's mic invitation`);
      assert.equal((off.match(/data-vx-try-hear=""/g) ?? []).length, 0, `${l}: unset → no mic invitation on the try card`);
    }
    assert.match(read("app/vox-site/[locale]/page.tsx"), /const micTest = voxMicTestEnabled\(\);/, "the home reads the mic route's own reader once");
    assert.match(read("app/vox-site/[locale]/page.tsx"), /<FeatureGrid locale=\{locale\} n=\{1\} micTest=\{micTest\} \/>/, "the grid gets it");
    assert.match(read("app/vox-site/[locale]/page.tsx"), /import \{ voxMicTestEnabled \} from "@\/lib\/live-test\/voice-test";/, "imported from the one reader");
    console.log("  ✓ 2. feature grid: five cards = six cells (the meeting spans two), 3 × 2 from 900 px (300 px rows, 20 px gap), one column under; mock numbers, the contract's field / status, no figure, no logo");
  }

  // ── 3. Motion: through the engine only ─────────────────────────────────────
  {
    const T = P.readMotionTokens((n) => TOKENS[n] ?? "")!;
    assert.ok(T, "every motion token, the new ones included, is defined");
    assert.equal(T.convo, 12000, "the conversation loops in about 12 s");
    assert.equal(TOKENS["--vx-motion-rise-card"], "18px", "cards rise 18 px");
    assert.ok(T.stagger >= 80 && T.stagger <= 120, `staggered 80–120 ms (${T.stagger})`);
    for (const k of ["convo", "pulse", "riseCard"] as const) assert.equal(P.readMotionTokens((n) => (n === P.MOTION_TOKENS[k] ? "" : (TOKENS[n] ?? ""))), null, `missing ${P.MOTION_TOKENS[k]} → no motion`);
    // the plan: bubbles one by one, all in place before the hold ends, then the fade
    const plan = P.convoPlan(HERO_BUBBLES.length, T);
    assert.equal(plan.cycle, T.convo);
    assert.ok(plan.starts.every((s, i) => i === 0 || s > plan.starts[i - 1]), "one by one");
    assert.ok(plan.starts.at(-1)! + plan.inShare < P.CONVO_HOLD_END, "all in place before the hold ends");
    assert.ok(plan.holdFrom > plan.starts.at(-1)! && plan.holdFrom <= P.CONVO_HOLD_END, "the loop starts in the hold");
    for (const s of plan.starts) {
      const fr = P.bubbleFrames(s, plan.inShare, "18px");
      assert.deepEqual(P.frameOffenders(fr), [], "transform / opacity only");
      assert.ok(fr.every((f, i) => i === 0 || (f.offset ?? 0) >= (fr[i - 1].offset ?? 0)), "offsets in order");
      assert.deepEqual(fr.find((f) => f.offset === P.CONVO_HOLD_END), { offset: P.CONVO_HOLD_END, opacity: 1, transform: "translateY(0)" }, "held");
    }
    assert.deepEqual(P.frameOffenders(P.PULSE_RING), []);

    // the engine on the real home markup (tester on: the try card is in it)
    const home = await landing("fr", true);
    const body = home.slice(home.indexOf("<body"), home.indexOf("</body>") + 7);
    type Env = ReturnType<typeof fakeWindow>;
    const session = (reduced: boolean, below = false) => {
      const dom = new MiniDom(body);
      if (below) dom.all("*").forEach((e) => (e.rectTop = 5000));
      const env: Env = fakeWindow(dom, { reduced, tokens: TOKENS });
      const stop = startVoxMotion(env.win as unknown as MotionWindow);
      return { dom, env, stop };
    };
    const isLoop = (a: FakeAnimation) => a.call.options.iterations === Infinity;
    {
      const { dom, env, stop } = session(true);
      assert.equal(dom.animations.length, 0, "reduced motion: zero animations on the home");
      assert.equal(FakeIO.all.length, 0, "reduced motion: zero observers");
      stop();
      assert.equal(env.listenerCount(), 0);
    }
    {
      const { dom, env, stop } = session(false);
      const convo = dom.all("[data-vx-convo]")[0];
      const bubbles = dom.all("[data-vx-bubble]");
      assert.equal(bubbles.length, 3, "three bubbles");
      const bubbleAnims = dom.animations.filter((a) => a.call.el.hasAttribute("data-vx-bubble"));
      assert.equal(bubbleAnims.length, 3, "one loop per bubble");
      for (const [i, a] of bubbleAnims.entries()) {
        assert.ok(isLoop(a), "a loop");
        assert.equal(a.call.options.duration, T.convo, "one shared ~12 s cycle");
        assert.equal(a.call.options.delay, -Math.round(plan.holdFrom * T.convo), "it starts in the hold (every bubble shown)");
        assert.deepEqual(a.call.frames, P.bubbleFrames(plan.starts[i], plan.inShare, TOKENS["--vx-motion-rise-card"]));
        assert.equal(a.playState, "paused", "paused until seen");
      }
      const dotAnim = dom.animations.find((a) => a.call.el.hasAttribute("data-vx-dot"))!;
      assert.ok(dotAnim && isLoop(dotAnim), "the status dot pulses");
      assert.equal(dotAnim.call.options.pseudoElement, "::after", "its ring");
      assert.equal(dotAnim.call.options.duration, T.pulse);
      // the try card's bars exist only in flight (VP 14/12): none on the idle home, so the session animates none
      assert.equal(dom.all('[data-vx-bars="driven"]').length, 0, "no try-card bars at rest");
      // the hero agent's bars and the microphone card's bars loop
      const looped = new Set(dom.animations.filter((a) => a.call.el.parentElement?.hasAttribute("data-vx-bars")).map((a) => a.call.el.parentElement));
      assert.equal(looped.size, 2, "two sets of bars loop (the hero's agent, the microphone card)");
      assert.ok(dom.animations.every((a) => P.frameOffenders(a.call.frames).length === 0), "transform / opacity only");
      assert.ok(dom.animations.every(isLoop), "on screen at start: no entry (the server frame stays)");
      // seen → plays; off screen → paused
      const loopIO = FakeIO.all[0];
      loopIO.fire([convo], true);
      assert.ok(bubbleAnims.every((a) => a.playState === "running"), "seen → plays");
      loopIO.fire([convo], false);
      assert.ok(bubbleAnims.every((a) => a.playState === "paused"), "off screen → paused");
      // a live switch to reduce cancels everything
      env.mq.set(true);
      assert.ok(dom.animations.every((a) => a.cancelled), "reduce, live → every loop cancelled");
      stop();
      assert.equal(env.listenerCount(), 0, "stop(): no listener left");
    }
    {
      // below the fold: the cards rise one stagger apart, once
      const { dom, stop } = session(false, true);
      const [, , near] = FakeIO.all;
      const group = dom.all("[data-vx-cards]")[0];
      assert.ok(near.targets.has(group), "the grid is armed");
      near.fire([group], true);
      const entries = dom.animations.filter((a) => a.call.el.hasAttribute("data-vx-card"));
      assert.equal(entries.length, 5, "five cards");
      assert.deepEqual(entries.map((a) => a.call.options.delay), [0, 1, 2, 3, 4].map((k) => k * T.stagger), "staggered");
      assert.ok(entries.every((a) => !isLoop(a) && a.call.options.fill === "backwards"), "once, then back to the CSS");
      assert.deepEqual(entries[0].call.frames, P.riseFrames("18px"), "rise 18 px + fade");
      stop();
    }
    // voiceBarsLoop: the try card's bars while its test runs
    {
      const dom = new MiniDom('<body><span data-vx-bars="driven"><i></i><i></i><i></i><i></i><i></i><i></i><i></i></span></body>');
      const bars = dom.all("[data-vx-bars]")[0] as unknown as Element;
      const reduced = fakeWindow(dom, { reduced: true, tokens: TOKENS });
      const stopR = voiceBarsLoop(reduced.win as unknown as HoverWindow, bars);
      assert.equal(dom.animations.length, 0, "reduced motion: the bars stay still");
      stopR();
      assert.equal(reduced.listenerCount(), 0);
      const env = fakeWindow(dom, { reduced: false, tokens: TOKENS });
      const stop = voiceBarsLoop(env.win as unknown as HoverWindow, bars);
      assert.equal(dom.animations.length, 7, "one loop per bar");
      assert.ok(dom.animations.every((a) => isLoop(a) && a.call.options.duration === T.bar && P.frameOffenders(a.call.frames).length === 0), "scaleY loops on --vx-motion-bar");
      env.mq.set(true);
      assert.ok(dom.animations.every((a) => a.cancelled), "reduce, live → cancelled");
      env.mq.set(false);
      assert.equal(dom.animations.filter((a) => !a.cancelled).length, 7, "back → plays again");
      stop();
      assert.ok(dom.animations.every((a) => a.cancelled), "stop() cancels");
      assert.equal(env.listenerCount(), 0, "stop() removes the media listener");
      const noTok = fakeWindow(dom, { reduced: false, tokens: { ...TOKENS, "--vx-motion-bar": "" } });
      const n = dom.animations.length;
      voiceBarsLoop(noTok.win as unknown as HoverWindow, bars)();
      assert.equal(dom.animations.length, n, "a missing token → still");
    }
    // the source guard: every loop lives in the engine
    const sources = voxSources(ROOT);
    assert.deepEqual(loopOutsideEngine(sources), [], "no loop, element.animate or CSS motion outside components/vox/motion");
    const tester = sources.find((s) => s.file.endsWith(path.join("components", "vox", "AgentTester.tsx")))!;
    const hero = sources.find((s) => s.file.endsWith(path.join("components", "vox", "HomeHero.tsx")))!;
    for (const [what, planted] of [
      ["a WAAPI loop in the try card", { ...tester, src: `${tester.src}\nel.animate([{ opacity: 0 }], { duration: 9, iterations: Infinity });` }],
      ["a motion repeat in the hero", { ...hero, src: `${hero.src}\nconst t = { repeat: Infinity };` }],
      ["a rAF loop in the hero", { ...hero, src: `${hero.src}\nrequestAnimationFrame(step);` }],
      ["CSS keyframes", { file: path.join(ROOT, "app/vox-site/vox.css"), src: `${css}\n@keyframes x { to { opacity: 0; } }` }],
    ] as const) {
      assert.ok(loopOutsideEngine([planted]).length > 0, `mutant caught: ${what}`);
    }
    console.log("  ✓ 3. motion: conversation loop (~12 s, starts in the hold), dot pulse, card entrances (18 px, staggered, once), driven try bars — engine only; reduce → nothing, live reduce cancels; a loop outside the engine is caught");
  }

  // ── 4. The public header's rule, softened ───────────────────────────────────
  {
    const top = ruleOf(rules, ".vx-top");
    assert.match(top, /border-block-end: var\(--vx-border-hair\);/, "the header: the hairline token");
    assert.doesNotMatch(top, /heavy|box-shadow/, "no heavy rule, no shadow");
    assert.match(TOKENS["--vx-border-hair"], /^var\(--vx-border-hair-w\) solid var\(--vx-line\)$/, "the hairline = 1 px of the soft line colour");
    const softened = (src: string) => /border-block-end: var\(--vx-border-hair\);/.test(ruleOf(cssRules(src), ".vx-top")) && !/heavy/.test(ruleOf(cssRules(src), ".vx-top"));
    assert.equal(softened(css.replace("border-block-end: var(--vx-border-hair);\n  }\n  .vx-top__in", "border-block-end: var(--vx-border-heavy);\n  }\n  .vx-top__in")), false, "mutant caught: the heavy rule back");
    console.log("  ✓ 4. header: the heavy ultramarine rule is now the hairline token");
  }

  // ── 5. The new copy ─────────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const V = VOX_MESSAGES[l].Vox;
    const leaves = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(leaves) : []);
    const copy = [...leaves(V.home), ...leaves(V.tryAgent)];
    assert.deepEqual(copyFigureOffenders(l, copy), [], `${l}: no figure in the new copy`);
    for (const s of copy) {
      assert.doesNotMatch(s, OTHER_SITES, `${l}: "${s}" names no other site`);
      assert.doesNotMatch(s, SUPPLIERS, `${l}: "${s}" names no supplier`);
      assert.doesNotMatch(s, SHOP, `${l}: "${s}" is never a shop`);
    }
    // the try card's words ship to the client (the public scope)
    assert.ok(JSON.stringify(voxClientMessages(l, "public")).includes(JSON.stringify(V.tryAgent.sample).slice(1, -1)), `${l}: the try card's words are in the public client messages`);
  }
  assert.ok(SHOP.test("Agent de démo : une boutique"), "mutant caught: the superseded shop line");
  console.log("  ✓ 5. copy: no figure, no other site, no supplier, never a shop");

  // ── 6. The try card, honest (VP 14/12) ──────────────────────────────────────
  {
    const { signUpPath } = await import("../../lib/auth/sign-in-path");
    const { PUBLIC_TEST_REASONS, PUBLIC_TEST_REFUSALS } = await import("../../components/vox/test-result");
    const { SAMPLE_QUESTIONS, sampleAnswer } = await import("../../lib/sample-agent");
    type TesterState = Parameters<typeof AgentTesterView>[0]["state"];
    const CALL_WORD = /\bappel|\bcall/i;
    const TRUE = {
      fr: { start: "Tester l'agent", status: "Une question écrite part vers l'agent ; vous lisez ici s'il répond, et en combien de temps.", mic: "Tester en direct" },
      en: { start: "Test the agent", status: "A written question goes to the agent; you read here whether it answers, and how fast.", mic: "Test it live" },
    } as const;
    /** The bars of a rendered card: present only in flight. */
    const barsCount = (html: string) => (html.match(/class="vx-bars vx-try__bars"/g) ?? []).length;
    const barsWrong = (html: string, state: TesterState) => (state === "running" ? barsCount(html) !== 1 : barsCount(html) !== 0);
    for (const l of VOX_LOCALES) {
      const V = VOX_MESSAGES[l].Vox;
      const micLabel = voxTestCardTitle(l);
      assert.equal(micLabel, TRUE[l].mic, `${l}: the mic button's real label (account messages)`);
      assert.equal(V.tryAgent.start, TRUE[l].start, `${l}: the button`);
      assert.equal(V.tryAgent.status, TRUE[l].status, `${l}: the status line says what happens`);
      const voiceWay = { signupHref: signUpPath("vox", l), micLabel };
      const states: TesterState[] = [
        null,
        "empty",
        "running",
        { kind: "ok", ms: 840, fitsVoice: true },
        { kind: "ok", ms: 3100, fitsVoice: false },
        { kind: "ok", ms: null, fitsVoice: false },
        ...PUBLIC_TEST_REFUSALS.map((refused) => ({ kind: "refused" as const, refused })),
        ...PUBLIC_TEST_REASONS.map((reason) => ({ kind: "failed" as const, reason })),
        { kind: "failed", reason: "generic" },
        // task F: the sample's own 429, and the sample answered (each chip, the scripted answer) as bubbles
        { kind: "refused", refused: "sample_rate_limited", retryAfterS: 60 },
        ...(["budget", "milk", "espresso"] as const).map((q) => ({ kind: "ok" as const, ms: 0, fitsVoice: true, sample: { question: SAMPLE_QUESTIONS[l][q], answer: sampleAnswer(SAMPLE_QUESTIONS[l][q], l) } })),
      ];
      for (const sampleAgent of [true, false]) {
        for (const choice of ["sample", "own"] as const) {
          for (const state of states) {
            const html = renderPublic(l, h(AgentTesterView, { locale: l, url: "https://agent.example.test/v", state, onUrl() {}, onSubmit() {}, sampleAgent, choice, onChoice() {}, voiceWay }));
            const what = `${l} ${sampleAgent ? "flag" : "no flag"} ${choice} ${JSON.stringify(state)}`;
            assert.doesNotMatch(textOf(html), CALL_WORD, `${what}: no « appel » / "call" on the card`);
            assert.ok(!barsWrong(html, state), `${what}: bars only in flight`);
            // the line to the real voice: under the answer; the sign-up page; the REAL mic label. VP 14/12: hidden
            // in the sample's own limit (its sentence already links the sign-up page: the same invitation twice)
            const sampleCard = sampleAgent && choice === "sample";
            const sampleLimit = sampleCard && state !== null && typeof state === "object" && state.kind === "refused" && state.refused === "sample_rate_limited";
            const hear = html.match(/<p class="vx-try__hear" data-vx-try-hear="">([\s\S]*?)<\/p>/);
            if (sampleLimit) {
              assert.equal(hear, null, `${what}: no « hear » line in the sample's limit`);
              assert.doesNotMatch(html, /data-vx-try-hear/, `${what}: … not rendered at all`);
              continue;
            }
            assert.ok(hear, `${what}: the line to the real voice`);
            assert.ok(html.indexOf('role="status"') < html.indexOf("data-vx-try-hear"), `${what}: under the answer`);
            assert.match(hear![1], new RegExp(`<a href="${voiceWay.signupHref}">`), `${what}: the link = the sign-up page`);
            assert.ok(dec(hear![1]).includes(micLabel), `${what}: the mic button's real label`);
            // the status line: what happens, while nothing has run yet (own URL); the sample's line is the chips' instruction, in EVERY state
            assert.equal(textOf(html).includes(TRUE[l].status), state === null && !sampleCard, `${what}: her status line at rest, own URL only`);
            assert.equal(textOf(html).includes(V.tryAgent.sampleStatus), sampleCard, `${what}: the sample's instruction in every sample state, sample only`);
          }
        }
      }
      // #669: the voice row, in EVERY face (the seven states, the three capped faces, the two errors, the
      // last seconds, « il vous reste un essai »): no « appel » / "call", no supplier anywhere on the card.
      const { VOICE_TRY_FACES } = await import("./fixtures/voice-try-faces");
      for (const [name, f] of Object.entries(VOICE_TRY_FACES)) {
        const html = renderPublic(l, h(AgentTesterView, { locale: l, url: "", state: null, onUrl() {}, onSubmit() {}, sampleAgent: true, choice: "sample", onChoice() {}, voiceWay, voiceTry: { signupHref: voiceWay.signupHref }, voiceFace: f }), { voiceTry: true });
        assert.match(html, new RegExp(`data-vx-try-voice="${f.face.face}"`), `${l} voice ${name}: the row is drawn`);
        assert.doesNotMatch(html, /Vox\.tryAgent\.voice\./, `${l} voice ${name}: every voice string resolved (no raw key)`);
        assert.doesNotMatch(textOf(html), CALL_WORD, `${l} voice ${name}: no « appel » / "call" on the card`);
        assert.doesNotMatch(textOf(html), SUPPLIERS, `${l} voice ${name}: no supplier on the card`);
      }
      // the landing: VOICE_TRY on → the row (idle); unset → none (the card as before)
      {
        const saved = process.env.VOICE_TRY;
        try {
          process.env.VOICE_TRY = "on";
          const on = (await landing(l, true)).split("<main")[1];
          assert.match(on, /data-vx-try-voice="idle"/, `${l}: VOICE_TRY on → the voice row`);
          // #692: the copy arrives through the page's nested gate-on provider: every voice string resolved.
          assert.doesNotMatch(on, /Vox\.tryAgent\.voice\./, `${l}: VOICE_TRY on → the row's strings resolved (no raw key)`);
          assert.ok(textOf(on).includes(VOX_MESSAGES[l].Vox.tryAgent.voice.start), `${l}: VOICE_TRY on → the row's start label`);
          assert.doesNotMatch(textOf(on.slice(on.indexOf("data-vx-try"), on.indexOf('id="inclus"'))), CALL_WORD, `${l}: the landing's card with the voice row says no « appel » / "call"`);
          delete process.env.VOICE_TRY;
          assert.doesNotMatch(await landing(l, true), /data-vx-try-voice/, `${l}: VOICE_TRY unset → no voice row`);
        } finally {
          if (saved === undefined) delete process.env.VOICE_TRY;
          else process.env.VOICE_TRY = saved;
        }
      }
      // VP 14/12: the sample tested → « L'agent de démo a répondu… »; the visitor's own address keeps « Votre agent »
      const SAYS = { fr: { sample: "L'agent de démo a répondu", own: "Votre agent a répondu" }, en: { sample: "The demo agent answered", own: "Your agent answered" } } as const;
      for (const state of [{ kind: "ok", ms: 840, fitsVoice: true }, { kind: "ok", ms: 3100, fitsVoice: false }, { kind: "ok", ms: null, fitsVoice: false }] as TesterState[]) {
        const res = (sampleAgent: boolean, choice: "sample" | "own") => {
          const html = renderPublic(l, h(AgentTesterView, { locale: l, url: "https://agent.example.test/v", state, onUrl() {}, onSubmit() {}, sampleAgent, choice, onChoice() {} }));
          return dec(html.match(/role="status">([^<]*)<\/p>/)![1]);
        };
        const what = `${l} ${JSON.stringify(state)}`;
        assert.ok(res(true, "sample").startsWith(SAYS[l].sample), `${what}: the sample → « ${SAYS[l].sample} » (got « ${res(true, "sample")} »)`);
        assert.ok(res(true, "own").startsWith(SAYS[l].own), `${what}: own agent → « ${SAYS[l].own} »`);
        assert.ok(res(false, "sample").startsWith(SAYS[l].own), `${what}: flag off → never the sample's words`);
        // the time and the modes are the same sentence, only the subject changes
        assert.equal(res(true, "sample").slice(SAYS[l].sample.length), res(true, "own").slice(SAYS[l].own.length), `${what}: same sentence after the subject`);
      }
      // a failure keeps its shared sentence
      const failed = { kind: "failed", reason: "timeout" } as TesterState;
      assert.ok(textOf(renderPublic(l, h(AgentTesterView, { locale: l, url: "", state: failed, onUrl() {}, onSubmit() {}, sampleAgent: true, choice: "sample", onChoice() {} }))).includes(VOX_MESSAGES[l].Vox.testResult.timeout), `${l}: a failure keeps the shared sentence`);
      assert.equal(signUpPath("vox", l), `/${l}/inscription`, `${l}: the sign-up page`);
      const hearText = dec((renderPublic(l, h(AgentTesterView, { locale: l, url: "", state: null, onUrl() {}, onSubmit() {}, voiceWay })).match(/data-vx-try-hear="">([\s\S]*?)<\/p>/)![1]).replace(/<[^>]+>/g, ""));
      assert.equal(hearText.trim(), l === "fr" ? "Pour l'entendre : créez un compte, puis «\u00a0Tester en direct\u00a0»." : 'To hear it: create an account, then "Test it live".', `${l}: the mic line`);
      // the landing: the page passes the way (the sign-up page + the label)
      const main = (await landing(l, true)).split("<main")[1];
      assert.match(main, new RegExp(`data-vx-try-hear=""[^>]*>[^<]*<a href="/${l}/inscription">`), `${l}: the landing's mic line links the sign-up page`);
      assert.doesNotMatch(textOf(main.slice(main.indexOf("data-vx-try"), main.indexOf('id="inclus"'))), CALL_WORD, `${l}: the landing's card says no « appel » / "call"`);
    }
    // presence: the sensors see what they guard
    assert.match("Démarrer l'appel", CALL_WORD, "mutant caught: the old « Démarrer l'appel »");
    assert.match("Start the call", CALL_WORD, "mutant caught: the old « Start the call »");
    assert.doesNotMatch("Tester l'agent · rappel", CALL_WORD, "« rappel » is not « appel » (word start)");
    const idlePlanted = '<div class="vx-try__status" data-vx-state="idle"><span class="vx-bars vx-try__bars" data-vx-bars="driven" aria-hidden="true"><i></i></span></div>';
    assert.ok(barsWrong(idlePlanted, null), "mutant caught: bars at rest (as if audio played)");
    assert.ok(barsWrong('<div class="vx-try__status" data-vx-state="live"></div>', "running"), "mutant caught: no bars in flight");
    // the source: the bars are rendered under `running` only
    assert.match(strip(read("components/vox/AgentTester.tsx")), /\{running \? <VoiceBars ref=\{bars\} n=\{TRY_BARS\} className="vx-try__bars" driven \/> : null\}/, "the bars under `running`");
    console.log("  ✓ 6. try card, honest: « Tester l'agent », the status line at rest, no « appel » / \"call\" in any state (idle, in flight, answered, every refusal / failure), bars only in flight, the mic line (sign-up page + the real « Tester au micro » / \"Test with your microphone\"); planted words / bars RED");
  }

  // ── 7. The order of the home, the three steps, the header nav ──────────────
  {
    const { HOME_SECTION_ORDER, isVoxHomePath, voxNavHowHref } = await import("../../components/vox/home-nav");
    const { VOX_ANCHORS } = await import("../../components/vox/anchors");
    const { VOX_PATHS } = await import("../../components/vox/routes");
    const { HowStepsSection, HOME_STEPS } = await import("../../components/vox/sections");
    const { PathnameContext } = await import("next/dist/shared/lib/hooks-client-context.shared-runtime");
    assert.deepEqual([...HOME_SECTION_ORDER], ["inclus", "fonctionnement", "technologie", "contrat", "tarifs"], "VP's order: grid → three steps → signal path → contract → pricing");
    assert.equal(VOX_ANCHORS.how, "fonctionnement");
    const at = async (l: VoxLocale, pathname: string) => {
      const saved = process.env.PUBLIC_AGENT_TEST;
      process.env.PUBLIC_AGENT_TEST = "on";
      try {
        const tree = (await VoxRootLayout({ children: (await HomePage({ params: params(l) })) as ReactElement, params: params(l) })) as ReactElement;
        return renderToStaticMarkup(h(PathnameContext.Provider, { value: pathname }, tree));
      } finally {
        if (saved === undefined) delete process.env.PUBLIC_AGENT_TEST;
        else process.env.PUBLIC_AGENT_TEST = saved;
      }
    };
    const routes = (l: VoxLocale) => new Set(Object.values(VOX_PATHS).map((p) => `/${l}${p}`));
    /** Header nav links that land nowhere: a hash must be a section id on THIS page, a path a real route. */
    const deadNavLinks = (html: string, l: VoxLocale): string[] => {
      const nav = html.match(/<nav class="vx-nav"[^>]*>([\s\S]*?)<\/nav>/)?.[1] ?? "";
      const hrefs = [...nav.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => dec(m[1]));
      const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
      return hrefs.filter((href) => {
        const [p, hash] = href.split("#");
        if (hash !== undefined) return !((p === "" || p === `/${l}`) && ids.has(hash));
        return !routes(l).has(p);
      });
    };
    for (const l of VOX_LOCALES) {
      const html = await at(l, `/${l}`);
      const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
      // the order: the hero first, then the anchored sections in VP's order
      const ids = [...main.matchAll(/<section[^>]*\bid="([a-z]+)"/g)].map((m) => m[1]);
      assert.deepEqual(ids, [...HOME_SECTION_ORDER], `${l}: the sections in order`);
      assert.ok(main.indexOf("vx-hero") >= 0 && main.indexOf("vx-hero") < main.indexOf(`id="${HOME_SECTION_ORDER[0]}"`), `${l}: the hero first`);
      // the three steps: kit cards, round markers 1-2-3, the how.* words, the link to the full page
      const steps = main.slice(main.indexOf(`id="${VOX_ANCHORS.how}"`), main.indexOf(`id="${VOX_ANCHORS.tech}"`));
      const cards = [...steps.matchAll(/<li class="vx-hsteps__card" data-vx-card="" data-vx-step="([a-z]+)"><span class="vx-hsteps__k" aria-hidden="true">(\d)<\/span><h3 class="vx-hsteps__t">([^<]+)<\/h3>/g)];
      assert.deepEqual(cards.map((m) => [m[1], m[2], dec(m[3])]), HOME_STEPS.map((k, i) => [k, String(i + 1), VOX_MESSAGES[l].Vox.how[k].title]), `${l}: three step cards with their round markers`);
      assert.match(steps, new RegExp(`<a [^>]*href="/${l}/fonctionnement"`), `${l}: the three steps link the full page`);
      // the nav: every link lands; « Fonctionnement » on the three steps
      assert.deepEqual(deadNavLinks(html, l), [], `${l}: every header nav link on the home lands`);
      assert.match(html, new RegExp(`<nav class="vx-nav"[^>]*>[\\s\\S]*?<a href="/${l}#${VOX_ANCHORS.how}">${VOX_MESSAGES[l].Vox.shell.nav.how}</a>`), `${l}: « ${VOX_MESSAGES[l].Vox.shell.nav.how} » → the three steps`);
      // elsewhere: the full page
      const other = await at(l, `/${l}/tarifs`);
      assert.match(other, new RegExp(`<a href="/${l}/fonctionnement">${VOX_MESSAGES[l].Vox.shell.nav.how}</a>`), `${l}: off the home → /fonctionnement`);
      // presence: a planted dead anchor and a planted dead route are RED on the same sensor
      const plant = (href: string) => html.replace(/(<nav class="vx-nav"[^>]*>)/, `$1<a href="${href}">x</a>`);
      assert.deepEqual(deadNavLinks(plant(`/${l}#${VOX_ANCHORS.meeting}`), l), [`/${l}#${VOX_ANCHORS.meeting}`], `${l}: mutant caught: a dead anchor (« La réunion » left the home)`);
      assert.deepEqual(deadNavLinks(plant(`/${l}/nulle-part`), l), [`/${l}/nulle-part`], `${l}: mutant caught: a dead route`);
      assert.deepEqual(deadNavLinks(html.replace(`id="${VOX_ANCHORS.how}"`, 'id="x-gone"'), l), [`/${l}#${VOX_ANCHORS.how}`], `${l}: mutant caught: the three steps removed → « Fonctionnement » dead`);
    }
    // the pure decision: the home (browser /fr or the rewrite's /vox-site/fr) → the anchor
    for (const p of ["/fr", "/fr/", "/vox-site/fr", "/en"]) assert.ok(isVoxHomePath(p), `${p}: the home`);
    for (const p of ["/fr/tarifs", "/fr/fonctionnement", "/", null, "/frx"]) assert.ok(!isVoxHomePath(p), `${String(p)}: not the home`);
    assert.equal(voxNavHowHref("fr", "/fr"), "/fr#fonctionnement");
    assert.equal(voxNavHowHref("en", "/en/aide"), "/en/fonctionnement");
    assert.match(strip(read("components/vox/Shell.tsx")), /<NavHowLink locale=\{locale\} label=\{t\("shell\.nav\.how"\)\} \/>/, "the header's « Fonctionnement » is NavHowLink");
    // the step cards: the kit card, no border, the wizard's round marker
    const card = ruleOf(rules, ".vx-hsteps__card");
    assert.match(card, /border-radius: var\(--vx-radius-card\);/);
    assert.match(card, /box-shadow: var\(--vx-shadow-card\);/);
    assert.doesNotMatch(card, /border(?!-radius)/, "no border");
    // the step 1 address specimen: a rounded field inside the rounded card (VP 14/12), never a square box
    assert.match(ruleOf(rules, ".vx-hsteps__in .vx-specimen-field"), /border-radius: var\(--vx-radius-field\);/, "the address specimen takes the field radius");
    assert.equal(TOKENS["--vx-radius-field"], "14px");
    const k = ruleOf(rules, ".vx-hsteps__k");
    assert.match(k, /border-radius: var\(--vx-radius-dot\);/, "round");
    assert.match(k, /background: var\(--vx-accent\);/);
    assert.match(k, /box-shadow: var\(--vx-halo-step\) var\(--vx-signal\);/, "the yellow ring");
    assert.match(ruleOf(rules, ".vx-hsteps", "@media (min-width: 56.25rem)"), /grid-template-columns: repeat\(3, minmax\(0, 1fr\)\);/, "three across from 900 px");
    assert.ok(renderToStaticMarkup(h(HowStepsSection, { locale: "fr", n: 2 })).includes('data-vx-cards=""'), "the step cards rise as one group (the engine)");
    console.log("  ✓ 7. order: hero → grid → three steps → signal path → contract → pricing; three kit step cards with round markers; every header nav link lands (« Fonctionnement » → #fonctionnement on the home, /fonctionnement elsewhere); planted dead anchor / route RED");
  }

  // ── 7b. The simplified hero (Jonathan 22/12, VP's 8 points) ────────────────
  {
    const { voiceTryEnabled } = await import("../../lib/voice-try/handler");
    const { Hero, HERO_POINTS } = await import("../../components/vox/HomeHero");
    const { VOX_ANCHORS } = await import("../../components/vox/anchors");
    const WORDS = {
      fr: { h1: "Un numéro et une voix humaine pour vos agents IA.", lede: "Appelez-les comme des collègues. Et bientôt, réunissez-les dans un même appel.", points: ["Un numéro par agent", "Une voix naturelle", "La conférence avec vos agents"], soon: "Bientôt", cta: "Créer un compte", voice: "Parler à l'agent de démo", written: "Essayer l'agent de démo", agents: ["Support", "Facturation"], bar: ["Conférence avec vos agents", "mains libres"], dev: "Pour les développeurs" },
      en: { h1: "A phone number and a human voice for your AI agents.", lede: "Call them like colleagues. And soon, bring them together on one call.", points: ["One number per agent", "A natural voice", "Conference calls with your agents"], soon: "Coming soon", cta: "Create an account", voice: "Talk to the demo agent", written: "Try the demo agent", agents: ["Support", "Billing"], bar: ["Conference with your agents", "hands-free"], dev: "For developers" },
    } as const;
    /** The conference points and calls shown WITHOUT the « Bientôt » tag (it is not built yet). */
    const untagged = (hero: string, soon: string): string[] => {
      const point = hero.match(/<li data-vx-point="conference">([\s\S]*?)<\/li>/)?.[1] ?? "";
      const media = hero.match(/<figure class="vx-media"[\s\S]*?<\/figure>/)?.[0] ?? "";
      const tag = new RegExp(`<span class="vx-feat__badge[^"]*"[^>]*>${soon}</span>`);
      return [...(tag.test(point) ? [] : ["point"]), ...(tag.test(media) ? [] : ["call"])];
    };
    const saved = process.env.VOICE_TRY;
    try {
      for (const l of VOX_LOCALES) {
        const W = WORDS[l];
        for (const voice of [true, false]) {
          if (voice) process.env.VOICE_TRY = "on";
          else delete process.env.VOICE_TRY;
          assert.equal(voiceTryEnabled(), voice);
          const html = await landing(l, true);
          const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
          const hero = main.slice(0, main.indexOf('id="essai"'));
          const what = `${l} VOICE_TRY ${voice ? "on" : "unset"}`;
          assert.equal(textOf(hero.match(/<h1[\s\S]*?<\/h1>/)![0]).trim(), W.h1, `${what}: the h1`);
          assert.equal(textOf(hero.match(/<p class="vx-hero__lede">[\s\S]*?<\/p>/)![0]).trim(), W.lede, `${what}: the lede`);
          const points = [...hero.matchAll(/<li data-vx-point="([a-z]+)">([\s\S]*?)<\/li>/g)];
          assert.deepEqual(points.map((m) => m[1]), HERO_POINTS.map((x) => x.key));
          assert.deepEqual(points.map((m) => textOf(m[2]).trim()), [W.points[0], W.points[1], `${W.points[2]} ${W.soon}`], `${what}: three points, the tag on the third only`);
          for (const m of points) assert.match(m[2], /<svg [^>]*aria-hidden="true"/, `${what}: ${m[1]} has a decorative icon`);
          const acts = hero.slice(hero.indexOf('class="vx-acts"'), hero.indexOf('class="vx-media"'));
          assert.deepEqual([...acts.matchAll(/<a class="[^"]*vx-btn--(\w+)[^"]*" href="([^"]+)">([^<]+)<\/a>/g)].map((m) => [m[1], m[2], dec(m[3])]), [["primary", `/${l}/inscription`, W.cta], ["secondary", `#${VOX_ANCHORS.try}`, voice ? W.voice : W.written]], `${what}: the two actions`);
          assert.equal(main.split(`id="${VOX_ANCHORS.try}"`).length, 2, `${what}: the second action lands (one #${VOX_ANCHORS.try})`);
          // the band: voice first when it is on; the written questions either way
          const band = main.slice(main.indexOf(`id="${VOX_ANCHORS.try}"`), main.indexOf('id="inclus"'));
          assert.equal(band.includes('data-vx-try-voice="idle"'), voice, `${what}: the voice row`);
          assert.ok(band.includes("data-vx-try-ask"), `${what}: the written questions`);
          if (voice) assert.ok(band.indexOf("data-vx-try-voice=") < band.indexOf("data-vx-try-ask"), `${what}: voice first`);
          // the call: the caller, then TWO different agents; the conference never shown as live
          const convo = hero.match(/<ol class="vx-media__convo"[\s\S]*?<\/ol>/)![0];
          assert.deepEqual([...convo.matchAll(/data-vx-speaker="([a-z]+)"/g)].map((m) => m[1]), ["you", "support", "billing"], `${what}: two agents answer`);
          assert.deepEqual([...convo.matchAll(/<strong class="vx-bubble__who">([^<]+)</g)].map((m) => m[1]), [...W.agents], `${what}: each agent named`);
          // the bar IS the conference: title + tag, then who is in it; no lone tag on the photo, no number
          const bar = hero.match(/<figcaption class="vx-media__bar">[\s\S]*?<\/figcaption>/)![0];
          assert.equal(textOf(bar).replace(/\s+/g, " ").trim(), `${W.bar[0]} ${W.soon} ${W.agents.join(", ")} · ${W.bar[1]}`, `${what}: the conference's bar`);
          assert.ok(bar.includes(`<span class="vx-nowrap">${W.bar[1]}</span>`), `${what}: « ${W.bar[1]} » never breaks`);
          const photo = hero.match(/<figure class="vx-media"[\s\S]*?<\/figure>/)![0];
          assert.equal(photo.split("vx-feat__badge").length - 1, 1, `${what}: one tag on the photo, the bar's`);
          assert.doesNotMatch(textOf(photo), /\+33/, `${what}: no number on the photo`);
          assert.deepEqual(untagged(hero, W.soon), [], `${what}: every conference mention is tagged`);
          assert.deepEqual(untagged(hero.replace(/<span class="vx-feat__badge[^"]*"[^>]*>[^<]*<\/span>/g, ""), W.soon), ["point", "call"], `${what}: mutant caught: the tags removed`);
          // « Pour les développeurs »: out of the hero; its section and the footer's link stay
          assert.ok(!textOf(hero).includes(W.dev), `${what}: not in the hero`);
          assert.ok(main.includes(`id="${VOX_ANCHORS.tech}"`), `${what}: its section`);
          assert.match(html.slice(html.indexOf("<footer")), new RegExp(`<a class="vx-foot__dev" href="/${l}#${VOX_ANCHORS.tech}">${W.dev}</a>`), `${what}: the footer's link`);
        }
        // no try card → no second action (never a dead link), no band
        const bare = renderToStaticMarkup(h(Hero, { locale: l, pricing: null }));
        assert.ok(!bare.includes(`#${VOX_ANCHORS.try}`) && !bare.includes("vx-tryband") && bare.includes(W.cta), `${l}: no try card → the sign-up alone`);
      }
    } finally {
      if (saved === undefined) delete process.env.VOICE_TRY;
      else process.env.VOICE_TRY = saved;
    }
    // the lede: 18 px at least
    assert.match(ruleOf(rules, ".vx-hero__lede"), /font-size: var\(--vx-text-lede\);/);
    assert.ok(parseFloat(TOKENS["--vx-text-lede"]) * 16 >= 18, "the lede ≥ 18 px");
    console.log("  ✓ 7b. simplified hero: the h1 / lede / three points, both VOICE_TRY states (Parler / Essayer → #essai), two agents in the call, « Bientôt » on every conference mention, no dead link without the card, developers in the footer");
  }

  // ── 8. True words: the mic and languages cards, the call languages ─────────
  {
    const { CALL_START_LANGUAGES } = await import("tamara-voice/catalogue");
    const { FEATURE_LANGUAGES } = await import("../../components/vox/FeatureGrid");
    const NAMES = { fr: { fr: "français", en: "anglais", he: "hébreu" }, en: { fr: "French", en: "English", he: "Hebrew" } } as const;
    const COUNT = { fr: ["", "Une", "Deux", "Trois", "Quatre", "Cinq"], en: ["", "One", "Two", "Three", "Four", "Five"] } as const;
    /** What the languages card says against a language list: the count word first, exactly those names. */
    const languagesCardOffenders = (text: string, l: VoxLocale, list: readonly string[]): string[] => {
      const out: string[] = [];
      if (!text.startsWith(`${COUNT[l][list.length]} `)) out.push(`count word ≠ ${list.length}`);
      for (const [code, name] of Object.entries(NAMES[l])) {
        const named = new RegExp(`\\b${name}\\b`, "i").test(text);
        if (list.includes(code) && !named) out.push(`missing ${code}`);
        if (!list.includes(code) && named) out.push(`extra ${code}`);
      }
      for (const code of list) if (!(code in NAMES[l])) out.push(`unnamed ${code}`);
      return out;
    };
    const TRUE = {
      fr: {
        mic: "Testez au micro depuis votre compte : la voix de votre agent, avant de prendre un numéro.",
        // VP 14/12 (C1): Hebrew service is the LEAD role's; in "voice" the agent picks its answers' language.
        languages: "Trois langues d'appel : français, anglais, hébreu. Quand Tamara mène, un appelant qui parle hébreu est servi en hébreu ; quand elle prête sa voix, votre agent choisit la langue de ses réponses.",
      },
      en: {
        mic: "Test at the mic from your account: your agent's voice, before you take a number.",
        languages: "Three call languages: French, English, Hebrew. When Tamara leads, a caller who speaks Hebrew is answered in Hebrew; when she lends her voice, your agent picks the language of its answers.",
      },
    } as const;
    assert.deepEqual([...FEATURE_LANGUAGES].sort(), [...CALL_START_LANGUAGES].sort(), "the card's chips = the call-start languages");
    for (const l of VOX_LOCALES) {
      const F = VOX_MESSAGES[l].Vox.home.features;
      assert.equal(F.mic.text, TRUE[l].mic, `${l}: the mic card's true words`);
      assert.equal(F.languages.text, TRUE[l].languages, `${l}: the languages card's true words`);
      assert.deepEqual(languagesCardOffenders(F.languages.text, l, CALL_START_LANGUAGES), [], `${l}: the card names exactly CALL_START_LANGUAGES`);
      // mutants: a list that loses or gains a language without the card following → RED
      assert.ok(languagesCardOffenders(F.languages.text, l, ["fr", "en"]).length > 0, `${l}: mutant caught: ["fr","en"]`);
      assert.ok(languagesCardOffenders(F.languages.text, l, [...CALL_START_LANGUAGES, "es"]).length > 0, `${l}: mutant caught: a fourth language`);
      assert.ok(languagesCardOffenders(F.languages.text.replace(COUNT[l][3], COUNT[l][2]), l, CALL_START_LANGUAGES).length > 0, `${l}: mutant caught: the wrong count word`);
      // the rendered chips carry the same languages
      const grid = renderToStaticMarkup(h(FeatureGrid, { locale: l, n: 1 }));
      const chips = [...grid.matchAll(/<li lang="([a-z]+)" dir="(?:ltr|rtl)" class="vx-feat__lang[^"]*">/g)].map((m) => m[1]);
      assert.deepEqual(chips.sort(), [...CALL_START_LANGUAGES].sort(), `${l}: the chips = the call-start languages`);
    }
    // nothing on the home says the SITE is in Hebrew (the site speaks French and English)
    const SITE_HEBREW = /\b(?:site|page|version|interface)s?\b[^.;:]{0,30}(?:h[ée]breu|h[ée]bra[iï]que|hebrew)|(?:h[ée]breu|hebrew)\b[^.;:]{0,20}\b(?:site|version|interface)\b/i;
    const siteHebrewOffenders = (html: string): string[] => {
      const out: string[] = [];
      if (SITE_HEBREW.test(textOf(html))) out.push("a site-language claim");
      if (/<a [^>]*(?:hreflang="he"|lang="he"|href="\/he(?:[/"#?]))/i.test(html)) out.push("a Hebrew language-switch link");
      return out;
    };
    for (const l of VOX_LOCALES) {
      const html = await landing(l, true);
      const body = html.slice(html.indexOf("<body"));
      assert.deepEqual(siteHebrewOffenders(body), [], `${l}: the home claims no Hebrew site`);
      assert.deepEqual(siteHebrewOffenders(body.replace("</footer>", '<a href="/he" hrefLang="he" lang="he">עברית</a></footer>')), ["a Hebrew language-switch link"], `${l}: mutant caught: a Hebrew switch link`);
      const claim = l === "fr" ? "<p>Ce site existe aussi en hébreu.</p>" : "<p>This site is also in Hebrew.</p>";
      assert.deepEqual(siteHebrewOffenders(body.replace("</main>", `${claim}</main>`)), ["a site-language claim"], `${l}: mutant caught: a site-in-Hebrew sentence`);
    }
    // VP 14/12 (B): « Tamara suit la langue de l'appelant » was FALSE (the agent picks its own language;
    // a caller who speaks Hebrew is answered in Hebrew). No vox copy may say it again, anywhere:
    // the home, the help pages, the contract page, the calls messages.
    const FOLLOWS_CALLER = /\bsui(?:t|vra|vre|vent)\s+(?:la\s+langue|celle\s+de\s+l['’]appelant)|\bfollow(?:s|ing)?\s+the\s+(?:caller['’]s|language\b)/i;
    const followsOffenders = (file: string, m: unknown, at = ""): string[] =>
      typeof m === "string"
        ? FOLLOWS_CALLER.test(m) ? [`${file}: ${at} = ${m}`] : []
        : m && typeof m === "object"
          ? Object.entries(m).flatMap(([k, v]) => followsOffenders(file, v, at ? `${at}.${k}` : k))
          : [];
    const voxCopy = ["messages/vox/fr.json", "messages/vox/en.json", ...readdirSync(path.join(ROOT, "messages/vox/calls")).map((f) => `messages/vox/calls/${f}`)];
    assert.ok(voxCopy.length >= 4, "the scan reads fr + en and the calls messages");
    assert.deepEqual(voxCopy.flatMap((f) => followsOffenders(f, JSON.parse(read(f)))), [], "no vox copy says Tamara follows the caller's language");
    for (const l of VOX_LOCALES) {
      const V = VOX_MESSAGES[l].Vox;
      const TRUTH = {
        // VP 14/12 (C1): the same sentence as the home's languages card.
        fr: ["Trois langues d'appel : français, anglais, hébreu. Quand Tamara mène, un appelant qui parle hébreu est servi en hébreu ; quand elle prête sa voix, votre agent choisit la langue de ses réponses.", "Trois langues d'appel : français, anglais, hébreu. Quand Tamara mène, un appelant qui parle hébreu est servi en hébreu ; quand elle prête sa voix, votre agent choisit la langue de ses réponses."],
        en: ["Three call languages: French, English, Hebrew. When Tamara leads, a caller who speaks Hebrew is answered in Hebrew; when she lends her voice, your agent picks the language of its answers.", "Three call languages: French, English, Hebrew. When Tamara leads, a caller who speaks Hebrew is answered in Hebrew; when she lends her voice, your agent picks the language of its answers."],
      }[l];
      assert.deepEqual([V.tech.stages.voice.text, V.settings.languageNote], TRUTH, `${l}: the signal path's « Voix » step and the settings' language note say the truth`);
    }
    // presence: the old sentences and close variants are RED; the true ones and "follows the account's engine" are not
    for (const bad of [
      "Français, hébreu ou anglais. Tamara suit la langue de l'appelant.",
      "puis Tamara suit celle de l'appelant",
      "Tamara suivra la langue de votre client.",
      "French, Hebrew or English. Tamara follows the caller's language.",
      "then Tamara follows the caller's",
      "Tamara follows the language of the call.",
    ])
      assert.equal(followsOffenders("planted", { k: bad }).length, 1, `mutant caught: « ${bad} »`);
    for (const good of ["Par défaut, un agent suit le moteur du compte.", "By default, an agent follows the account's engine.", ...Object.values(VOX_MESSAGES).map((m) => m.Vox.tech.stages.voice.text)])
      assert.deepEqual(followsOffenders("true", { k: good }), [], `not a false claim: « ${good} »`);
    console.log("  ✓ 8. true words: mic + languages cards pinned; the languages card = CALL_START_LANGUAGES (count word + names; [\"fr\",\"en\"], a fourth language, a wrong count RED); no site-in-Hebrew claim or Hebrew switch link on the home (planted RED)");
  }

  console.log("vox-home-c: all assertions passed");
}


// VP 14/12: the language chips are NEUTRAL TAGS (not a site-language switch): none filled, not buttons,
// not focusable, no pointer, not a lift target. And the closing photo's frame: radius media, no border.
{
  const grid = read("components/vox/FeatureGrid.tsx");
  const css = read("app/vox-site/vox.css");
  assert.ok(!/vx-feat__lang--on/.test(grid + css), "no « on » (filled) language chip, in the markup or the CSS");
  const langs = /<ul className="vx-feat__ill vx-feat__langs"[\s\S]*?<\/ul>/.exec(grid)?.[0] ?? "";
  assert.ok(langs.includes('className="vx-feat__lang"') && !/<button|tabIndex|href=/.test(langs), "the chips are plain list items: no button, no tabIndex, no link");
  const rule = /\.vx-feat__lang \{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.match(rule, /cursor: default;/, "no pointer cursor on a chip");
  assert.doesNotMatch(rule, /var\(--vx-accent\)/, "no chip filled with the accent");
  const frame = /\.vx-end__ph \.vx-shot__f \{[^}]*\}/.exec(css)?.[0] ?? "";
  assert.match(frame, /border-radius: var\(--vx-radius-media\);/, "the closing photo: radius media");
  assert.doesNotMatch(frame, /border:/, "the closing photo: no hairline border");
  // Mutants: a filled chip / a bordered frame are caught.
  assert.ok(/vx-feat__lang--on/.test('<li className="vx-feat__lang vx-feat__lang--on">'), "mutant: a filled chip is seen");
  assert.ok(/border:/.test(".vx-end__ph .vx-shot__f { border: 1px solid #fff; }"), "mutant: a bordered frame is seen");
  console.log("  ✓ the language chips are neutral tags (none filled, not buttons, no pointer); the closing photo: radius media, no border");
}

// A French quote mark never stands alone at a line's end or start (seen on the home at 320 and 390 px, before
// « Tester au micro »): its inner space does not break, in every vox text.
{
  const loose = (t: string) => t.match(/« | »/g)?.length ?? 0;
  assert.equal(loose(read("messages/vox/fr.json")), 0, "messages/vox/fr.json: a no-break space (U+00A0) inside « »");
  assert.equal(loose("puis « Tester au micro »."), 2, "mutant: ordinary spaces are seen");
  console.log("  ✓ French quote marks keep to their words (no-break spaces)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
