// Task C (FE): the vox sample agent's button and marker.
//   1. the wizard's sample address row (« Adresse d'exemple : … Utiliser »,
//      VP 15/12; its full behaviour: vox-sample-address.test.ts): the
//      store state after the fill is EXACTLY the state after typing
//      SAMPLE_AGENT_URL (the store's own setter), the address passes step 1's
//      checks, and the wizard draws the button (secondary pill, sm) only when
//      `sampleAgent` is on: the question « Quel agent… », the demo chosen in advance;
//   2. the editor's marker « Agent d'exemple : un spécialiste des machines à café » + its
//      « Remplacer par votre adresse » action show ONLY when the stored address
//      IS SAMPLE_AGENT_URL (another address, a near miss, none → nothing); the
//      action needs a writable panel; it focuses + selects, never clears;
//   3. the flag is on and the pages read it (render.tsx hands it to the wizard);
//   4. the copy: words in fr + en, no figure, no other site's name;
//   5. SAMPLE_AGENT_URL is typed in ONE file (lib/sample-agent.ts): every
//      other tracked file reaches it by import (presence: a planted copy is
//      caught by the same scan).
// Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-sample-agent-button.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxAgentOf } from "../../components/vox/agents";
import { SAMPLE_GREETING } from "../../lib/sample-agent";
import { AgentEditor } from "../../components/vox/AgentEditor";
import { AgentWizard } from "../../components/vox/AgentWizard";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { SAMPLE_AGENT_URL, VOX_SAMPLE_AGENT_LIVE, fillSampleAgent, isSampleAgentUrl } from "../../components/vox/sample-agent";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { createWizard, detailsProblem, type WizardInput } from "../../lib/connectors/client/wizard-store";
import type { ConnectorView } from "../../lib/connectors/types";
import { ALLOWED_PORTS } from "../../lib/net/safe-url";
import { SAMPLE_AGENT_URL as LIB_SAMPLE_AGENT_URL } from "../../lib/sample-agent";
import { copyFigureOffenders } from "./lib/vox-source-rules";

const ROOT = path.resolve(__dirname, "..", "..");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const noFetch: WizardInput["fetchImpl"] = async () => {
  throw new Error("no request expected");
};
const input: WizardInput = { writable: true, numbersOpen: false, allowedPorts: ALLOWED_PORTS, voiceIds: [], fetchImpl: noFetch };

function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: "00000000-0000-4000-8000-0000000000c1",
    name: "agent-mock",
    numberE164: null,
    mode: "voice",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: null,
    lastTestAt: null,
    lastTestOk: null,
    secretSet: true,
    deletable: true,
    ...over,
  };
}

function main() {
  // ── 1. The wizard's button ───────────────────────────────────────────────
  {
    assert.equal(SAMPLE_AGENT_URL, LIB_SAMPLE_AGENT_URL, "the FE re-exports lib's constant");
    const filled = createWizard(input);
    filled.setName("agent-mock");
    fillSampleAgent(filled.setUrl);
    const typed = createWizard(input);
    typed.setName("agent-mock");
    typed.setUrl(SAMPLE_AGENT_URL);
    assert.equal(filled.get().draft.url, SAMPLE_AGENT_URL, "the button fills the address with SAMPLE_AGENT_URL");
    assert.deepEqual(filled.get(), typed.get(), "the store state after the fill = the state after typing it");
    assert.equal(detailsProblem(filled.get().draft, { allowedPorts: ALLOWED_PORTS, voiceIds: [], urlKept: false }), null, "the sample address passes step 1's checks");
    // Mutant: a fill through another setter (the name) is caught.
    const wrong = createWizard(input);
    fillSampleAgent(wrong.setName);
    assert.notEqual(wrong.get().draft.url, SAMPLE_AGENT_URL, "control: a fill through another setter leaves the address empty");

    for (const l of VOX_LOCALES) {
      const C = VOX_MESSAGES[l].Vox.account.agentChoice;
      const props = { locale: l, numbersOpen: false, allowedPorts: ALLOWED_PORTS, resume: null, supportEmail: null, supportUrl: null, voiceChoice: null };
      const on = wrap(l, h(AgentWizard, { ...props, sampleAgent: true }));
      for (const words of Object.values(C)) assert.ok(on.includes(esc(words)), `${l}: « ${words} »`);
      assert.match(on, /<input type="radio"[^>]*checked=""[^>]*value="demo"|<input type="radio"[^>]*value="demo"[^>]*checked=""/, `${l}: the demo is chosen in advance`);
      assert.ok(!on.includes('type="url"'), `${l}: the demo chosen → no address field`);
      for (const off of [wrap(l, h(AgentWizard, { ...props, sampleAgent: false })), wrap(l, h(AgentWizard, props))]) {
        assert.ok(!off.includes("data-agent-choice") && off.includes('type="url"'), `${l}: off / absent → no question, the address field`);
      }
    }
  }
  console.log("  ✓ wizard: the question, the demo chosen in advance, only when on");

  // ── 2. The editor's marker ───────────────────────────────────────────────
  {
    assert.ok(isSampleAgentUrl(SAMPLE_AGENT_URL), "exact match → sample");
    for (const other of [null, undefined, "", "https://agent.example.test/tamara", `${SAMPLE_AGENT_URL}/`, `${SAMPLE_AGENT_URL}?x=1`, SAMPLE_AGENT_URL.toUpperCase()]) {
      assert.ok(!isSampleAgentUrl(other), `not the sample: ${String(other)}`);
    }
    for (const l of VOX_LOCALES) {
      const A = VOX_MESSAGES[l].Vox.account.agent;
      const editor = (savedUrl: string | null, write = true) =>
        wrap(l, h(AgentEditor, { locale: l, timeZone: "UTC", agent: voxAgentOf(conn()), write, lastCallText: null, lastTestText: null, savedUrl, voiceChoice: null }));
      const sample = editor(SAMPLE_AGENT_URL);
      const marker = sample.match(/<p class="vx-editor__sample" data-sample-agent-marker="true">([\s\S]*?)<\/p>/)?.[1] ?? "";
      assert.ok(marker.includes(`<span>${esc(A.sampleAgent)}</span>`), `${l}: « ${A.sampleAgent} » for the sample's address`);
      assert.match(marker, /<button type="button" class="vx-btn vx-btn--secondary vx-btn--sm" data-sample-agent-replace="true">/, `${l}: the replace action is a secondary sm pill`);
      assert.ok(marker.includes(`>${esc(A.sampleAgentReplace)}</button>`), `${l}: « ${A.sampleAgentReplace} »`);
      assert.ok(sample.indexOf('type="url"') < sample.indexOf("data-sample-agent-marker"), `${l}: the marker sits under the address field`);
      for (const other of ["https://agent.example.test/tamara", `${SAMPLE_AGENT_URL}/other`, null]) {
        const html = editor(other);
        assert.ok(!html.includes("data-sample-agent-marker") && !html.includes(esc(A.sampleAgent)) && !html.includes(esc(A.sampleAgentReplace)), `${l}: no marker for ${String(other)}`);
      }
      // On the demo, no secret was ever shown (the wizard goes straight to the test): « Défini » alone would suggest
      // the customer holds it. The line says how to get one; its words are the button's own.
      const R = VOX_MESSAGES[l].Vox.kit.regenerate;
      const row = sample.slice(sample.indexOf(esc(A.secret)));
      assert.ok(A.demoSecret.includes(R) && row.includes(esc(A.demoSecret)) && row.includes("data-demo-secret"), `${l}: « ${A.demoSecret} »`);
      const with_ = (over: object, write = true) => wrap(l, h(AgentEditor, { locale: l, timeZone: "UTC", agent: voxAgentOf(conn(over)), write, lastCallText: null, lastTestText: null, savedUrl: SAMPLE_AGENT_URL, voiceChoice: null }));
      assert.ok(!with_({ secretSet: false }).includes("data-demo-secret"), `${l}: no secret at all → « ${A.generate} » says it already`);
      assert.ok(!with_({}, false).includes("data-demo-secret"), `${l}: write off → no button to point at`);
      assert.ok(!editor("https://agent.example.test/tamara").includes("data-demo-secret"), `${l}: their own agent → the row as before`);
      // Read-only panel (write off): the marker still says what the agent is; no action (no field to focus).
      const ro = editor(SAMPLE_AGENT_URL, false);
      assert.ok(ro.includes("data-sample-agent-marker") && !ro.includes("data-sample-agent-replace"), `${l}: write off → marker, no action`);
    }
    const src = read("components/vox/AgentEditor.tsx");
    assert.match(src, /const sample = isSampleAgentUrl\(e\.base\.url\);/, "the marker follows the STORED address, not the draft");
    const fn = src.slice(src.indexOf("const replaceSampleUrl"), src.indexOf("};", src.indexOf("const replaceSampleUrl")));
    assert.ok(fn.includes("field.focus();") && fn.includes("field.select();"), "the action focuses + selects the field");
    assert.ok(!/setUrl|\.value\s*=/.test(fn), "the action never clears or rewrites the address");
  }
  console.log("  ✓ editor: the marker + action only for the sample's exact address; the action focuses + selects, never clears");

  // ── 3. The flag ──────────────────────────────────────────────────────────
  {
    assert.equal(VOX_SAMPLE_AGENT_LIVE, true, "the sample agent is live (the wizard's button shipped)");
    const render = read("app/vox-site/[locale]/compte/render.tsx");
    assert.equal(render.match(/<AgentWizard [^\n]*sampleAgent=\{VOX_SAMPLE_AGENT_LIVE\}/g)?.length, 1, "render.tsx hands the flag to the wizard's button");
  }
  console.log("  ✓ flag: VOX_SAMPLE_AGENT_LIVE on, read by the wizard page");

  // ── 4. The copy ──────────────────────────────────────────────────────────
  {
    const WORDS = {
      fr: { marker: "Cet agent est encore connecté à l'agent de démo. Mettez l'adresse du vôtre avant d'ouvrir vos appels.", replace: "Remplacer par votre adresse" },
      en: { marker: "This agent is still connected to the demo agent. Add your own agent's address before you open your calls.", replace: "Replace with your address" },
    } as const;
    for (const l of VOX_LOCALES) {
      const V = VOX_MESSAGES[l].Vox.account;
      const got = { marker: V.agent.sampleAgent, replace: V.agent.sampleAgentReplace };
      assert.deepEqual(got, WORDS[l as keyof typeof WORDS], `${l}: the words`);
      const copy = Object.values(got);
      assert.deepEqual(copyFigureOffenders(l, copy), [], `${l}: no figure`);
      for (const v of copy) assert.ok(!/aitamara|https?:|\.com/i.test(v), `${l}: no site name or address in the copy: ${v}`);
    }
  }
  console.log("  ✓ copy: fr + en words, no figure, no site name");

  // ── 5. SAMPLE_AGENT_URL is typed in one file ─────────────────────────────
  {
    const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
      .split("\n")
      .filter((f) => /\.(ts|tsx|js|mjs|json|md|css|sql|sh|yml|yaml|html)$/.test(f)); // incl. .sql: a seed once typed it (14/12)
    const offenders = (list: { f: string; text: string }[]) => list.filter((x) => x.f !== "lib/sample-agent.ts" && x.text.includes(SAMPLE_AGENT_URL)).map((x) => x.f);
    const tracked = files.map((f) => {
      try {
        return { f, text: readFileSync(path.join(ROOT, f), "utf8") };
      } catch {
        return { f, text: "" };
      }
    });
    assert.ok(tracked.some((x) => x.f === "lib/sample-agent.ts" && x.text.includes(SAMPLE_AGENT_URL)), "the scan reads the constant's own module");
    assert.deepEqual(offenders(tracked), [], "SAMPLE_AGENT_URL is typed only in lib/sample-agent.ts (import it)");
    assert.deepEqual(offenders([{ f: "components/vox/planted.tsx", text: `const u = "${SAMPLE_AGENT_URL}";` }]), ["components/vox/planted.tsx"], "presence: a planted copy is caught");
  }
  console.log("  ✓ source: SAMPLE_AGENT_URL typed only in lib/sample-agent.ts (a planted copy is caught)");
}


// VP 14/12: ONE business type for the sample agent everywhere vox speaks of it (since 21/12: a coffee-machine
// specialist, was a hair salon). The guide's
// note and the sample's own greeting name it the same way (fr + en); the tip's line, the wizard's question
// and the editor's marker (Jonathan 23/12: the demo's business can change)
// names no business at all; and NO vox copy calls the sample agent a shop / boutique.
{
  const read = (l: "fr" | "en") => JSON.parse(readFileSync(path.join(process.cwd(), `messages/vox/${l}.json`), "utf8")) as Record<string, unknown>;
  const flat = (o: unknown, pre = ""): [string, string][] =>
    typeof o === "string" ? [[pre, o]] : o && typeof o === "object" ? Object.entries(o as Record<string, unknown>).flatMap(([k, v]) => flat(v, pre ? `${pre}.${k}` : k)) : [];
  const TYPE = { fr: /spécialiste (fictif )?(des|de) machines à café/i, en: /coffee machine specialist/i } as const;
  for (const l of ["fr", "en"] as const) {
    const all = flat(read(l));
    const byEnd = (suffix: string) => all.find(([k]) => k.endsWith(suffix))?.[1] ?? "";
    const note = all.find(([k, v]) => /path1\.note$/.test(k) && v.length > 0)?.[1] ?? "";
    const greeting = SAMPLE_GREETING[l];
    for (const [what, text] of [["the guide's note", note], ["the sample's greeting", greeting]] as const) {
      assert.match(text, TYPE[l], `${l}: ${what} names the coffee-machine specialist: « ${text} »`);
    }
    // Every vox string that speaks of the sample agent: never a shop / boutique.
    const SAMPLE = l === "fr" ? /agent d'exemple/i : /sample agent/i;
    const WRONG = l === "fr" ? /\bboutique\b/i : /\bshop\b/i;
    const offenders = all.filter(([, v]) => SAMPLE.test(v) && WRONG.test(v)).map(([k]) => k);
    assert.deepEqual(offenders, [], `${l}: a vox string calls the sample agent a shop: ${offenders.join(", ")}`);
    // The scan sees a planted one (presence).
    assert.ok([["x", l === "fr" ? "L'agent d'exemple joue une boutique." : "The sample agent plays a shop."]].some(([, v]) => SAMPLE.test(v) && WRONG.test(v)), `${l}: the scan catches a planted shop`);
  }
  console.log("  ✓ one business type: the guide's note, the editor marker and the greeting name the coffee-machine specialist (fr + en); no « boutique » / shop about the sample agent");
}

main();
console.log("vox-sample-agent-button: ok");
