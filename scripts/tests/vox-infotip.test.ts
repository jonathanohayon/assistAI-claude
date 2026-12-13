// The vox docs discoverability item (VP, from Jonathan's « il manque une doc
// pour créer l'adresse… un contrat d'API… une icône info au survol »):
//   1. InfoTip placement (pure): inside a 390 px viewport with its gutter,
//      flips above near the bottom, width capped;
//   2. InfoTip open / close rules (pure): opens on focus AND click AND hover
//      (never hover-only), a click pins, Escape / outside close; a hover-only
//      mutant is RED;
//   3. InfoTip markup: a real <button type="button">, aria-expanded,
//      aria-controls → the note's id, the note hidden while closed;
//   4. the notes' text is BUILT from the contract facts: every fact shows,
//      a changed fact changes the text, and the copy types none of them;
//      the sample-agent line (Task C) is OFF by default, on → VP's words;
//   5. wiring: the wizard's step 1 carries the address + role « i » and the
//      « Besoin d'aide » link; the editor carries them only where it can
//      write (write off → zero controls, unchanged); AccountNav's
//      « Documentation » → /aide; /aide's #modes anchor + « Télécharger le
//      contrat »;
//   6. the OpenAPI document: paths / method / header / fields / response
//      field / limits equal the facts (a changed fact changes the document);
//      the route answers it on vox only, as openapi.json.
// Mock data only (agent.example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-infotip.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { GET as contractRoute } from "../../app/vox-site/[locale]/aide/contrat/route";
import { REQUEST_METHOD, formatSeconds, voxHelpFacts, type VoxHelpFacts } from "../../app/vox-site/[locale]/aide/help-contract";
import { HelpContent } from "../../app/vox-site/[locale]/aide/HelpContent";
import { HELP_CONTRACT_FILENAME, HELP_CONTRACT_SEGMENT, voxOpenApi } from "../../app/vox-site/[locale]/aide/openapi";
import { AGENT_TIP_ANCHORS, agentTipFacts, voxAgentTips, type AgentTipFacts } from "../../app/vox-site/[locale]/compte/agent-tips";
import { AccountNav } from "../../components/vox/AccountNav";
import { AgentWizard } from "../../components/vox/AgentWizard";
import { VOX_CONTRACT } from "../../components/vox/contract-facts";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { InfoTip, type InfoTipContent, type VoxAgentTips } from "../../components/vox/InfoTip";
import { INFO_TIP_GUTTER, placeInfoTip } from "../../components/vox/info-tip-place";
import { INFO_TIP_CLOSED, infoTipNext, type InfoTipEvent, type InfoTipState } from "../../components/vox/info-tip-state";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { voxHref } from "../../components/vox/routes";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { copyFigureOffenders } from "./lib/vox-source-rules";
import { setRequestHeaders } from "./lib/site-render-harness";

const ROOT = path.resolve(__dirname, "..", "..");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const flatValues = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flatValues) : []);
type Op = {
  parameters: { name: string; in: string; required: boolean }[];
  requestBody: { content: Record<string, { schema: { required: string[] }; example: Record<string, unknown> }> };
  responses: Record<string, { description: string; content: Record<string, { schema: { required: string[] } }> }>;
  "x-tamara-limits": unknown;
};
const allText = (c: InfoTipContent) => [c.title, c.buttonLabel, ...c.lines, c.sample ?? "", ...c.links.map((l) => `${l.text} ${l.href}`)].join("\n");
const tipsText = (t: VoxAgentTips) => [t.address, t.role, t.secret].map(allText).join("\n");

async function main() {
  // ── 1. Placement: inside 390, flips, width capped ────────────────────────
  {
    const vp = { width: 390, height: 844 };
    const pop = { width: 352, height: 300 };
    for (const x of [0, 16, 120, 300, 362]) {
      const p = placeInfoTip({ x, y: 200, width: 28, height: 28 }, pop, vp);
      assert.ok(p.x >= INFO_TIP_GUTTER && p.x + Math.min(pop.width, p.maxWidth) <= vp.width - INFO_TIP_GUTTER, `button at x=${x}: the note stays inside 390 (x=${p.x})`);
      assert.equal(p.side, "below", `button at x=${x}, room below → below`);
    }
    const wide = placeInfoTip({ x: 300, y: 100, width: 28, height: 28 }, { width: 600, height: 200 }, vp);
    assert.equal(wide.maxWidth, vp.width - 2 * INFO_TIP_GUTTER, "width capped to the viewport minus both gutters");
    assert.equal(wide.x, INFO_TIP_GUTTER, "a capped note starts at the gutter");
    const low = placeInfoTip({ x: 40, y: 760, width: 28, height: 28 }, pop, vp);
    assert.equal(low.side, "above", "near the bottom → flips above");
    assert.ok(low.y >= INFO_TIP_GUTTER && low.y + pop.height <= 760, "above: ends over the button, starts inside the viewport");
    // Presence: a placement without the clamp would overflow at 390 (the check is not vacuous).
    assert.ok(300 + pop.width > vp.width - INFO_TIP_GUTTER, "control: an unclamped note at x=300 WOULD overflow");
  }
  console.log("  ✓ placement: inside 390 with its gutter, width capped, flips above near the bottom");

  // ── 2. Open / close rules: never hover-only ──────────────────────────────
  {
    const run = (events: InfoTipEvent[], next = infoTipNext, from: InfoTipState = INFO_TIP_CLOSED) => events.reduce(next, from);
    const opensOnFocusAndClick = (next: typeof infoTipNext) => run(["focus-in"], next).open && run(["click"], next).open && run(["focus-in", "click"], next).open;
    assert.ok(run(["hover-in"]).open, "hover opens");
    assert.ok(run(["focus-in"]).open, "focus (Tab) opens");
    assert.ok(run(["click"]).open, "a tap / click opens");
    assert.ok(opensOnFocusAndClick(infoTipNext), "focus and click both open");
    assert.ok(run(["click", "hover-in", "hover-out"]).open, "a click pins: the mouse leaving keeps it open");
    assert.ok(run(["focus-in", "click"]).open, "a mouse click (focus then click) opens and pins");
    assert.ok(!run(["focus-in", "click", "click"]).open, "a second click closes");
    assert.ok(!run(["hover-in", "hover-out"]).open, "hover in then out (not pinned) closes");
    assert.ok(!run(["focus-in", "focus-out"]).open, "focus leaving closes (not pinned)");
    assert.ok(!run(["click", "escape"]).open && !run(["click", "escape"]).pinned, "Escape closes and unpins");
    assert.ok(!run(["click", "outside"]).open, "a press outside closes");
    assert.ok(run(["click", "focus-out"]).open, "pinned: focus leaving keeps it open (until outside / Escape)");
    // Presence: a hover-only variant (focus and click do nothing) is RED.
    const hoverOnly: typeof infoTipNext = (s, e) => (e === "hover-in" ? { ...s, open: true } : e === "hover-out" ? { ...s, open: false } : s);
    assert.ok(!opensOnFocusAndClick(hoverOnly), "mutant: a hover-only tip fails the focus + click rule");
  }
  console.log("  ✓ open rules: hover + focus + click, click pins, Escape / outside close; hover-only mutant RED");

  // ── 3. Markup ────────────────────────────────────────────────────────────
  {
    const content: InfoTipContent = { title: "T", buttonLabel: "Aide : T", lines: ["L"], sample: "S", links: [{ href: "/fr/aide", text: "doc" }] };
    const html = wrap("fr", h(InfoTip, { content, topic: "address" }));
    const btn = html.match(/<button[^>]*data-infotip-button="address"[^>]*>/)?.[0] ?? "";
    assert.ok(btn.startsWith('<button type="button"'), "a real <button type=\"button\">");
    assert.match(btn, /aria-label="Aide : T"/, "named by its label");
    assert.match(btn, /aria-expanded="false"/, "aria-expanded, closed on the server");
    const controls = btn.match(/aria-controls="([^"]+)"/)?.[1];
    assert.ok(controls, "aria-controls");
    assert.match(html, new RegExp(`<div id="${controls!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}" class="vx-infotip__note" hidden=""`), "aria-controls → the note's id; the note hidden while closed");
    assert.match(html, /<pre class="vx-infotip__sample" dir="ltr">/, "the sample is LTR");
    assert.doesNotMatch(html, /role="tooltip"/, "not a tooltip (the note holds links)");
    const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
    const block = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));
    assert.ok(block(".vx-infotip__note").includes("position: fixed"), "the note is fixed (never clipped by the panel)");
    const tipCss = css.slice(css.indexOf(".vx-infotip {"), css.indexOf(".vx-wizard__sample-agent"));
    assert.doesNotMatch(tipCss, /transform|transition|animation/, "no motion at all (reduced-motion safe)");
    assert.doesNotMatch(tipCss, /outline|:focus/, "the focus sign is the base :focus-visible (nothing overridden)");
  }
  console.log("  ✓ markup: button, aria-expanded, aria-controls → hidden note; no motion; base focus sign");

  // ── 4. The notes are built from the facts ────────────────────────────────
  {
    const fmt = (l: VoxLocale, ms: number) => formatSeconds(l, ms);
    for (const l of VOX_LOCALES) {
      const tips = voxAgentTips(l);
      const a = allText(tips.address);
      for (const p of agentTipFacts.ports) assert.ok(a.includes(String(p)), `${l}: port ${p} in the address note`);
      assert.ok(a.includes(fmt(l, agentTipFacts.voiceBudgetMs)) && a.includes(fmt(l, agentTipFacts.leadBudgetMs)), `${l}: both time limits`);
      assert.ok(a.includes(`"${voxHelpFacts.responseField}"`), `${l}: the response field`);
      assert.ok(a.includes(REQUEST_METHOD) && tips.address.sample!.startsWith(`${REQUEST_METHOD} ${voxHelpFacts.exampleUrl}`), `${l}: method + example address`);
      assert.equal(tips.address.sample!.split("\n").length, 3, `${l}: a 3-line sample`);
      assert.ok(tips.address.sample!.split("\n")[2].startsWith(`${VOX_CONTRACT.okStatus} `), `${l}: the response line's status`);
      assert.deepEqual(tips.address.links.map((x) => x.href), [voxHref(l, "start"), `${voxHref(l, "help")}#${AGENT_TIP_ANCHORS.address}`], `${l}: Démarrer + Contrat complet`);
      assert.deepEqual(tips.role.links.map((x) => x.href), [`${voxHref(l, "help")}#${AGENT_TIP_ANCHORS.modes}`], `${l}: role → the modes section`);
      assert.equal(tips.role.lines.length, voxHelpFacts.modes.length, `${l}: one line per mode`);
      assert.ok(allText(tips.secret).includes(voxHelpFacts.header), `${l}: the signature header`);
      assert.deepEqual(tips.secret.links.map((x) => x.href), [`${voxHref(l, "help")}#${AGENT_TIP_ANCHORS.signature}`], `${l}: secret → the signature section`);
      // Task C: the sample-agent line, OFF by default; on → VP's words.
      const line = VOX_MESSAGES[l].Vox.agentTips.address.sampleAgent;
      assert.ok(!tips.address.lines.includes(line), `${l}: sample-agent line off by default`);
      assert.ok(voxAgentTips(l, { sampleAgent: true }).address.lines.includes(line), `${l}: sample-agent line on with the flag`);
      // The copy types no fact: no figure, no header, no field, no method, no port.
      const copy = flatValues(VOX_MESSAGES[l].Vox.agentTips);
      assert.deepEqual(copyFigureOffenders(l, copy), [], `${l}: no figure in the notes' copy`);
      for (const v of copy) {
        for (const fact of [voxHelpFacts.header, voxHelpFacts.responseField, REQUEST_METHOD, voxHelpFacts.exampleUrl, ...agentTipFacts.ports.map(String)]) {
          assert.ok(!v.includes(fact), `${l}: the copy types "${fact}": ${v}`);
        }
      }
    }
    assert.equal(VOX_MESSAGES.fr.Vox.agentTips.address.sampleAgent, "l'agent d'exemple ne vérifie pas la signature ; le vôtre doit le faire", "fr: VP's words verbatim");
    assert.equal(VOX_MESSAGES.en.Vox.agentTips.address.sampleAgent, "the sample agent doesn't verify the signature; yours must", "en: VP's words verbatim");
    // Change a fact → the text changes (and the old value is gone).
    const mutated: AgentTipFacts = {
      ...agentTipFacts,
      method: "PUT",
      header: "X-Mock-Signature",
      responseField: "mock_field",
      ports: [9443],
      voiceBudgetMs: 3300,
      leadBudgetMs: 4200,
      exampleUrl: "https://mock.example.test/q",
      okStatus: 299,
    };
    const before = tipsText(voxAgentTips("fr"));
    const after = tipsText(voxAgentTips("fr", {}, mutated));
    for (const v of ["PUT", "X-Mock-Signature", '"mock_field"', "9443", formatSeconds("fr", 3300), formatSeconds("fr", 4200), "https://mock.example.test/q", "299 "]) {
      assert.ok(after.includes(v), `a changed fact shows: ${v}`);
      assert.ok(!before.includes(v), `control: ${v} is not in today's text`);
    }
    assert.ok(!after.includes(voxHelpFacts.header) && !agentTipFacts.ports.some((p) => new RegExp(`(?<!\\d)${p}(?!\\d)`).test(after)), "the old header and ports are gone");
  }
  console.log("  ✓ notes: every fact shows, a changed fact changes the text, the copy types none; sample-agent line off by default");

  // ── 5. Wiring ────────────────────────────────────────────────────────────
  {
    for (const l of VOX_LOCALES) {
      const W = VOX_MESSAGES[l].Vox.account.wizard.details;
      const tips = voxAgentTips(l);
      const wizard = wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: voxHelpFacts.ports, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, tips }));
      assert.ok(wizard.includes('data-infotip-button="address"') && wizard.includes('data-infotip-button="role"'), `${l}: step 1 carries the address + role « i »`);
      const help = wizard.match(/<p class="vx-wizard__intro" data-wizard-help="true">[\s\S]*?<\/p>/)?.[0] ?? "";
      assert.ok(help.includes(esc(W.helpQuestion)) && help.includes(`href="${voxHref(l, "start")}"`) && help.includes(esc(W.helpLink)), `${l}: « Besoin d'aide » + the start link under the intro`);
      assert.ok(!wizard.includes("data-sample-agent-slot"), `${l}: no sample-agent control yet (Task C)`);
      const withSlot = wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: voxHelpFacts.ports, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null, tips, sampleAgent: h("span", null, "mock") }));
      assert.ok(withSlot.includes('data-sample-agent-slot="true"'), `${l}: Task C's slot renders what it is given`);
      const without = wrap(l, h(AgentWizard, { locale: l, numbersOpen: false, allowedPorts: voxHelpFacts.ports, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null }));
      assert.ok(!without.includes("data-infotip"), `${l}: no tips prop → no « i » (control)`);

      const nav = wrap(l, h(AccountNav, { locale: l, current: "agents" }));
      const docs = nav.match(/<a[^>]*data-docs="true"[^>]*>[^<]*<\/a>/)?.[0] ?? "";
      assert.ok(docs.includes(`href="${voxHref(l, "help")}"`) && docs.includes(`>${esc(VOX_MESSAGES[l].Vox.account.nav.docs)}</a>`), `${l}: « Documentation » → /aide`);
      assert.doesNotMatch(docs, /aria-current/, `${l}: never the current section`);

      const aide = wrap(l, h(HelpContent, { locale: l, supportEmail: null, supportUrl: null }));
      assert.match(aide, /<h3 id="modes"/, `${l}: /aide has the #modes anchor the role note links to`);
      for (const a of Object.values(AGENT_TIP_ANCHORS)) assert.ok(aide.includes(`id="${a}"`), `${l}: /aide#${a} exists`);
      const dl = aide.match(/<a[^>]*data-contract-download="true"[^>]*>[^<]*<\/a>/)?.[0] ?? "";
      assert.ok(dl.includes(`href="${voxHref(l, "help")}/${HELP_CONTRACT_SEGMENT}"`) && dl.includes(`download="${HELP_CONTRACT_FILENAME}"`), `${l}: « Télécharger le contrat » → the OpenAPI route`);
    }
    const render = readFileSync(path.join(ROOT, "app/vox-site/[locale]/compte/render.tsx"), "utf8");
    assert.equal(render.match(/tips=\{voxAgentTips\(l\)\}/g)?.length, 2, "render.tsx hands the notes to the wizard AND the editor");
    const editor = readFileSync(path.join(ROOT, "components/vox/AgentEditor.tsx"), "utf8");
    assert.match(editor, /const tip = canWrite \? tips : undefined;/, "the editor's « i » only where it can write (write off → zero controls)");
    for (const k of ["address", "role", "secret"]) assert.ok(editor.includes(`<InfoTip content={tip.${k}} topic="${k}" />`), `the editor carries the ${k} note`);
  }
  console.log("  ✓ wiring: wizard step 1 + help link + Task C slot, editor (write only), AccountNav « Documentation », /aide anchors + download");

  // ── 6. The OpenAPI document and its route ────────────────────────────────
  {
    const pin = (f: VoxHelpFacts, method: string) => {
      const doc = voxOpenApi(f, method);
      const url = new URL(f.exampleUrl);
      assert.deepEqual(Object.keys(doc.paths), [url.pathname], "the one path = the example address's path");
      const op = (doc.paths as Record<string, Record<string, Op>>)[url.pathname][method.toLowerCase()];
      assert.ok(op, `the operation under ${method.toLowerCase()}`);
      assert.deepEqual(op.parameters.map((p) => [p.name, p.in, p.required]), [[f.header, "header", true]], "the signature header");
      const body = op.requestBody.content["application/json"];
      assert.deepEqual(body.schema.required, [...f.fields], "required fields = the request's fields");
      assert.deepEqual(Object.keys(body.example), [...f.fields], "the example body = the request's fields, in order");
      const ok = op.responses[f.okStatus.toUpperCase()];
      assert.ok(ok, `the ${f.okStatus} response`);
      assert.deepEqual(ok.content["application/json"].schema.required, [f.responseField], "the response field");
      assert.ok(ok.description.includes(`${f.maxKb} KB`), "the size limit");
      assert.deepEqual(op["x-tamara-limits"], { voiceBudgetMs: f.voiceBudgetMs, leadBudgetMs: f.leadBudgetMs, holdMs: f.holdMs, maxResponseBytes: f.maxKb * 1024, historyTurns: f.historyTurns }, "the limits");
      assert.deepEqual(doc.servers.map((s) => Number(new URL(s.url).port || 443)), [...f.ports], "one server per allowed port");
      assert.equal(doc["x-tamara-user-agent"], f.userAgent, "the User-Agent");
      assert.deepEqual(doc["x-tamara-modes"], [...f.modes], "the modes");
      return doc;
    };
    const today = pin(voxHelpFacts, REQUEST_METHOD);
    const mutated = { ...voxHelpFacts, header: "X-Mock-Signature", responseField: "mock_field", ports: [9443], voiceBudgetMs: 3300, leadBudgetMs: 4200, maxKb: 8, exampleUrl: "https://mock.example.test/other" };
    const changed = pin(mutated, "PUT");
    assert.notDeepEqual(changed, today, "a changed fact changes the document");
    const json = JSON.stringify(changed);
    for (const v of ['"X-Mock-Signature"', '"mock_field"', ":9443", '"/other"', '"put"', "3300", "4200"]) assert.ok(json.includes(v), `the change shows: ${v}`);

    setRequestHeaders({ [SITE_HEADER]: "vox" });
    const res = await contractRoute(new Request("http://vox.localhost/fr/aide/contrat"), { params: Promise.resolve({ locale: "fr" }) });
    assert.equal(res.status, 200, "vox → 200");
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/, "JSON");
    assert.equal(res.headers.get("content-disposition"), `attachment; filename="${HELP_CONTRACT_FILENAME}"`, "downloaded as openapi.json");
    assert.deepEqual(JSON.parse(await res.text()), JSON.parse(JSON.stringify(voxOpenApi())), "the body is the facts' document");
    const he = await contractRoute(new Request("http://vox.localhost/he/aide/contrat"), { params: Promise.resolve({ locale: "he" }) });
    assert.equal(he.status, 404, "vox has no he → 404");
    setRequestHeaders({ [SITE_HEADER]: "reception" });
    const off = await contractRoute(new Request("http://localhost/fr/aide/contrat"), { params: Promise.resolve({ locale: "fr" }) });
    assert.equal(off.status, 404, "off the vox site → 404");
  }
  console.log("  ✓ OpenAPI: path / method / header / fields / response / limits = the facts; route on vox only, as openapi.json");
}

main().then(
  () => console.log("vox-infotip: all checks passed"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
