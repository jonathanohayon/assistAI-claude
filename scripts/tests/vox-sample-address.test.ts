// The sample agent offered in the vox wizard AND the agent editor (VP 15/12,
// Jonathan 13/12 + 15/12: « l'adresse de l'agent ne propose pas une adresse par
// défaut »), driven as a behaviour: AgentWizard / AgentEditor and their store
// bindings run on the hook driver (scripts/tests/lib/react-hook-driver.ts:
// useState slots survive between renders, so the REAL store a click changes is
// the one the next render draws).
// THE WIZARD (Jonathan 23/12: « Quel agent Tamara doit-elle interroger ? »):
//   1. a new agent: the demo chosen in advance, no address field; 2. Continue creates it on the demo's address;
//   3. « Connecter mon agent » → an EMPTY address field, refused while empty; 4. a typed address survives a look
//   at the demo; 5. the flag off → the address field alone.
// THE EDITOR (an agent always has an address, VP 15/12): « Utiliser l'agent
//   d'exemple » ALWAYS under the editable field; a click replaces the address in
//   the field only, no save request (mutant: a save fired on click → RED); hidden
//   when the field holds the sample; the saved-sample marker + « remplacer » stay.
// 6. the copy: fr + en words, the URL never typed in it (mutant: a planted URL → RED);
// 7. the wiring: both fill through the store's own setter; the editor page reads the flag.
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
  const { AgentChoice, initialAgentChoice } = await import("../../components/vox/AgentChoice");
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
  const bodies: string[] = [];
  const g = globalThis as { fetch: typeof fetch; window?: unknown };
  const realFetch = g.fetch;
  g.fetch = (async (u: unknown, init?: { body?: unknown }) => {
    sent.push(String(u));
    bodies.push(String(init?.body ?? ""));
    return new Response("{}", { status: 500 });
  }) as typeof fetch;

  /** One mount: renders keep the driven slots (the store), until the next mount(). */
  let tree: unknown = null;
  const mount = () => {
    driver.store = [];
    driver.effects = null;
    sent.length = 0;
    bodies.length = 0;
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
  /** Sensor: the field is empty (no value, or value=""). */
  const notPrefilled = (html: string) => (attr(urlInput(html), "value") ?? "") === "";
  /** The question's current choice, as drawn (null = no question). */
  const chosen = (html: string) => html.match(/data-agent-choice="(\w+)"/)?.[1] ?? null;
  /** A choice, through the question's real onChange. */
  const choose = (v: "demo" | "own") => {
    const c = find(tree, (e) => e.type === AgentChoice);
    assert.ok(c, "the question is in the rendered tree");
    (c!.props.onChange as (v: string) => void)(v);
  };
  /** « Continuer », through its real onClick; what it sends. */
  const next = async () => {
    const b = find(tree, (e) => e.props["data-next"] === "details");
    assert.ok(b, "Continuer is in the rendered tree");
    (b!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));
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
      const wizardProps = (sampleAgent: boolean, resume: object | null = null) => ({ locale: l, numbersOpen: false, allowedPorts: ALLOWED_PORTS, resume, supportEmail: null, supportUrl: null, voiceChoice: null, sampleAgent });
      const Wizard = AgentWizard as unknown as (p: object) => unknown;

      const OWN_URL = "https://agent.example.test/v";
      // ── 1. A new agent: the demo chosen in advance, no address field, nothing sent ──
      mount();
      const first = draw(l, Wizard, wizardProps(true));
      assert.equal(chosen(first), "demo", `${l} wizard: the demo is chosen in advance`);
      assert.equal(urlInput(first), "", `${l} wizard: the demo → no address to type`);
      assert.ok(!first.includes(esc(V.wizard.details.intro)) && !first.includes("data-wizard-help"), `${l} wizard: the demo → never asked to paste an address`);
      assert.deepEqual(sent, [], `${l} wizard: nothing sent on arrival`);

      // ── 2. Continue on the demo creates the agent on the demo's address ──
      (find(tree, (e) => e.props.maxLength !== undefined)!.props.onChange as (ev: unknown) => void)({ target: { value: "agent-mock" } });
      draw(l, Wizard, wizardProps(true));
      await next();
      assert.equal(JSON.parse(bodies[0] ?? "{}").url, SAMPLE_AGENT_URL, `${l} wizard: the create carries the demo's address`);

      // ── 3. « Connecter mon agent »: an EMPTY field (never the demo's address), its help; empty → refused, nothing sent ──
      mount();
      draw(l, Wizard, wizardProps(true));
      choose("own");
      const own = draw(l, Wizard, wizardProps(true));
      assert.equal(chosen(own), "own", `${l} wizard: my own agent is chosen`);
      assert.ok(notPrefilled(own) && urlInput(own) !== "", `${l} wizard: the address field shows, empty`);
      assert.ok(own.includes(esc(V.wizard.details.intro)) && own.includes("data-wizard-help"), `${l} wizard: my own agent → the sentence about the address`);
      const D = V.wizard.details;
      const [p1, p2] = ALLOWED_PORTS.map(String);
      assert.ok(own.includes(esc(D.urlHelp.replace("{ports}", D.ports.replace("{first}", p1).replace("{second}", p2)))), `${l} wizard: the server's ports in the help`);
      const prefilled = own.replace(/(<input[^>]*type="url"[^>]*?)value=""/, `$1value="${SAMPLE_AGENT_URL}"`);
      assert.notEqual(prefilled, own, "mutant baseline: the planted value lands in the field");
      assert.equal(notPrefilled(prefilled), false, `${l}: mutant (the demo's address left in the field) → RED`);
      (find(tree, (e) => e.props.maxLength !== undefined)!.props.onChange as (ev: unknown) => void)({ target: { value: "agent-mock" } });
      draw(l, Wizard, wizardProps(true));
      await next();
      assert.deepEqual(sent, [], `${l} wizard: my own agent without its address → nothing sent`);
      assert.match(draw(l, Wizard, wizardProps(true)), /data-problem="url\./, `${l} wizard: …and the address is asked for`);

      // ── 4. A typed address survives a look at the demo ──
      type(OWN_URL);
      draw(l, Wizard, wizardProps(true));
      choose("demo");
      assert.equal(urlInput(draw(l, Wizard, wizardProps(true))), "", `${l} wizard: back to the demo → no field`);
      choose("own");
      assert.equal(attr(urlInput(draw(l, Wizard, wizardProps(true))), "value"), OWN_URL, `${l} wizard: the typed address is back`);
      assert.deepEqual(sent, [], `${l} wizard: choosing sends nothing`);

      // ── 5. The flag off → no question, the address alone, empty ──
      mount();
      const off = draw(l, Wizard, wizardProps(false));
      assert.equal(chosen(off), null, `${l} wizard: flag off → no question`);
      assert.ok(notPrefilled(off) && urlInput(off) !== "", `${l} wizard: flag off → the empty address field`);
      assert.equal(attr(urlInput(off), "placeholder"), esc(V.wizard.details.urlPlaceholder), `${l} wizard: the placeholder`);

      // ── The editor (VP 15/12: an agent always has an address): « Utiliser l'agent de démo », ALWAYS visible
      // under the editable field, replaces the address in the field only; hidden when the field holds the sample ──
      const Editor = AgentEditor as unknown as (p: object) => unknown;
      const agent = voxAgentOf({ id: "00000000-0000-4000-8000-0000000000c1", name: "agent-mock", numberE164: null, mode: "voice", enabled: true, derived: false, state: "online", lastCallAt: null, lastTestAt: null, lastTestOk: null, secretSet: true, deletable: true });
      const editorProps = (o: { savedUrl: string | null; sampleAgent?: boolean; write?: boolean }) => ({ locale: l, timeZone: "UTC", agent, write: o.write ?? true, lastCallText: null, lastTestText: null, savedUrl: o.savedUrl, voiceChoice: null, sampleAgent: o.sampleAgent ?? true });
      const offer = (html: string) => html.match(/<p class="vx-editor__sample" data-sample-agent-offer="true">([\s\S]*?)<\/p>/)?.[1] ?? null;
      const OWN = "https://agent.example.test/v";
      /** The editor's « Utiliser l'agent de démo », clicked through its real onClick; `alsoSave` = the mutant that fires the save too. */
      const clickEditorUse = async (alsoSave: boolean) => {
        const b = find(tree, (e) => e.props["data-sample-agent-use"] === true && typeof e.props.onClick === "function");
        assert.ok(b, "the editor's action is in the rendered tree");
        (b!.props.onClick as () => void)();
        if (alsoSave) {
          draw(l, Editor, editorProps({ savedUrl: OWN }));
          const save = find(tree, (e) => e.props.children === V.agent.save && typeof e.props.onClick === "function");
          assert.ok(save, "the save button is in the rendered tree");
          (save!.props.onClick as () => void)();
        }
        await new Promise((r) => setTimeout(r, 0));
      };
      for (const mutant of [false, true]) {
        mount();
        const filled = draw(l, Editor, editorProps({ savedUrl: OWN }));
        assert.equal(attr(urlInput(filled), "value"), OWN, `${l} editor: the field holds the agent's address`);
        const o = offer(filled);
        assert.ok(o, `${l} editor: the action shows on a FILLED field`);
        assert.match(o!, new RegExp(`^<button type="button" class="vx-btn vx-btn--secondary vx-btn--sm" data-sample-agent-use="true">${esc(V.agent.sampleAgentUse)}</button>$`), `${l} editor: « ${V.agent.sampleAgentUse} », a secondary sm button`);
        assert.ok(filled.indexOf('type="url"') < filled.indexOf("data-sample-agent-offer"), `${l} editor: under the address field`);
        await clickEditorUse(mutant);
        if (mutant) {
          assert.notDeepEqual(sent, [], `${l}: mutant (a save fired on click) → RED`);
          continue;
        }
        const used = draw(l, Editor, editorProps({ savedUrl: OWN }));
        assert.equal(attr(urlInput(used), "value"), SAMPLE_AGENT_URL, `${l} editor: the click replaces the address in the field`);
        assert.deepEqual(sent, [], `${l} editor: the click saves nothing (no request)`);
        assert.equal(offer(used), null, `${l} editor: the field holds the sample → the action hides`);
        type(OWN);
        assert.ok(offer(draw(l, Editor, editorProps({ savedUrl: OWN }))), `${l} editor: another address again → the action is back`);
        type("");
        assert.ok(offer(draw(l, Editor, editorProps({ savedUrl: OWN }))), `${l} editor: an empty field → the action too`);
      }
      mount();
      const eSample = draw(l, Editor, editorProps({ savedUrl: SAMPLE_AGENT_URL }));
      assert.equal(offer(eSample), null, `${l} editor: the saved sample in the field → no action (nothing to replace)`);
      assert.ok(eSample.includes("data-sample-agent-marker") && eSample.includes("data-sample-agent-replace"), `${l} editor: the saved sample keeps its marker + « remplacer »`);
      mount();
      const eOff = draw(l, Editor, editorProps({ savedUrl: OWN, sampleAgent: false }));
      assert.equal(offer(eOff), null, `${l} editor: flag off → no action`);
      assert.equal(attr(urlInput(eOff), "placeholder"), esc(V.agent.urlPlaceholder), `${l} editor: the placeholder is unchanged`);
      mount();
      assert.equal(offer(draw(l, Editor, editorProps({ savedUrl: OWN, write: false }))), null, `${l} editor: write off → no field, no action`);
      // Their own address saved over the demo's: the page stops saying « encore connecté à l'agent de démo » at once
      // (no reload), and still says how to get the secret they were never shown.
      mount();
      const fetchBefore = g.fetch;
      g.fetch = (async () => new Response(JSON.stringify({ connector: { ...agent, secretSet: true } }), { status: 200 })) as typeof fetch;
      try {
        const demo = () => draw(l, Editor, editorProps({ savedUrl: SAMPLE_AGENT_URL }));
        demo();
        type(OWN);
        assert.ok(demo().includes("data-sample-agent-marker"), `${l} editor: typed, not saved → still on the demo`);
        const save = find(tree, (e) => e.props.children === V.agent.save && typeof e.props.onClick === "function");
        assert.ok(save, "the save button is in the rendered tree");
        (save!.props.onClick as () => void)();
        await new Promise((r) => setTimeout(r, 5));
        const after = demo();
        assert.equal(attr(urlInput(after), "value"), OWN);
        assert.ok(!after.includes("data-sample-agent-marker"), `${l} editor: saved → no longer said to be on the demo`);
        assert.ok(after.includes("data-demo-secret"), `${l} editor: the way to the secret stays`);
      } finally {
        g.fetch = fetchBefore;
      }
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
  console.log("  ✓ wizard: the demo chosen in advance; my own agent → an empty field, asked for; the typed address is kept; choosing sends nothing; flag off → no question");
  console.log("  ✓ editor: « Utiliser l'agent de démo » on a filled field, replaces the field only (no save; a save on click → RED), hidden on the sample");

  // The choice on arrival, as a function: an existing agent never moves to the demo by itself.
  assert.equal(initialAgentChoice({ sampleAgent: true, resume: null }), "demo");
  assert.equal(initialAgentChoice({ sampleAgent: true, resume: { url: "https://agent.example.test/v" } }), "own");
  assert.equal(initialAgentChoice({ sampleAgent: true, resume: {} }), "own", "an address kept server-side → own");
  assert.equal(initialAgentChoice({ sampleAgent: true, resume: { url: SAMPLE_AGENT_URL } }), "demo");
  assert.equal(initialAgentChoice({ sampleAgent: false, resume: null }), null);
  assert.equal(initialAgentChoice({ sampleAgent: undefined, resume: null }), null);

  // ── 6. The copy ──
  {
    const WORDS = {
      fr: {
        title: "Quel agent Tamara doit-elle interroger ?",
        demo: "Essayer avec l'agent de démo",
        demoHelp: "Un agent de démo qui répond tout de suite. Rien à installer ; vous mettrez votre agent quand vous voudrez.",
        own: "Connecter mon agent",
        ownHelp: "Vous avez son adresse : elle commence par https://",
      },
      en: {
        title: "Which agent should Tamara ask?",
        demo: "Try with the demo agent",
        demoHelp: "A demo agent that answers right away. Nothing to install; add your own agent whenever you like.",
        own: "Connect my agent",
        ownHelp: "You have its address: it starts with https://",
      },
    } as const;
    const EDITOR_USE = { fr: "Utiliser l'agent de démo", en: "Use the demo agent" } as const;
    const host = new URL(SAMPLE_AGENT_URL).host;
    /** Copy strings that type the sample's address (or its host / path) instead of reading the constant. */
    const typedUrl = (values: readonly string[]) => values.filter((v) => v.includes(SAMPLE_AGENT_URL) || v.includes(host) || /aitamara|\/api\//i.test(v));
    for (const l of VOX_LOCALES) {
      const S = VOX_MESSAGES[l].Vox.account.agentChoice;
      assert.deepEqual(Object.fromEntries(Object.entries(S).map(([k, v]) => [k, v.replace(/\u00a0/g, " ")])), WORDS[l as keyof typeof WORDS], `${l}: the words`);
      assert.equal(VOX_MESSAGES[l].Vox.account.agent.sampleAgentUse, EDITOR_USE[l as keyof typeof EDITOR_USE], `${l}: the editor's action`);
      assert.deepEqual(typedUrl(Object.values(S)), [], `${l}: the URL is never typed in the copy`);
      assert.deepEqual(copyFigureOffenders(l, Object.values(S)), [], `${l}: no figure in the copy`);
      // Mutant: a typed URL in the copy → RED.
      assert.deepEqual(typedUrl([`${S.demo} ${SAMPLE_AGENT_URL}`]).length, 1, `${l}: mutant (typed URL in the copy) → RED`);
      const D = VOX_MESSAGES[l].Vox.account.wizard.details as Record<string, unknown>;
      assert.ok(!("sampleAgentQuestion" in D) && !("sampleAgentUse" in D), `${l}: the old « Pas encore d'agent ? » keys are gone (one offer, not two)`);
    }
  }
  console.log("  ✓ copy: fr + en words; the URL is the constant, never typed (a planted one is caught)");

  // ── 7. The wiring ──
  {
    assert.equal(VOX_SAMPLE_AGENT_LIVE, true, "the sample agent is live");
    assert.match(read("components/vox/AgentWizard.tsx"), /initialUrl: arrival === "demo" \? SAMPLE_AGENT_URL : undefined/, "wizard: the demo goes through the store's own draft");
    assert.match(read("components/vox/AgentEditor.tsx"), /onClick=\{\(\) => fillSampleAgent\(e\.setUrl\)\} data-sample-agent-use>/, "editor: the action fills through the store's own setUrl");
    const render = read("app/vox-site/[locale]/compte/render.tsx");
    const editor = render.slice(render.indexOf("<AgentEditor"), render.indexOf("/>", render.indexOf("<AgentEditor")));
    assert.match(editor, /sampleAgent=\{VOX_SAMPLE_AGENT_LIVE\}/, "render.tsx hands the flag to the editor");
  }
  console.log("  ✓ wiring: the wizard and the editor fill through the store's setter; the editor page reads the flag");
}

main().then(
  () => console.log("vox-sample-address: ok"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
