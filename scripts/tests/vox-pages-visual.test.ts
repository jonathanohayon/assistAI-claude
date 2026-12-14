// The remaining pages' visual pass (direction C, PR 5):
//   1. the auth card (sign-in, sign-up, forgotten password, reset,
//      verification) is the kit card: AuthPanel renders .vx-panel, and the
//      page rule (.vx-auth__panel) is layout only (no ground, edge, radius,
//      shadow or edge-to-edge bleed of its own);
//   2. /fonctionnement's settings table: the « fixe » / "fixed" meta is the
//      kit's neutral .vx-tag (fr + en), never the danger colour; the old red
//      .vx-spec__fixed is gone; the tag rule lives in the kit region;
//   3. the agent header's mic hint reads VP's wording (14/12), fr + en; the
//      old wording is gone from the messages;
//   4. the remaining pages carry no heavy « fiche technique » rule on their
//      frames: the spec table, the settings side note, the two roles, the
//      price block, /aide's role cards and contents label, the calls figure
//      frame, no-data note, transcript and the account bar; the cards are on
//      the radius / shadow tokens, the notes on the inset tint + row radius,
//      the period links are pills; no account rule repaints the kit card;
//   5. the calls period pills (VP 14/12): the selected one carries
//      aria-current="page" (one, the current period) and a NON-colour cue
//      (the kit's selected state: an inset ink ring, semibold, a check glyph
//      with empty alt text); every pill keeps the 44 px tap height.
// Each sensor is shown to fail on a mutant. Mock data only; no DB, no network.
// Run with:  npx tsx scripts/tests/vox-pages-visual.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { AuthPanel } from "../../components/vox/AuthPanel";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { SettingsSection } from "../../components/vox/sections";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { item, voxList } from "./lib/call-outcome-render";
import { contrast, tokenBlock } from "./lib/vox-source-rules";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");
const css = read("app/vox-site/vox.css");
const inIntl = (locale: VoxLocale, node: ReactNode) => renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node));

/** Every rule body whose selector is exactly `sel` (bare and inside @media). */
const bodies = (sheet: string, sel: string): string[] => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return [...sheet.matchAll(new RegExp(`(?:^|[}\\n])\\s*${esc} \\{([^}]*)\\}`, "g"))].map((m) => m[1]);
};
/** The first (bare) rule body of `sel`. */
const first = (sheet: string, sel: string): string => {
  const b = bodies(sheet, sel);
  assert.ok(b.length >= 1, `rule ${sel}`);
  return b[0];
};
/** The region ("kit" / "public" / "account") a rule's first occurrence sits in. */
const regionOf = (sheet: string, sel: string): string => {
  const i = sheet.indexOf(`  ${sel} {`);
  assert.ok(i >= 0, `rule ${sel}`);
  const marks = [...sheet.slice(0, i).matchAll(/\[space: ([a-z]+)\]/g)];
  return marks.at(-1)?.[1] ?? "";
};

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

const HEAVY = /--vx-border-heavy\b|--vx-border-heavy-w\b/;
/** A frame drawn by hand: its own ground / edge / radius / shadow, or a bleed past the gutter. */
const ownFrame = (body: string): string[] => {
  const out: string[] = [];
  if (/(?:^|[\s;{])background\s*:/.test(body)) out.push("a ground of its own");
  if (/(?:^|[\s;{])border(?:-[a-z-]+)?\s*:/.test(body)) out.push("an edge of its own");
  if (/border-radius|box-shadow/.test(body)) out.push("a radius / shadow of its own");
  if (/margin-inline:\s*calc\(-1 \* var\(--vx-gutter\)\)|calc\(var\(--vx-gutter\) \* -1\)/.test(body)) out.push("an edge-to-edge bleed");
  return out;
};

// ── 1. the auth card is the kit card ─────────────────────────────────────────
{
  const html = renderToStaticMarkup(h(AuthPanel, { aside: "a" }, "form"));
  assert.match(html, /^<div class="vx-wrap vx-auth"><div class="vx-panel vx-auth__panel" data-auth-card="">form<\/div>/, "AuthPanel renders the kit card");
  // Every auth page reaches the card through AuthPanel (no hand-made panel).
  for (const f of ["app/vox-site/[locale]/auth-render.tsx", "components/vox/StatusPage.tsx"]) {
    assert.doesNotMatch(read(f), /className="[^"]*vx-auth__panel/, `${f}: no hand-made auth panel`);
  }
  const auth = bodies(css, ".vx-auth__panel");
  assert.equal(auth.length, 2, "the auth panel: one bare rule + one from 900 px");
  for (const b of auth) assert.deepEqual(ownFrame(b), [], "the auth panel rule is layout only");
  // Mutants: the old frame is seen.
  assert.ok(ownFrame(`${auth[0]}\n    border-block-start: var(--vx-border-heavy);`).length > 0, "mutant: a heavy top rule is seen");
  assert.ok(ownFrame(`${auth[0]}\n    margin-inline: calc(-1 * var(--vx-gutter));`).length > 0, "mutant: the edge-to-edge bleed is seen");
  assert.ok(ownFrame(`${auth[1]}\n      border: var(--vx-border-field);`).length > 0, "mutant: a field border on the card is seen");
  // The kit card carries the tokens.
  const panel = first(css, ".vx-panel");
  for (const d of ["background: var(--vx-surface-raised);", "border-radius: var(--vx-radius-card);", "box-shadow: var(--vx-shadow-card);"]) assert.ok(panel.includes(d), `the kit card: ${d}`);
  assert.doesNotMatch(panel, /border\s*:/, "the kit card has no border");
  ok("auth card: AuthPanel renders .vx-panel; .vx-auth__panel is layout only (no ground, edge, radius, shadow or bleed); mutants seen");
}

// ── 2. /fonctionnement's « fixe » is the neutral tag ─────────────────────────
{
  assert.match(read("app/vox-site/[locale]/fonctionnement/page.tsx"), /<SettingsSection\b/, "/fonctionnement renders the settings table");
  const tagsOf = (html: string) => html.match(/<span class="vx-tag" data-fixed-tag="">[^<]*<\/span>/g) ?? [];
  for (const l of VOX_LOCALES) {
    const word = VOX_MESSAGES[l].Vox.settings.fixed;
    const html = inIntl(l, h(SettingsSection, { locale: l, n: 1, tabl: 1 }));
    const tags = tagsOf(html);
    assert.equal(tags.length, 2, `${l}: the holding line and the response limit carry the tag`);
    for (const t of tags) assert.ok(t.endsWith(`>${word}</span>`), `${l}: the tag reads « ${word} »`);
    for (const t of tags) assert.doesNotMatch(t, /tabindex|role=/, `${l}: the tag is plain text`);
    assert.doesNotMatch(html, /vx-spec__fixed/, `${l}: the old red meta is gone`);
    // Mutant: the old markup carries no tag.
    const old = html.replace(/<span class="vx-tag" data-fixed-tag="">([^<]*)<\/span>/g, "$1");
    assert.equal(tagsOf(old).length, 0, `${l}: mutant: the old markup is seen`);
  }
  assert.ok(!css.includes(".vx-spec__fixed"), "no rule for the old red meta");
  const tag = first(css, ".vx-tag");
  const neutral = (body: string) => !/--vx-danger|--vx-accent|--vx-signal|box-shadow|border:/.test(body) && body.includes("color: var(--vx-on-surface);") && body.includes("background: var(--vx-surface-inset);");
  assert.ok(neutral(tag), "the tag is neutral");
  assert.equal(neutral(tag.replace("var(--vx-on-surface)", "var(--vx-danger)")), false, "mutant: a red tag is seen");
  assert.equal(bodies(css, ".vx-tag").length, 1, "one tag rule");
  // A public page names it now: the rule lives in the kit region.
  assert.equal(regionOf(css, ".vx-tag"), "kit", "the tag rule is in the kit region");
  const root = tokenBlock(css, ":root");
  assert.ok(contrast(root["--vx-on-surface"], root["--vx-surface-inset"]) >= 4.5, "ink on the inset tint: AA");
  ok("/fonctionnement: « fixe » / \"fixed\" is the neutral .vx-tag (fr + en), no red rule left, the tag in the kit region; mutants seen");
}

// ── 3. the mic hint wording (VP 14/12) ───────────────────────────────────────
{
  const WANT: Record<VoxLocale, string> = {
    fr: "Avec la voix et le style enregistrés, sans passer par le numéro.",
    en: "With the saved voice and style, without going through the number.",
  };
  const OLD = ["Avec la voix et le style enregistrés, sans numéro.", "With the saved voice and style, no number needed."];
  const hintOf = (l: VoxLocale) => (VOX_MESSAGES[l].Vox.account as unknown as { voiceStyle: { mic: { rowHint: string } } }).voiceStyle.mic.rowHint;
  for (const l of VOX_LOCALES) {
    assert.equal(hintOf(l), WANT[l], `${l}: the hint`);
    const file = read(`messages/vox/${l}.json`);
    for (const o of OLD) assert.ok(!file.includes(o), `${l}: the old hint is gone`);
  }
  // Mutant: the old wording is caught by the same comparison.
  assert.notEqual(OLD[0], WANT.fr, "mutant: the old fr hint differs");
  assert.notEqual(OLD[1], WANT.en, "mutant: the old en hint differs");
  ok("mic hint: « sans passer par le numéro » / \"without going through the number\", the old wording gone");
}

// ── 4. no heavy rule on the remaining pages' frames; cards and notes on tokens ─
{
  const FRAMES = [
    ".vx-spec",
    ".vx-settings__side",
    ".vx-mode",
    ".vx-mode--voice",
    ".vx-price",
    ".vx-auth__panel",
    ".vx-acct-fig",
    ".vx-calls__nodata",
    ".vx-calls__transcript",
    ".vx-account__bar",
  ];
  const heavy = (sheet: string) => FRAMES.flatMap((sel) => bodies(sheet, sel).filter((b) => HEAVY.test(b)).map(() => sel));
  assert.deepEqual(heavy(css), [], "no heavy rule on a frame");
  assert.deepEqual(heavy(css.replace("  .vx-account__bar {\n", "  .vx-account__bar {\n    border-block-end: var(--vx-border-heavy);\n")), [".vx-account__bar"], "mutant: a heavy rule is seen");
  assert.doesNotMatch(css, /\[data-ground="accent"\] \.vx-acct-fig/, "no accent variant of the old figure rule");

  // The cards: radius card + shadow card (no literal); none bleeds past the gutter.
  const card = (body: string): string[] => {
    const out: string[] = [];
    if (!body.includes("border-radius: var(--vx-radius-card);")) out.push("not the card radius");
    if (!body.includes("box-shadow: var(--vx-shadow-card);")) out.push("not the card shadow");
    return out;
  };
  for (const sel of [".vx-mode", ".vx-price", ".vx-acct-fig"]) assert.deepEqual(card(first(css, sel)), [], `${sel} is a card`);
  assert.ok(card(first(css, ".vx-price").replace("var(--vx-radius-card)", "24px")).length > 0, "mutant: a literal radius is seen");
  for (const sel of [".vx-price", ".vx-mode--voice"]) {
    for (const b of bodies(css, sel)) assert.doesNotMatch(b, /--vx-gutter\) \* -1|-1 \* var\(--vx-gutter\)/, `${sel}: no edge-to-edge bleed`);
  }
  assert.match(first(css, ".vx-mode--lead"), /background: var\(--vx-surface-raised\);/, "the lead role's card is white");
  assert.match(first(css, ".vx-acct-fig"), /background: var\(--vx-surface-raised\);/, "the figure frame is white");

  // The notes: the inset tint + row radius, no rule.
  const note = (body: string): string[] => {
    const out: string[] = [];
    if (!body.includes("background: var(--vx-surface-inset);")) out.push("not the inset tint");
    if (!body.includes("border-radius: var(--vx-radius-row);")) out.push("not the row radius");
    // a border or a side border is "a rule of its own"; the kit's border-radius is not
    if (/(?:^|[\s;{])border(?!-radius)(?:-[a-z-]+)?\s*:/.test(body)) out.push("a rule of its own");
    return out;
  };
  for (const sel of [".vx-settings__side", ".vx-calls__nodata"]) assert.deepEqual(note(first(css, sel)), [], `${sel} is the inset note`);
  assert.ok(note(`${first(css, ".vx-calls__nodata")}\n    border-inline-start: var(--vx-border-heavy);`).length > 0, "mutant: a side rule is seen");
  const root = tokenBlock(css, ":root");
  assert.ok(contrast(root["--vx-on-surface-muted"], root["--vx-surface-inset"]) >= 4.5, "the muted note text on the inset tint: AA");

  // The period links: pills, with a boundary that reads (≥ 3:1).
  const period = first(css, ".vx-calls__period a");
  assert.match(period, /border-radius: var\(--vx-radius-pill\);/, "the period links are pills");
  assert.match(period, /border: var\(--vx-border-field\);/, "the period links keep the field border");
  assert.ok(contrast(root["--vx-line-strong"], root["--vx-surface-raised"]) >= 3, "the period link's border: ≥ 3:1 on white");

  // No account rule repaints the kit card.
  const repaint = (sheet: string) => [...sheet.matchAll(/\.vx-acct-settings[^{,]*\.vx-panel \{([^}]*)\}/g)].filter((m) => /background|border|box-shadow/.test(m[1])).length;
  assert.equal(repaint(css), 0, "no settings repaint of the kit card");
  assert.equal(repaint(`${css}\n.vx-acct-settings .vx-panel { background: var(--vx-surface-raised); }`), 1, "mutant: a repaint is seen");

  // /aide: the role cards are the kit card; no heavy rule in the page's utilities.
  const help = read("app/vox-site/[locale]/aide/HelpContent.tsx");
  assert.doesNotMatch(help, /--vx-border-heavy-w/, "/aide: no heavy rule");
  assert.match(help, /<li key=\{m\} data-mode=\{m\} className="vx-panel vx:p-6">/, "/aide: each role is the kit card");
  assert.match(`${help} vx:border-t-(length:--vx-border-heavy-w)`, /--vx-border-heavy-w/, "mutant: a heavy utility is seen");
  ok("remaining pages: no heavy rule on the frames; roles / price / figure are cards on tokens; side note + no-data note inset; period pills; /aide roles on the kit card");
}

// ── 5. the calls period pills: selected not by colour alone, 44 px tall ──────
{
  for (const l of VOX_LOCALES) {
    const html = voxList(l, [item()]);
    const nav = html.match(/<nav class="vx-calls__period"[\s\S]*?<\/nav>/)?.[0] ?? "";
    const links = nav.match(/<a [^>]*>/g) ?? [];
    assert.equal(links.length, 3, `${l}: three period pills`);
    const current = links.filter((a) => /aria-current="page"/.test(a));
    assert.equal(current.length, 1, `${l}: exactly one selected pill`);
    assert.match(current[0], /\?jours=30"/, `${l}: the selected pill is the current period (30 days)`);
    // Mutant: no aria on the selected pill → nothing is named selected.
    assert.equal((nav.replace(/ aria-current="page"/g, "").match(/aria-current="page"/g) ?? []).length, 0, `${l}: mutant: a missing aria-current is seen`);
  }
  const on = first(css, '.vx-calls__period a[aria-current="page"]');
  const glyph = first(css, '.vx-calls__period a[aria-current="page"]::before');
  const cues = (sel: string, before: string): string[] => {
    const out: string[] = [];
    if (!/box-shadow: var\(--vx-ring-mark\) var\(--vx-on-signal\);/.test(sel)) out.push("no inset ring");
    if (!/font-weight: var\(--vx-weight-semibold\);/.test(sel)) out.push("no weight");
    if (!/content: "\\2713" \/ "";/.test(before)) out.push("no check glyph (with empty alt text)");
    return out;
  };
  assert.deepEqual(cues(on, glyph), [], "the selected pill: ring + weight + check");
  assert.ok(cues(on.replace(/box-shadow:[^;]*;/, ""), glyph.replace(/content:[^;]*;/, "")).length >= 2, "mutant: a colour-only selected state is seen");
  const root = tokenBlock(css, ":root");
  assert.ok(contrast(root["--vx-on-signal"], root["--vx-signal"]) >= 4.5, "ink on yellow: AA");
  assert.ok(contrast(root["--vx-on-signal"], root["--vx-surface-raised"]) >= 3, "the ink edge on white: ≥ 3:1");
  // 44 px tap height: the kit's hit token, never lowered by the selected state.
  const pill = first(css, ".vx-calls__period a");
  assert.match(pill, /min-height: var\(--vx-hit\);/, "the pill: min-height = the hit token");
  assert.equal(parseFloat(root["--vx-hit"]), 44, "the hit token is 44 px");
  assert.doesNotMatch(on, /min-height|height:|padding-block/, "the selected state keeps the tap height");
  ok("calls period pills: one aria-current=\"page\" (fr + en); selected = ring + semibold + check (not colour alone); 44 px tap height; mutants seen");
}

console.log(`vox-pages-visual: all assertions passed (${passed} groups)`);
