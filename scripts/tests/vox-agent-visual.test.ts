// The agent page's visual pass (direction C, PR 4):
//   1. a label and its « i » on ONE inline row (LabelTip) for the address,
//      the signing secret and Tamara's role, fr + en; the page's key column
//      wide enough for both from 900 px; write off → no « i » at all;
//   2. the « fixe » / "fixed" tags are the kit's NEUTRAL tag: ink on the
//      inset tint, the row radius, not focusable, no pointer, never the
//      danger colour; the old red rule is gone;
//   3. every page-level panel of the agent page is the kit card (.vx-panel),
//      and no editor rule repaints it;
//   4. the shared account styles: the read-only notes sit on the inset tint
//      with the row radius (no heavy rule), the wizard's stepper has no heavy
//      top rule.
// Each sensor is shown to fail on a mutant. Mock data only (+33 1 99 00
// placeholders, agent.example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-agent-visual.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { voxAgentTips } from "../../app/vox-site/[locale]/compte/agent-tips";
import { AgentEditor } from "../../components/vox/AgentEditor";
import type { VoxAgent } from "../../components/vox/agents";
import { voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { SettingsSection } from "../../components/vox/sections";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { contrast, tokenBlock } from "./lib/vox-source-rules";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))));

// A mock agent: its own placeholder number (+33 1 99 00 range), never a real line.
const AGENT: VoxAgent = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "agent-mock",
  derived: false,
  number: "+33199000001",
  numberLine: "own",
  mainNumber: null,
  state: "online",
  pill: "online",
  setupLine: null,
  resume: false,
  unreachable: false,
  mode: "lead",
  enabled: true,
  secretSet: true,
  deletable: true,
  deleteReleasesNumber: false,
  lastCallAt: null,
  lastTestAt: null,
  lastTestOk: null,
};
const editor = (l: VoxLocale, write: boolean) =>
  wrap(l, h(AgentEditor, { locale: l, timeZone: "Europe/Paris", agent: AGENT, write, lastCallText: null, lastTestText: null, savedUrl: "https://agent.example.test/tamara", voiceChoice: null, tips: voxAgentTips(l) }));

/** One CSS rule's body (the first `sel {` in the sheet). */
const rule = (sheet: string, sel: string): string => {
  const i = sheet.indexOf(`${sel} {`);
  assert.ok(i >= 0, `rule ${sel}`);
  return sheet.slice(i, sheet.indexOf("}", i));
};

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

const TOPICS = ["address", "secret", "role"] as const;
/** Each « i » whose label is not in one LabelTip row with it. */
function tipOffenders(html: string): string[] {
  const out: string[] = [];
  for (const topic of TOPICS) {
    const re = new RegExp(`<span class="vx-labeltip" data-labeltip=""><span class="vx-labeltip__text">(?:(?!</span>).)+</span><span class="vx-infotip"[^>]*data-infotip="${topic}"`);
    if (!re.test(html)) out.push(`${topic}: its « i » is not in one row with its label`);
  }
  return out;
}

// ── 1. label + « i » on one inline row ────────────────────────────────────────
{
  for (const l of VOX_LOCALES) {
    const html = editor(l, true);
    assert.deepEqual(tipOffenders(html), [], `${l}: label + « i » rows`);
    assert.match(html, /<span class="vx-labeltip__text"><label for="[^"]+-url">/, `${l}: the address label inside the row`);
    assert.match(html, /<span class="vx-labeltip__text"><label for="[^"]+-mode">/, `${l}: the role label inside the row`);
    // Mutant: the old markup (label and « i » siblings in the dt) is caught.
    const old = html.replace(/<span class="vx-labeltip" data-labeltip=""><span class="vx-labeltip__text">((?:(?!<\/span>).)+)<\/span>/g, "$1");
    assert.equal(tipOffenders(old).length, TOPICS.length, `${l}: the sensor catches a loose « i »`);
    // Write off: zero controls, so no « i » and no LabelTip wrapper.
    const ro = editor(l, false);
    assert.doesNotMatch(ro, /data-infotip|data-labeltip/, `${l}: write off → no « i »`);
  }
  assert.match(css, /@media \(min-width: 56\.25rem\) \{[^@]*\.vx-editor\[data-agent-page\] \.vx-panel__row \{\s*grid-template-columns: 216px minmax\(0, 1fr\);/, "the agent page's 216 px key column, from 900 px");
  assert.match(editor("fr", true), /^<div class="vx-editor" data-agent-page=""/, "the editor carries the agent-page hook");
  ok("label + « i »: one LabelTip row for address, secret and role (fr + en), none with write off; 216 px key column from 900 px");
}

// ── 2. the « fixe » tag is the kit's neutral tag ─────────────────────────────
{
  for (const l of VOX_LOCALES) {
    const word = voxMessages(l).Vox.settings!.fixed as string;
    assert.doesNotMatch(editor(l, true), /data-fixed/, `${l}: the agent page has no fixed row (they are on « Fonctionnement »)`);
    const html = wrap(l, h(SettingsSection, { locale: l, n: "01", tabl: 1 }));
    const tags = html.match(/<span class="vx-tag" data-fixed-tag="">[^<]*<\/span>/g) ?? [];
    assert.equal(tags.length, 2, `${l}: the holding line and the response limit carry the tag`);
    for (const t of tags) assert.ok(t.endsWith(`>${word}</span>`), `${l}: the tag reads « ${word} »`);
    assert.doesNotMatch(html, /vx-editor__fixed/, `${l}: the old red tag is gone`);
    // Not focusable, not a control.
    for (const t of tags) assert.doesNotMatch(t, /tabindex|<button|<a |role=/i, `${l}: the tag is plain text`);
  }
  const tag = rule(css, "  .vx-tag");
  const neutral = (body: string): string[] => {
    const out: string[] = [];
    if (!/background: var\(--vx-surface-inset\);/.test(body)) out.push("not on the inset tint");
    if (!/color: var\(--vx-on-surface\);/.test(body)) out.push("not ink");
    if (!/border-radius: var\(--vx-radius-row\);/.test(body)) out.push("not the chip radius");
    if (!/cursor: default;/.test(body)) out.push("a pointer");
    if (/--vx-danger|--vx-accent|--vx-signal|box-shadow|border:/.test(body)) out.push("a colour, an edge or a lift");
    return out;
  };
  assert.deepEqual(neutral(tag), [], "the tag is neutral");
  assert.ok(neutral(tag.replace("var(--vx-on-surface)", "var(--vx-danger)")).length > 0, "mutant: a red tag is seen");
  assert.ok(neutral(tag.replace("cursor: default;", "cursor: pointer;")).length > 0, "mutant: a pointer is seen");
  assert.ok(!css.includes(".vx-editor__fixed"), "no rule for the old tag");
  // Ink on the inset tint reads (AA for its small mono text).
  const root = tokenBlock(css, ":root");
  assert.ok(contrast(root["--vx-on-surface"], root["--vx-surface-inset"]) >= 4.5, "ink on the inset tint: AA");
  // Same family as the home's language chips: the same ground, ink and radius.
  const lang = rule(css, ".vx-feat__lang");
  for (const d of ["background: var(--vx-surface-inset);", "color: var(--vx-on-surface);", "border-radius: var(--vx-radius-row);", "cursor: default;"]) assert.ok(lang.includes(d) && tag.includes(d), `tag and language chip share « ${d} »`);
  ok("« fixe » / \"fixed\": the neutral tag (ink on the inset tint, chip radius, no pointer, not focusable), fr + en; red gone; mutants seen");
}

// ── 3. every page-level panel is the kit card ────────────────────────────────
{
  for (const l of VOX_LOCALES) {
    for (const write of [true, false]) {
      const html = editor(l, write);
      const sections = html.match(/<section class="[^"]*"/g) ?? [];
      assert.ok(sections.length >= 1, `${l} write=${write}: a panel`);
      for (const s of sections) assert.match(s, /^<section class="vx-panel(?: [a-z_-]+)?"$/, `${l} write=${write}: ${s} is the kit card`);
    }
  }
  // No editor rule repaints the card (ground, edge, radius or shadow): the kit's .vx-panel carries them.
  const repaint = (sheet: string) => [...sheet.matchAll(/\.vx-editor[^{,]*\.vx-panel \{([^}]*)\}/g)].filter((m) => /background|border|box-shadow/.test(m[1])).map((m) => m[0]);
  assert.deepEqual(repaint(css), [], "no .vx-editor … .vx-panel repaint");
  assert.equal(repaint(`${css}\n.vx-editor .vx-panel { background: var(--vx-surface); }`).length, 1, "mutant: a repaint is seen");
  assert.match(css, /\.vx-panel \{[^}]*border-radius: var\(--vx-radius-card\);[^}]*box-shadow: var\(--vx-shadow-card\);/, "the kit card");
  ok("panels: every <section> of the agent editor is .vx-panel (fr + en, write on / off); no editor rule repaints it");
}

// ── 4. the shared account styles on tokens ───────────────────────────────────
{
  const note = rule(css, "  .vx-account__readonly");
  const noteOffenders = (body: string): string[] => {
    const out: string[] = [];
    // a rule of its own = a border (or a side border), never the radius the kit asks for
    if (/(?:^|[\s;{])border(?:-(?:top|right|bottom|left|block|inline)(?:-[a-z]+)?)?\s*:/.test(body)) out.push("a rule of its own");
    if (!/background: var\(--vx-surface-inset\);/.test(body)) out.push("not the inset tint");
    if (!/border-radius: var\(--vx-radius-row\);/.test(body)) out.push("not the row radius");
    if (!/padding: var\(--vx-space-\d+\) var\(--vx-space-\d+\);/.test(body)) out.push("padding off the space tokens");
    return out;
  };
  assert.deepEqual(noteOffenders(note), [], "the read-only note on tokens");
  assert.ok(noteOffenders(`${note}\n    border-inline-start: var(--vx-border-heavy);`).length > 0, "mutant: the old heavy rule is seen");
  // The editor's read-only note uses the class.
  for (const l of VOX_LOCALES) assert.match(editor(l, false), /<p class="vx-note vx-account__readonly" data-readonly="[^"]*">/, `${l}: the read-only note`);
  const steps = rule(css, "  .vx-wizard__steps");
  assert.doesNotMatch(steps, /border-block-start/, "the stepper has no heavy top rule");
  assert.match(`${steps}\n    border-block-start: var(--vx-border-heavy);`, /border-block-start/, "mutant: a top rule is seen");
  ok("account styles: read-only notes on the inset tint + row radius (no rule), the stepper without its heavy top rule");
}

console.log(`vox-agent-visual: all assertions passed (${passed} groups)`);
