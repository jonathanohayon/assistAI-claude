// The sample address offered under an EMPTY address field (VP 15/12, Jonathan
// 13/12 + 15/12: « l'adresse de l'agent ne propose pas une adresse par
// défaut »), in the vox wizard AND the agent editor, driven as a behaviour:
// AgentWizard / AgentEditor and their store bindings run on the hook driver
// (scripts/tests/lib/react-hook-driver.ts: useState slots survive between
// renders, so the REAL store a click changes is the one the next render draws).
//   1. empty field → the row « Adresse d'exemple : <SAMPLE_AGENT_URL> » +
//      « Utiliser » right under the input, and the input's placeholder names it;
//   2. a typed address → no row (the old placeholder); emptied again → the row is back;
//   3. « Utiliser » (the row's real onClick) → the field = SAMPLE_AGENT_URL, the
//      row gone, « Agent d'exemple … » named, and NOTHING sent (no request, the
//      wizard still on step 1, the editor's save not run);
//   4. the flag off → no row, the old placeholder;
//   5. never prefilled: the mounted field is empty (mutant: a prefilled field → RED);
//   6. the copy: fr + en words, the URL never typed in it (mutant: a planted URL → RED);
//   7. the wiring: both rows fill through the store's own setter; the editor page reads the flag.
// Mock data only (agent.example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-sample-address.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// "react" as the driven files see it (their useState slots persist in driver.store).
const DRIVER = join(__dirname, "lib", "react-hook-driver.ts");
const DRIVEN = [
  join("components", "vox", "AgentWizard.tsx"),
  join("components", "vox", "AgentEditor.tsx"),
  join("lib", "connectors", "client", "use-wizard.ts"),
  join("lib", "connectors", "client", "use-connector-editor.ts"),
];
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const parent = rest[0] as { filename?: string } | undefined;
  if (req === "react" && DRIVEN.some((f) => parent?.filename?.endsWith(f))) return DRIVER;
  return resolveNext.call(this, req, ...rest);
};

const ROOT = join(__dirname, "..", "..");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

type El = { type: unknown; props: Record<string, unknown> };
/** The first element of the tree that `pick` accepts (children walked depth-first). */
function find(node: unknown, pick: (e: El) => boolean): El | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const f = find(n, pick);
      if (f) return f;
    }
    return null;
  }
  if (!node || typeof node !== "object" || !("props" in node)) return null;
  const e = node as El;
  if (pick(e)) return e;
  return find(e.props.children, pick);
}

async function main() {
  const { driver } = await import("./lib/react-hook-driver-state");
  const { AgentWizard } = await import("../../components/vox/AgentWizard");
  const { AgentEditor } = await import("../../components/vox/AgentEditor");
  const { SampleAddressRow, sampleAddressOffered } = await import("../../components/vox/SampleAddressRow");
  const { voxAgentOf } = await import("../../components/vox/agents");
  const { VOX_MESSAGES, voxMessages } = await import("../../components/vox/i18n");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  const { SAMPLE_AGENT_URL, VOX_SAMPLE_AGENT_LIVE } = await import("../../components/vox/sample-agent");
  const { ToastProvider } = await import("../../components/vox/Toast");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { ALLOWED_PORTS } = await import("../../lib/net/safe-url");
  const { copyFigureOffenders } = await import("./lib/vox-source-rules");
  type VoxLocale = import("../../components/vox/locales").VoxLocale;

  // Every request a click could send is recorded here (the stores' default fetch is the global one).
  const sent: string[] = [];
  const g = globalThis as { fetch: typeof fetch; window?: unknown };
  const realFetch = g.fetch;
  g.fetch = (async (u: unknown) => {
    sent.push(String(u));
    return new Response("{}", { status: 500 });
  }) as typeof fetch;

  /** One mount: renders keep the driven slots (the store), until the next mount(). */
  let tree: unknown = null;
  const mount = () => {
    driver.store = [];
    driver.effects = null;
    sent.length = 0;
  };
  const draw = (l: VoxLocale, comp: (p: object) => unknown, props: object) => {
    driver.cursor = 0;
    const Probe = () => {
      tree = comp(props);
      return tree as ReactElement;
    };
    return renderToStaticMarkup(
      h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, h(ToastProvider, null, h(Probe)))),
    );
  };
  const urlInput = (html: string) => html.match(/<input[^>]*type="url"[^>]*>/)?.[0] ?? "";
  const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? null;
  const row = (html: string) => html.match(/<p class="vx-wizard__sample-agent" data-sample-agent-slot="true">([\s\S]*?)<\/p>/)?.[1] ?? null;
  /** Sensor: the field is empty on arrival (no value, or value=""). */
  const notPrefilled = (html: string) => (attr(urlInput(html), "value") ?? "") === "";
  /** The row's « Utiliser », clicked through its real onClick (the element the wizard / editor rendered). */
  const clickUse = () => {
    const r = find(tree, (e) => e.type === SampleAddressRow);
    assert.ok(r, "the row is in the rendered tree");
    (r!.props.onUse as () => void)();
  };
  /** Typing in the address field (its real onChange). */
  const type = (value: string) => {
    const input = find(tree, (e) => e.props.type === "url" && typeof e.props.onChange === "function");
    assert.ok(input, "the address input is in the rendered tree");
    (input!.props.onChange as (ev: unknown) => void)({ target: { value } });
  };

  g.window = { addEventListener() {}, removeEventListener() {} };
  try {
    for (const l of VOX_LOCALES) {
      const V = VOX_MESSAGES[l].Vox.account;
      const S = V.sampleAddress;
      const wizardProps = (sampleAgent: boolean) => ({ locale: l, numbersOpen: false, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, sampleAgent });
      const Wizard = AgentWizard as unknown as (p: object) => unknown;

      // ── 1 + 5. Empty on arrival: the row under the input, the placeholder names it ──
      mount();
      const empty = draw(l, Wizard, wizardProps(true));
      assert.ok(notPrefilled(empty), `${l} wizard: the field is empty on arrival`);
      const r = row(empty);
      assert.ok(r, `${l} wizard: the sample address row`);
      assert.ok(r!.includes(`<span class="vx-field__help">${esc(S.label)}</span>`), `${l}: « ${S.label} » as a hint`);
      assert.ok(r!.includes(`data-sample-address-url="true">${SAMPLE_AGENT_URL}</span>`), `${l}: the URL is SAMPLE_AGENT_URL`);
      assert.match(r!, new RegExp(`<button type="button" class="vx-btn vx-btn--secondary vx-btn--sm" data-sample-agent-use="true">${esc(S.use)}</button>`), `${l}: « ${S.use} » is a real secondary sm button`);
      assert.equal(attr(urlInput(empty), "placeholder"), esc(S.placeholder), `${l} wizard: the placeholder names the sample address`);
      const at = empty.indexOf("data-sample-agent-slot");
      assert.ok(empty.indexOf('type="url"') < at && at < empty.search(/<p class="vx-field__help" id="[^"]*-url-help"/), `${l} wizard: the row is attached right under the input (before its help line)`);
      // Mutant: a field prefilled on mount → RED.
      const prefilled = empty.replace(/(<input[^>]*type="url"[^>]*?)value=""/, `$1value="${SAMPLE_AGENT_URL}"`);
      assert.notEqual(prefilled, empty, "mutant baseline: the planted value lands in the field");
      assert.equal(notPrefilled(prefilled), false, `${l}: mutant (prefilled on mount) → RED`);

      // ── 2. Typed → no row (old placeholder); emptied → the row is back ──
      type("https://agent.example.test/v");
      const typed = draw(l, Wizard, wizardProps(true));
      assert.equal(attr(urlInput(typed), "value"), "https://agent.example.test/v", `${l}: the typed address is in the field`);
      assert.equal(row(typed), null, `${l} wizard: a typed address → no row`);
      assert.equal(attr(urlInput(typed), "placeholder"), esc(V.wizard.details.urlPlaceholder), `${l} wizard: no row → the old placeholder`);
      type("");
      assert.ok(row(draw(l, Wizard, wizardProps(true))), `${l} wizard: emptied again → the row is back`);

      // ── 3. « Utiliser » → the field = SAMPLE_AGENT_URL, nothing sent ──
      mount();
      draw(l, Wizard, wizardProps(true));
      clickUse();
      const used = draw(l, Wizard, wizardProps(true));
      assert.equal(attr(urlInput(used), "value"), SAMPLE_AGENT_URL, `${l} wizard: « ${S.use} » fills the field with SAMPLE_AGENT_URL`);
      assert.equal(row(used), null, `${l} wizard: the field has a value → the row hides`);
      assert.ok(used.includes(`<p class="vx-editor__sample" data-sample-agent-marker="true"><span>${esc(V.agent.sampleAgent)}</span></p>`), `${l} wizard: the confirmation names « ${V.agent.sampleAgent} »`);
      assert.deepEqual(sent, [], `${l} wizard: « ${S.use} » sends nothing`);
      assert.ok(used.includes('data-next="details"') && !used.includes("data-created"), `${l} wizard: still on step 1, no agent created`);
      // Control: a typed non-sample address never names the sample.
      type("https://agent.example.test/v");
      assert.ok(!draw(l, Wizard, wizardProps(true)).includes("data-sample-agent-marker"), `${l} wizard: another address → no « Agent d'exemple »`);

      // ── 4. The flag off → no row, the old placeholder ──
      mount();
      const off = draw(l, Wizard, wizardProps(false));
      assert.equal(row(off), null, `${l} wizard: flag off → no row`);
      assert.equal(attr(urlInput(off), "placeholder"), esc(V.wizard.details.urlPlaceholder), `${l} wizard: flag off → the old placeholder`);

      // ── The editor: the same row under its EMPTY editable field ──
      const Editor = AgentEditor as unknown as (p: object) => unknown;
      const agent = voxAgentOf({ id: "00000000-0000-4000-8000-0000000000c1", name: "agent-mock", numberE164: null, mode: "voice", enabled: true, derived: false, state: "online", lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true });
      const editorProps = (o: { savedUrl: string | null; sampleAgent?: boolean; write?: boolean }) => ({ locale: l, timeZone: "UTC", agent, write: o.write ?? true, lastCallText: null, lastTestText: null, savedUrl: o.savedUrl, voiceChoice: null, sampleAgent: o.sampleAgent ?? true });
      mount();
      const eEmpty = draw(l, Editor, editorProps({ savedUrl: null }));
      assert.ok(notPrefilled(eEmpty) && row(eEmpty), `${l} editor: empty field → the row`);
      assert.equal(attr(urlInput(eEmpty), "placeholder"), esc(S.placeholder), `${l} editor: the placeholder names the sample address`);
      clickUse();
      const eUsed = draw(l, Editor, editorProps({ savedUrl: null }));
      assert.equal(attr(urlInput(eUsed), "value"), SAMPLE_AGENT_URL, `${l} editor: « ${S.use} » fills the field`);
      assert.equal(row(eUsed), null, `${l} editor: the row hides`);
      assert.deepEqual(sent, [], `${l} editor: « ${S.use} » saves nothing`);
      type("");
      assert.ok(row(draw(l, Editor, editorProps({ savedUrl: null }))), `${l} editor: emptied again → the row is back`);
      mount();
      const eSaved = draw(l, Editor, editorProps({ savedUrl: "https://agent.example.test/v" }));
      assert.equal(row(eSaved), null, `${l} editor: a saved address in the field → no row`);
      assert.equal(attr(urlInput(eSaved), "placeholder"), esc(V.agent.urlPlaceholder), `${l} editor: no row → the old placeholder`);
      mount();
      const eOff = draw(l, Editor, editorProps({ savedUrl: null, sampleAgent: false }));
      assert.equal(row(eOff), null, `${l} editor: flag off → no row`);
      assert.equal(attr(urlInput(eOff), "placeholder"), esc(V.agent.urlPlaceholder), `${l} editor: flag off → the old placeholder`);
      mount();
      assert.equal(row(draw(l, Editor, editorProps({ savedUrl: null, write: false }))), null, `${l} editor: write off → no field, no row`);
      // The saved address IS the sample → the editor's marker names it (the summary of the saved address).
      mount();
      assert.ok(draw(l, Editor, editorProps({ savedUrl: SAMPLE_AGENT_URL })).includes(`<span>${esc(V.agent.sampleAgent)}</span>`), `${l} editor: the saved sample is named « ${V.agent.sampleAgent} »`);
    }
  } finally {
    driver.store = null;
    driver.effects = null;
    delete g.window;
    g.fetch = realFetch;
  }
  console.log("  ✓ wizard + editor: the row under the empty field, gone once typed / used, back when emptied; « Utiliser » fills, sends nothing; flag off → none");

  // The offer rule, as a function: the flag, an empty field, no address kept.
  assert.equal(sampleAddressOffered({ sampleAgent: true, value: "" }), true);
  assert.equal(sampleAddressOffered({ sampleAgent: true, value: " x" }), false);
  assert.equal(sampleAddressOffered({ sampleAgent: false, value: "" }), false);
  assert.equal(sampleAddressOffered({ sampleAgent: undefined, value: "" }), false);
  assert.equal(sampleAddressOffered({ sampleAgent: true, value: "", urlKept: true }), false, "an address kept server-side → no offer");

  // ── 6. The copy ──
  {
    const WORDS = {
      fr: { label: "Adresse d'exemple :", use: "Utiliser", placeholder: "https://… ou l'adresse d'exemple ci-dessous" },
      en: { label: "Sample address:", use: "Use", placeholder: "https://… or the sample address below" },
    } as const;
    const host = new URL(SAMPLE_AGENT_URL).host;
    /** Copy strings that type the sample's address (or its host / path) instead of reading the constant. */
    const typedUrl = (values: readonly string[]) => values.filter((v) => v.includes(SAMPLE_AGENT_URL) || v.includes(host) || /aitamara|\/api\//i.test(v));
    for (const l of VOX_LOCALES) {
      const S = VOX_MESSAGES[l].Vox.account.sampleAddress;
      assert.deepEqual(S, WORDS[l as keyof typeof WORDS], `${l}: the words`);
      assert.deepEqual(typedUrl(Object.values(S)), [], `${l}: the URL is never typed in the copy`);
      assert.deepEqual(copyFigureOffenders(l, Object.values(S)), [], `${l}: no figure in the copy`);
      // Mutant: a typed URL in the copy → RED.
      assert.deepEqual(typedUrl([`${S.label} ${SAMPLE_AGENT_URL}`]).length, 1, `${l}: mutant (typed URL in the copy) → RED`);
      const D = VOX_MESSAGES[l].Vox.account.wizard.details as Record<string, unknown>;
      assert.ok(!("sampleAgentQuestion" in D) && !("sampleAgentUse" in D), `${l}: the old « Pas encore d'agent ? » keys are gone (one offer, not two)`);
    }
  }
  console.log("  ✓ copy: fr + en words; the URL is the constant, never typed (a planted one is caught)");

  // ── 7. The wiring ──
  {
    assert.equal(VOX_SAMPLE_AGENT_LIVE, true, "the sample agent is live");
    assert.match(read("components/vox/AgentWizard.tsx"), /<SampleAddressRow disabled=\{locked\} onUse=\{\(\) => fillSampleAgent\(w\.setUrl\)\} \/>/, "wizard: the row fills through the store's own setUrl");
    assert.match(read("components/vox/AgentEditor.tsx"), /<SampleAddressRow disabled=\{e\.busy\} onUse=\{\(\) => fillSampleAgent\(e\.setUrl\)\} \/>/, "editor: the row fills through the store's own setUrl");
    const render = read("app/vox-site/[locale]/compte/render.tsx");
    const editor = render.slice(render.indexOf("<AgentEditor"), render.indexOf("/>", render.indexOf("<AgentEditor")));
    assert.match(editor, /sampleAgent=\{VOX_SAMPLE_AGENT_LIVE\}/, "render.tsx hands the flag to the editor");
  }
  console.log("  ✓ wiring: both rows fill through the store's setter; the editor page reads the flag");
}

main().then(
  () => console.log("vox-sample-address: ok"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
