// V0: the vox tokens, shell and UI kit (components/vox).
//   - source rules: no hex outside vox.css, no left/right, scoped classes,
//     the import guard, a 12 px floor, the focus ring, Tailwind scoping;
//   - every kit component renders in fr and en from the "Vox" namespace;
//   - the Pill's five looks, any unknown value → "À vérifier";
//   - Switch / Dialog / Menu keyboard basics (markup + the pure key map);
//   - the launch gate on the home copy (no latency figure, no superlative);
//   - each rule is shown to fail on a mutant.
// Mock data only. Run with:  npx tsx scripts/tests/vox-kit.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Band } from "../../components/vox/Band";
import { Button, TextLink } from "../../components/vox/Button";
import { CodeBlock, CodeToken } from "../../components/vox/CodeBlock";
import { CopyField } from "../../components/vox/CopyField";
import { Dialog } from "../../components/vox/Dialog";
import { EmptyState } from "../../components/vox/EmptyState";
import { Field, fieldIds, Input, Select } from "../../components/vox/Field";
import { FigureCaption } from "../../components/vox/FigureCaption";
import { VOX_MESSAGES, voxMessages, voxT } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { Menu } from "../../components/vox/Menu";
import { menuKey } from "../../components/vox/menu-keys";
import { Panel, PanelRow } from "../../components/vox/Panel";
import { Pill, pillLook, PILL_STATES } from "../../components/vox/Pill";
import { SecretField } from "../../components/vox/SecretField";
import { swapLocale, voxHref } from "../../components/vox/routes";
import { SkipLink, VoxFooter, VoxHeader } from "../../components/vox/Shell";
import { SpecTable } from "../../components/vox/SpecTable";
import { Switch } from "../../components/vox/Switch";
import { Toast, ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { voxImportOffenders, voxSources } from "./lib/vox-import-guard";
import { fontSizesPx, hexOffenders, physicalOffenders, RADIUS_STEPS, shapeOffenders, shapeUtilityOffenders, tokenBlock, unscopedClassOffenders } from "./lib/vox-source-rules";

// createElement with children as arguments (its typings want `children` in props).
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;

const ROOT = path.resolve(__dirname, "..", "..");
const CSS_PATH = path.join(ROOT, "app", "vox-site", "vox.css");
const css = readFileSync(CSS_PATH, "utf8");
const sources = voxSources(ROOT);
const at = (rel: string) => path.join(ROOT, rel);

const render = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node));

function flatKeys(o: unknown, prefix = ""): string[] {
  if (typeof o !== "object" || o === null) return [prefix];
  return Object.entries(o).flatMap(([k, v]) => flatKeys(v, prefix ? `${prefix}.${k}` : k));
}
function flatValues(o: unknown): string[] {
  if (typeof o === "string") return [o];
  if (typeof o !== "object" || o === null) return [];
  return Object.values(o).flatMap(flatValues);
}

// ── 1. Source rules ─────────────────────────────────────────────────────────
assert.ok(sources.length >= 20, "the rules see the vox files");
assert.deepEqual(hexOffenders(sources), [], "no hex outside vox.css");
assert.deepEqual(physicalOffenders(sources), [], "no left/right in vox files");
assert.deepEqual(unscopedClassOffenders(sources), [], "every vox class is vx-* or vx:");
assert.deepEqual(voxImportOffenders(ROOT, sources), [], "the import guard");
// Only the vox root layout imports vox.css, and nothing outside the vox tree does.
const importers = sources.filter((s) => /vox\.css["']/.test(s.src)).map((s) => path.relative(ROOT, s.file));
assert.deepEqual(importers, [path.join("app", "vox-site", "[locale]", "layout.tsx")], "vox.css importers");
for (const f of ["app/_root/root-html.tsx", "app/[locale]/layout.tsx", "app/globals.css"]) {
  assert.doesNotMatch(readFileSync(at(f), "utf8"), /vox\.css|components\/vox|Archivo|Plex|--vx-/, `${f} knows nothing of vox`);
}
// Today's message files carry no Vox namespace (it lives in messages/vox).
for (const l of ["fr", "en", "he"]) {
  assert.equal("Vox" in JSON.parse(readFileSync(at(`messages/${l}.json`), "utf8")), false, `messages/${l}.json has no Vox`);
}

// Tailwind scoping (sheet §7.3/§7.4).
assert.match(css, /@import "tailwindcss" prefix\(vx\) source\(none\);/, "prefixed, no automatic sources");
const atSources = [...css.matchAll(/@source\s+"([^"]+)"/g)].map((m) => path.resolve(path.dirname(CSS_PATH), m[1]));
assert.deepEqual(atSources, [at("app/vox-site"), at("components/vox")], "@source = the vox folders only");
assert.match(css, /@theme inline \{\s*--\*: initial;/, "no Tailwind default theme value");
// Tokens: the ROLE colours of the :root sheet, keeping the v1 hex values exactly,
// except the page ground: #f6f6f2 since direction C (13/12; v1 paper is now the inset tint).
const rootSheet = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
const ROLES = ["surface", "surface-raised", "on-surface", "on-surface-muted", "on-surface-disabled", "accent", "on-accent", "on-accent-muted", "inverse", "on-inverse", "signal", "on-signal", "danger", "on-danger", "line-strong", "focus-ring", "focus-outline"];
const roleHex = Object.fromEntries([...rootSheet.matchAll(/--vx-([a-z-]+):\s*(#[0-9a-f]{6});/g)].filter((m) => ROLES.includes(m[1])).map((m) => [m[1], m[2]]));
assert.deepEqual(roleHex, {
  surface: "#f6f6f2",
  "surface-raised": "#ffffff",
  "on-surface": "#0c0f5c",
  "on-surface-muted": "#3a3d8a",
  "on-surface-disabled": "#8c8eb6",
  accent: "#1a1fc2",
  "on-accent": "#ffffff",
  "on-accent-muted": "#d8daff",
  inverse: "#0c0f5c",
  "on-inverse": "#ffffff",
  signal: "#ffd60a",
  "on-signal": "#0c0f5c",
  danger: "#c92f17",
  "on-danger": "#ffffff",
  "line-strong": "#1a1fc2",
  "focus-ring": "#ffd60a",
  "focus-outline": "#0c0f5c",
});
// The colour names of v1 are gone: every use is by role.
assert.doesNotMatch(css, /--vx-(ultramarine|ink|ink-2|paper|white|red|lilac|rule|font-archivo|font-plex-mono)\s*[:)]/, "no colour-named token left");
// One breakpoint: 900 px (56.25rem), nothing else. TWO exceptions. The first (V9): the
// 4-tab account menu becomes a 2×2 grid under 28rem (a 390 px phone wrapped a
// tab); that query may hold the .vx-accnav rule and nothing else. The second (23/12): the
// home page's example questions wrap up to 375 px included (23.499rem), where they left the
// screen; that query may hold the .vx-try__chips .vx-btn rule and nothing else.
const media = [...css.matchAll(/@media\s*\(([^)]*width[^)]*)\)/g)].map((m) => m[1].replace(/\s+/g, ""));
assert.ok(media.length > 0);
for (const m of media) assert.match(m, /^(min-width:56\.25rem|max-width:56\.249rem|max-width:27\.999rem|max-width:23\.499rem)$/, `breakpoint ${m}`);
/** The selectors inside every query of one narrow width. */
const narrowSelectors = (s: string, rem = "27.999") =>
  [...s.matchAll(new RegExp(`@media\\s*\\(max-width:\\s*${rem.replace(".", "\\.")}rem\\)\\s*\\{([\\s\\S]*?)\\n  \\}`, "g"))].flatMap((m) => [...m[1].matchAll(/([^{}]+)\{/g)].map((x) => x[1].trim()));
assert.deepEqual(narrowSelectors(css), [".vx-accnav ul"], "the 28rem query holds the account menu only");
assert.notDeepEqual(
  narrowSelectors(css.replace(".vx-accnav ul {\n      display: grid;", ".vx-accnav ul {\n      display: grid;\n    }\n    .vx-card {\n      padding: 0;")),
  [".vx-accnav ul"],
  "mutant: another rule under 28rem is caught",
);
assert.deepEqual(narrowSelectors(css, "23.499"), [".vx-try__chips .vx-btn"], "the 375 px query holds the example questions only");
assert.deepEqual(
  narrowSelectors(css.replace("white-space: normal;\n      text-align: center;\n    }", "white-space: normal;\n    }\n    .vx-card {\n      padding: 0;\n    }"), "23.499"),
  [".vx-try__chips .vx-btn", ".vx-card"],
  "mutant: another rule up to 375 px is caught",
);
assert.match(css, /--breakpoint-wide: 56\.25rem;/);
// Not a Tailwind default name (sm/md/lg/xl/2xl): today's build scans this repo and
// would emit its own value for a default breakpoint named in vox files.
assert.deepEqual([...css.matchAll(/--breakpoint-([a-z0-9]+)\s*:/g)].map((m) => m[1]), ["wide"]);
// Direction C (VP decision 13/12, Jonathan chose direction C): rounded shapes
// and soft shadows, ONLY through the :root scales. Every border-radius is one
// var(--vx-radius-<step>); every box-shadow is a --vx-shadow-* token, a ring /
// halo prefix + a colour token, the focus ring, or none. No literal anywhere.
const root = tokenBlock(css, ":root");
assert.deepEqual(
  Object.fromEntries(Object.entries(root).filter(([k]) => k.startsWith("--vx-radius"))),
  { "--vx-radius-field": "14px", "--vx-radius-row": "16px", "--vx-radius-card": "24px", "--vx-radius-media": "28px", "--vx-radius-pill": "999px", "--vx-radius-dot": "50%" },
  "the radius scale (14 fields, 16 rows / chips, 24 cards, 28 media, 999 pills, round dots); the square --vx-radius is gone",
);
assert.deepEqual([...RADIUS_STEPS], ["field", "row", "card", "media", "pill", "dot"]);
assert.deepEqual(
  Object.fromEntries(Object.entries(root).filter(([k]) => k.startsWith("--vx-shadow"))),
  {
    "--vx-shadow-rest": "0 6px 16px rgba(12, 15, 92, 0.08)",
    "--vx-shadow-rest-hover": "0 12px 24px rgba(12, 15, 92, 0.12)",
    "--vx-shadow-card": "0 24px 60px rgba(12, 15, 92, 0.1)",
    "--vx-shadow-card-hover": "0 32px 70px rgba(12, 15, 92, 0.16)",
    "--vx-shadow-primary": "0 10px 24px rgba(26, 31, 194, 0.28)",
    "--vx-shadow-primary-hover": "0 16px 32px rgba(26, 31, 194, 0.36)",
    "--vx-shadow-primary-active": "0 6px 14px rgba(26, 31, 194, 0.28)",
    "--vx-shadow-on-accent": "0 10px 24px rgba(12, 15, 92, 0.3)",
    "--vx-shadow-on-accent-hover": "0 16px 32px rgba(12, 15, 92, 0.38)",
    "--vx-shadow-row-hover": "0 10px 24px rgba(12, 15, 92, 0.1)",
    "--vx-shadow-row-on": "0 12px 28px rgba(12, 15, 92, 0.18)",
    "--vx-shadow-field-hover": "0 0 0 4px rgba(26, 31, 194, 0.08)",
  },
  "the shadow scale (soft ink / ultramarine, low alpha)",
);
assert.equal(root["--vx-halo-step"], "0 0 0 4px", "the current step's ring");
assert.ok([...css.matchAll(/border-radius:/g)].length >= 15, "the radius check sees the rules");
assert.ok([...css.matchAll(/box-shadow:/g)].length >= 30, "the shadow check sees the rules");
assert.deepEqual(shapeOffenders(css), [], "radii and shadows only through the scales");
assert.deepEqual(shapeUtilityOffenders(sources), [], "no radius / shadow utility or inline style in vox TSX");
for (const bad of [
  ".a{border-radius:12px}", ".a{border-radius:0}", ".a{border-radius:var(--vx-radius)}", ".a{border-radius:var(--vx-radius-card) var(--vx-radius-row)}",
  ".a{border-start-start-radius:4px}", ".a{box-shadow:0 6px 16px rgba(12,15,92,.08)}", ".a{box-shadow:var(--vx-shadow-card), 0 1px 2px var(--vx-line)}",
  ".a{box-shadow:0 0 0 4px var(--vx-signal)}", ".a{box-shadow:var(--vx-ring-mark) red}", "@media (min-width:56.25rem){.a{border-radius:2rem}}",
]) {
  assert.equal(shapeOffenders(`${css}\n${bad}\n`).length, 1, `shape mutant caught: ${bad}`);
}
for (const ok of [".a{border-radius:var(--vx-radius-media)}", ".a{box-shadow:var(--vx-shadow-rest)}", ".a{box-shadow:var(--vx-ring-mark) var(--vx-line), var(--vx-shadow-rest)}", ".a{box-shadow:none}"]) {
  assert.deepEqual(shapeOffenders(`${css}\n${ok}\n`), [], `shape allowed: ${ok}`);
}
assert.deepEqual(shapeOffenders(":root{--vx-radius-card:24px;--vx-shadow-rest:0 6px 16px rgba(0,0,0,.1)}"), [], "the token block may hold the literals");
for (const bad of [`<p className="vx:rounded-full"/>`, `<p className="vx:wide:shadow-none"/>`, `<p className="vx:rounded-[12px]"/>`, `<p style={{ borderRadius: 8 }}/>`, `<p style={{ boxShadow: "none" }}/>`]) {
  assert.equal(shapeUtilityOffenders([{ file: at("components/vox/X.tsx"), src: bad }]).length, 1, `tsx shape mutant caught: ${bad}`);
}
// the kit's shapes
assert.match(css, /\.vx-btn \{[^}]*border-radius: var\(--vx-radius-pill\);/, "pill buttons");
assert.match(css, /\.vx-input,\s*\.vx-select select \{[^}]*border-radius: var\(--vx-radius-field\);/, "fields 14");
assert.match(css, /\.vx-panel \{[^}]*border-radius: var\(--vx-radius-card\);[^}]*box-shadow: var\(--vx-shadow-card\);/, "the card: 24 + a soft shadow");
assert.doesNotMatch(css.slice(css.indexOf(".vx-panel {"), css.indexOf("}", css.indexOf(".vx-panel {"))), /border(?!-radius)/, "the card has no border (its radius aside)");
assert.match(css, /\.vx-voices__row \{[^}]*border-radius: var\(--vx-radius-row\);/, "choice rows 16");
assert.match(css, /\.vx-switch__track \{[^}]*border-radius: var\(--vx-radius-pill\);/, "pill track");
assert.match(css, /\.vx-switch__track::after \{[^}]*border-radius: var\(--vx-radius-dot\);/, "round knob");
assert.match(css, /\.vx-pill \{[^}]*border-radius: var\(--vx-radius-pill\);/, "a rounded badge");
assert.match(css, /\.vx-pill__dot \{[^}]*border-radius: var\(--vx-radius-dot\);/, "round dot");
// No green anywhere (v1 decision 7): success is ultramarine + a check glyph.
assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ""), /green/i);
assert.match(css, /\.vx-toast--success \{\s*background: var\(--vx-accent\);/, "success = accent (v1 ultramarine)");

// 12 px floor (v1 decision 5), in the stylesheet and in arbitrary utilities.
const sizes = fontSizesPx(css);
// Every size is a --vx-text-* token of the :root sheet (literal sizes are banned outside it, section 7).
assert.ok(sizes.length >= 20, "the floor check sees the sizes");
assert.deepEqual(sizes.filter((s) => s.px < 12), [], "no font size under 12 px");
for (const s of sources) {
  for (const m of s.src.matchAll(/vx:(?:[a-z]+:)*text-\[([\d.]+)(px|rem)\]/g)) {
    assert.ok((m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1])) >= 12, `${s.file}: ${m[0]}`);
  }
}
// 44 px floor for small buttons and every small control (v1 decision 12).
assert.match(css, /--vx-hit: 44px;/);
assert.match(css, /\.vx-btn--sm \{[^}]*min-height: var\(--vx-hit\);/);
for (const sel of [".vx-input,", ".vx-switch {", ".vx-close {", ".vx-menu__item {", ".vx-copy__value {"]) {
  const block = css.slice(css.indexOf(sel), css.indexOf("}", css.indexOf(sel)));
  assert.match(block, /(min-)?height: var\(--vx-hit\)/, `${sel} is 44 px`);
}

// Focus-visible (sheet 1.5): yellow ring + ink ring; yellow outline + ink on dark; ink alone on signal.
assert.match(css, /--vx-focus-w: 3px;/);
assert.match(css, /--vx-focus-offset: 3px;/);
assert.match(css, /:focus-visible \{\s*outline: var\(--vx-focus-w\) solid var\(--vx-focus-outline\);\s*outline-offset: var\(--vx-focus-offset\);\s*box-shadow: 0 0 0 var\(--vx-focus-w\) var\(--vx-focus-ring\);/);
assert.match(css, /\[data-ground="accent"\] :focus-visible,\s*\[data-ground="inverse"\] :focus-visible \{\s*outline-color: var\(--vx-focus-ring\);\s*box-shadow: 0 0 0 var\(--vx-focus-w\) var\(--vx-focus-outline\);/);
assert.match(css, /\[data-ground="signal"\] :focus-visible \{\s*outline-color: var\(--vx-focus-outline\);\s*box-shadow: none;/);
assert.doesNotMatch(css, /outline:\s*(none|0)\b/, "no focus outline removed");
// prefers-reduced-motion: the only motion (smooth scroll) is behind no-preference; no animation in V0.
assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*html \{\s*scroll-behavior: smooth;/);
// The property itself, not `overscroll-behavior` (the InfoTip note keeps its inner scroll from chaining).
assert.equal(css.match(/(?<![-\w])scroll-behavior/g)?.length, 1);
assert.doesNotMatch(css, /@keyframes|animation:|transition:/, "no animation in V0");
// The signal button sits on a dark ground only: the type requires `ground`, and every use passes one.
for (const s of sources) {
  for (const m of s.src.matchAll(/<Button\b[^>]*variant="signal"[^>]*>/g)) assert.match(m[0], /ground="(accent|inverse)"/, `${s.file}: ${m[0]}`);
}
assert.match(css, /\.vx-btn--signal \{\s*background: var\(--vx-signal\);\s*color: var\(--vx-on-signal\);/);
// V6: the danger variant = white on the red token (5.38, an allowed pair of the sheet).
assert.match(css, /\.vx-btn--danger \{\s*background: var\(--vx-danger\);\s*color: var\(--vx-on-danger\);/);
assert.equal(renderToStaticMarkup(h(Button, { variant: "danger" }, "x")), '<button type="button" class="vx-btn vx-btn--danger">x</button>');

// ── 2. Messages: fr + en only, same keys ────────────────────────────────────
// V7: messages/vox/calls holds the customer space's call-log copy (kept out of
// VOX_MESSAGES so it never travels with the public pages); fr + en there too.
assert.deepEqual(readdirSync(at("messages/vox")).sort(), ["calls", "en.json", "fr.json"], "fr + en only");
assert.deepEqual(readdirSync(at("messages/vox/calls")).sort(), ["en.json", "fr.json"], "calls: fr + en only");
assert.deepEqual(flatKeys(VOX_MESSAGES.en).sort(), flatKeys(VOX_MESSAGES.fr).sort(), "fr/en key parity");
for (const l of VOX_LOCALES) for (const v of flatValues(VOX_MESSAGES[l])) assert.ok(v.trim().length > 0, `${l}: empty string`);
// Launch gate: the only durations are the contract's limits; no superlative.
const SUPERLATIVE = /meilleur|le plus|la plus|révolution|ultra|incroyable|parfait|\bbest\b|fastest|(?<!\bat )most |revolution|seamless|cutting-edge|world-class|unmatched/i;
assert.match("The most reliable agent", SUPERLATIVE, "mutant: « the most … » is still caught");
assert.match("Our most natural voice", SUPERLATIVE, "mutant: « our most … » is still caught");
assert.doesNotMatch("for at most 48 hours", SUPERLATIVE, "« at most » is a bound");
// VP 15/12 (accepted): both sides on the REAL copy: VP's « what is kept » sentence passes, « the most … » is caught.
assert.doesNotMatch(VOX_MESSAGES.en.Vox.tryAgent.voice.tip.kept, SUPERLATIVE, "the real « for at most {hours} hours » passes");
assert.match(VOX_MESSAGES.en.Vox.tryAgent.voice.tip.kept.replace("for at most", "with the most secure"), SUPERLATIVE, "mutant on the real sentence: « the most … » is caught");
for (const l of VOX_LOCALES) {
  const all = flatValues(VOX_MESSAGES[l]).join("\n");
  const secs = [...all.matchAll(/\d+(?:[.,]\d+)?\s?s\b/g)].map((m) => m[0].replace(/\s/g, " "));
  assert.deepEqual([...new Set(secs)].sort(), l === "fr" ? ["1,5 s", "2 s", "2,5 s"] : ["1.5 s", "2 s", "2.5 s"], `${l}: limits only`);
  assert.doesNotMatch(all, /\b(ms|millisecond)/i);
  // « at most » is a bound, not a superlative (the limits: "{seconds} s at most", VP's "for at most {hours} hours", #669).
  assert.doesNotMatch(all, SUPERLATIVE, `${l}: no superlative`);
  // The header and footer never name the other two sites (plan rule).
  assert.doesNotMatch(JSON.stringify(VOX_MESSAGES[l].Vox.shell), /aitamara|leads|réception|reception|centre d'appels|call cent/i);
}

// ── 3. Every component renders in fr and en ─────────────────────────────────
const noop = () => {};
const kit = (): ReactNode[] => [
  h(Button, { key: 1 }, "b"),
  h(Button, { key: 2, variant: "secondary", size: "sm" }, "b"),
  h(Button, { key: 3, variant: "ghost", href: "/fr" }, "b"),
  h(Button, { key: "danger", variant: "danger" }, "d"),
  h(Band, { key: 4, ground: "accent" }, h(Button, { variant: "signal", ground: "accent" }, "y")),
  h(TextLink, { key: 5, href: "/fr" }, "l"),
  h(Field, { key: 6, id: "f1", label: "L", help: "H", error: "E" }, h(Input, { mono: true })),
  h(Field, { key: 7, id: "f2", label: "L" }, h(Select, { options: [{ value: "a", label: "A" }] })),
  h(Switch, { key: 8, label: "S" }),
  h(Switch, { key: 9, label: "S", defaultChecked: true }),
  ...[...PILL_STATES, "nope"].map((s) => h(Pill, { key: `p${s}`, state: s })),
  h(Panel, { key: 10, title: "T", meta: "M", actions: "A" }, h(PanelRow, { label: "K", hint: "h" }, "V")),
  h(SpecTable, { key: 11, label: "t", head: { ref: "réf.", key: "k", value: "v", meta: "m" }, rows: [{ ref: "R1", key: "K", value: "V", meta: "fixe", fixed: true }] }),
  h(FigureCaption, { key: 12, label: "fig. 1" }, "cap"),
  h(CodeBlock, { key: 13, label: "req", meta: "POST" }, h(CodeToken, { kind: "string" }, '"x"')),
  h(CopyField, { key: 14, label: "URL", value: "https://agent.example.test/voix" }),
  h(Dialog, { key: 15, open: false, onClose: noop, title: "D", actions: "A" }, "body"),
  h(Menu, { key: 16, label: "Actions", items: [{ id: "a", label: "A", onSelect: noop }] }),
  h(Toast, { key: 17, tone: "success", onDismiss: noop }, "ok"),
  h(Toast, { key: 18, tone: "error" }, "ko"),
  h(Toast, { key: 19, tone: "info" }, "i"),
  h(ToastProvider, { key: 20 }, "x"),
  h(EmptyState, { key: 21, title: "E", action: "a" }, "body"),
  h(SecretField, { key: 22, state: "set", label: "S", onRegenerate: noop }),
  h(SecretField, { key: 23, state: "revealed", label: "S", value: "whsec_mock_0000" }),
];
const K = (l: VoxLocale) => VOX_MESSAGES[l].Vox.kit;
for (const locale of VOX_LOCALES) {
  const html = render(locale, kit());
  assert.doesNotMatch(html, /Vox\.(kit|shell|home)\.|MISSING_MESSAGE/, `${locale}: no missing message`);
  for (const word of [K(locale).copy, K(locale).close, K(locale).dismiss, K(locale).errorTitle, K(locale).switchOn, K(locale).switchOff, K(locale).notifications, K(locale).secretSet, K(locale).regenerate]) {
    assert.ok(html.includes(word), `${locale}: renders "${word}"`);
  }
  for (const look of ["online", "off", "unreachable", "setup_incomplete", "check"] as const) {
    assert.ok(html.includes(K(locale).pill[look]), `${locale}: pill ${look}`);
  }
  const shell = renderToStaticMarkup(
    h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(SkipLink, { locale }), h(VoxHeader, { locale }), h(VoxFooter, { locale, year: 2026 })),
  );
  const S = VOX_MESSAGES[locale].Vox.shell;
  for (const word of [S.skip, S.nav.how, S.nav.pricing, S.nav.help, S.nav.login, S.nav.signup, S.footer.legal, S.footer.privacy, S.footer.terms, "Français", "English", "© 2026 Vox Tamara"]) {
    assert.ok(shell.includes(word.replace(/'/g, "&#x27;")), `${locale}: shell renders "${word}"`);
  }
  assert.match(shell, /<a class="vx-skip" href="#vx-main">/);
  assert.match(shell, new RegExp(`<a class="vx-mark" aria-label="[^"]+" href="/${locale}">Vox Tamara</a>`), "wordmark set in type");
  assert.doesNotMatch(shell, /<img|<svg/, "no logo image in the shell");
  assert.doesNotMatch(shell, /aitamara|leads\.|réception/i, "the shell never names the other sites");
  assert.match(shell, new RegExp(`<a lang="${locale}" hrefLang="${locale}" aria-current="true" href="/${locale}">`), "current language marked");
  assert.equal(voxT(locale)("shell.nav.signup"), S.nav.signup);
}
assert.equal(voxHref("en", "pricing"), "/en/tarifs");
assert.equal(swapLocale("/fr", "en"), "/en");
assert.equal(swapLocale("/vox-site/fr/tarifs", "en"), "/vox-site/en/tarifs");
assert.equal(swapLocale("/en/aide", "fr"), "/fr/aide");
assert.equal(swapLocale("/french", "en"), "/en");
assert.equal(swapLocale(null, "fr"), "/fr");
assert.equal(fieldIds("x", { help: true, error: true }), "x-help x-error");
assert.equal(fieldIds("x", {}), undefined);
const field = render("fr", h(Field, { id: "u", label: "URL", help: "aide", error: "erreur" }, h(Input, { mono: true })));
assert.match(field, /<label class="vx-field__label" for="u">URL<\/label><input dir="ltr" class="vx-input vx-input--mono" id="u" aria-describedby="u-help u-error" aria-invalid="true"\/>/);

// ── 4. Pill: five looks; anything unknown → "À vérifier" ────────────────────
assert.deepEqual([...PILL_STATES], ["online", "off", "unreachable", "setup_incomplete"]);
const typesSrc = readFileSync(at("lib/connectors/types.ts"), "utf8");
const serverStates = [...(typesSrc.match(/export type ConnectorState =([^;]+);/)?.[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
assert.deepEqual([...serverStates].sort(), [...PILL_STATES].sort(), "the pill knows exactly the server states");
for (const s of PILL_STATES) assert.equal(pillLook(s), s);
for (const junk of ["unknown", "", "ONLINE", "Online", " online", "__proto__", "constructor", "toString", null, undefined, 42, {}, ["online"]]) {
  assert.equal(pillLook(junk), "check", `junk ${JSON.stringify(junk)} → check`);
}
const pill = (state: string | null) => render("fr", h(Pill, { state }));
assert.equal(pill("online"), '<span class="vx-pill vx-pill--online" data-state="online"><span class="vx-pill__dot" aria-hidden="true"></span>En ligne</span>');
assert.equal(pill("off"), '<span class="vx-pill vx-pill--off" data-state="off"><span class="vx-pill__dot" aria-hidden="true"></span>Désactivé</span>'); // VP 14/12: the switch's word (« Éteint » retired from vox)
assert.equal(pill("unreachable"), '<span class="vx-pill vx-pill--unreachable" data-state="unreachable"><span class="vx-pill__dot" aria-hidden="true"></span>Agent injoignable</span>');
assert.equal(pill("setup_incomplete"), '<span class="vx-pill vx-pill--setup_incomplete" data-state="setup_incomplete">À terminer</span>');
for (const unknown of ["unknown", "degraded", null]) {
  assert.equal(pill(unknown), '<span class="vx-pill vx-pill--check" data-state="check">À vérifier</span>');
}
assert.match(render("en", h(Pill, { state: "whatever" })), />Check needed<\/span>$/);
assert.match(render("en", h(Pill, { state: "setup_incomplete" })), />Setup needed<\/span>$/);
// Shapes, not colour alone: each look has its own border style or dot.
const block = (sel: string) => css.slice(css.indexOf(`${sel} {`), css.indexOf("}", css.indexOf(`${sel} {`)));
assert.match(block(".vx-pill--online"), /background: var\(--vx-signal\)/);
assert.match(block(".vx-pill--unreachable"), /background: var\(--vx-danger\);[\s\S]*color: var\(--vx-on-danger\)/, "unreachable = solid red + white");
assert.match(block(".vx-pill--off .vx-pill__dot"), /box-shadow: var\(--vx-ring-mark\)/, "off = hollow dot");
assert.match(block(".vx-pill--setup_incomplete"), /border-style: dashed/);
assert.match(block(".vx-pill--check"), /border-style: dotted/);

// ── 5. Keyboard basics ──────────────────────────────────────────────────────
// Switch: a native <button type="button" role="switch">: Space/Enter toggle natively.
const sw = render("fr", [h(Switch, { key: 1, label: "Agent" }), h(Switch, { key: 2, label: "Agent", defaultChecked: true, disabled: true })]);
assert.match(sw, /^<button type="button" role="switch" aria-checked="false" class="vx-switch">/);
assert.match(sw, /<button type="button" role="switch" aria-checked="true" disabled="" class="vx-switch">/);
assert.match(sw, /<span>Agent<\/span><span class="vx-switch__state" aria-hidden="true">Désactivé<\/span>/, "state in words");
// Dialog: native <dialog> + showModal() (Escape, focus trap, inert page, focus return are the browser's).
const dlg = render("en", h(Dialog, { open: false, onClose: noop, title: "Delete" }, "x"));
assert.match(dlg, /^<dialog class="vx-dialog" aria-labelledby="([^"]+)"><div class="vx-dialog__head"><h2 id="\1">Delete<\/h2><button type="button" class="vx-close" aria-label="Close">/);
const dlgSrc = readFileSync(at("components/vox/Dialog.tsx"), "utf8");
assert.match(dlgSrc, /\.showModal\(\)/, "modal via showModal (not show)");
assert.match(dlgSrc, /onClose=\{onClose\}/, "Escape → close event → onClose");
// Menu: trigger markup + the pure key map.
const menu = render("fr", h(Menu, { label: "Actions", items: [{ id: "a", label: "A", onSelect: noop }] }));
assert.match(menu, /<button type="button" class="vx-btn vx-btn--secondary vx-btn--sm" aria-haspopup="menu" aria-expanded="false">Actions<svg/);
assert.deepEqual(menuKey("ArrowDown", -1, 3), { type: "focus", index: 0 }, "closed ↓ opens on the first");
assert.deepEqual(menuKey("Enter", -1, 3), { type: "focus", index: 0 });
assert.deepEqual(menuKey(" ", -1, 3), { type: "focus", index: 0 });
assert.deepEqual(menuKey("ArrowUp", -1, 3), { type: "focus", index: 2 }, "closed ↑ opens on the last");
assert.deepEqual(menuKey("a", -1, 3), { type: "none" });
assert.deepEqual(menuKey("ArrowDown", 2, 3), { type: "focus", index: 0 }, "wraps down");
assert.deepEqual(menuKey("ArrowUp", 0, 3), { type: "focus", index: 2 }, "wraps up");
assert.deepEqual(menuKey("Home", 2, 3), { type: "focus", index: 0 });
assert.deepEqual(menuKey("End", 0, 3), { type: "focus", index: 2 });
assert.deepEqual(menuKey("Escape", 1, 3), { type: "close", restoreFocus: true });
assert.deepEqual(menuKey("Tab", 1, 3), { type: "close", restoreFocus: false });
assert.deepEqual(menuKey("Enter", 1, 3), { type: "activate", index: 1 });
assert.deepEqual(menuKey(" ", 1, 3), { type: "activate", index: 1 });
assert.deepEqual(menuKey("ArrowDown", -1, 0), { type: "none" }, "empty menu");
// CodeBlock / CopyField: the value scrolls inside its own box, keyboard-reachable, LTR.
assert.match(render("fr", h(CodeBlock, { label: "r" }, "x")), /<pre class="vx-code" dir="ltr" tabindex="0" role="region" aria-label="r">/);
assert.match(block(".vx-code"), /white-space: pre;[\s\S]*overflow-x: auto/);
assert.match(render("fr", h(CopyField, { label: "U", value: "v" })), /<output class="vx-copy__value" dir="ltr" tabindex="0"/);

// ── 6. Mutation proofs: each rule fails on a mutant ─────────────────────────
const F = (rel: string, src: string) => [{ file: at(rel), src }];
assert.equal(hexOffenders(F("components/vox/X.tsx", `const c = "#1a1fc2";`)).length, 1, "hex mutant caught");
assert.equal(hexOffenders(F("app/vox-site/vox.css", `a{color:#1a1fc2}`)).length, 0, "vox.css may hold hex");
for (const bad of ["a{padding-left:1px}", "a{margin-right:0}", "a{left:0}", "a{ right: 2px }", "a{text-align:left}", "a{float:right}", "a{border-left:1px solid}", "a{border-top-right-radius:2px}"]) {
  assert.equal(physicalOffenders(F("app/vox-site/vox.css", bad)).length, 1, `physical css mutant ${bad}`);
}
for (const bad of [`<p className="vx:ml-2"/>`, `<p className="vx:wide:pr-4"/>`, `<p className="vx:text-left"/>`, `<p className="vx:left-0"/>`, `<p className="vx:-mr-1"/>`, `<p style={{ marginLeft: 4 }}/>`, `<p style={{ left: 0 }}/>`, `<p className="vx:rounded-l"/>`]) {
  assert.equal(physicalOffenders(F("components/vox/X.tsx", bad)).length, 1, `physical tsx mutant ${bad}`);
}
assert.equal(physicalOffenders(F("app/vox-site/vox.css", ":root{--vx-origin-start: left;} a{inset-inline-start:0;text-align:start}")).length, 0, "logical + the origin value pass");
assert.equal(unscopedClassOffenders(F("components/vox/X.tsx", `<p className="flex vx-ok vx:p-2"/>`)).length, 1, "unprefixed utility caught");
for (const [rel, src] of [
  ["components/vox/X.tsx", `import x from "@/components/marketing/Hero";`],
  ["components/vox/X.tsx", `import x from "../ui/Button";`],
  ["components/vox/X.tsx", `import "../../app/globals.css";`],
  ["components/vox/X.tsx", `import { Inter } from "next/font/google";`],
  ["components/vox/X.tsx", `import { getTranslations } from "next-intl/server";`],
  ["components/vox/X.tsx", `import m from "@/messages/fr.json";`],
  ["components/vox/X.tsx", `import { routing } from "@/i18n/routing";`],
  ["app/vox-site/[locale]/page.tsx", `import L from "../../[locale]/layout";`],
  ["app/vox-site/[locale]/page.tsx", `import "../vox.css";`],
  ["app/vox-site/vox.css", `@import "../globals.css";`],
  // The voice-module exception stays narrow: reception's adapter, any other adapter file, and the Tailwind
  // sub-imports in any OTHER vox sheet are still refused.
  ["components/vox/X.tsx", `import { receptionApply } from "@/components/voice-module-adapters/reception";`],
  ["components/vox/X.tsx", `import x from "@/components/voice-module-adapters/reception-test";`],
  ["app/vox-site/vox.css", `@import "tailwindcss/utilities.css";`],
  ["app/vox-site/voice-module-utilities.vox.css", `@import "tailwindcss/preflight.css";`],
] as const) {
  assert.ok(voxImportOffenders(ROOT, F(rel, src)).length >= 1, `import mutant ${rel}: ${src}`);
}
// Presence of the exception: the shared voice module and the vox-side adapters ARE allowed.
assert.deepEqual(
  voxImportOffenders(ROOT, [
    ...F("components/vox/X.tsx", `import { VoiceModule } from "@/components/voice-module/VoiceModule";\nimport { VoxVoiceSection } from "@/components/voice-module-adapters/VoxVoiceSection";`),
    ...F("app/vox-site/voice-module-utilities.vox.css", `@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities) source(none);`),
  ]),
  [],
  "the voice module, the vox-side adapters and the module's utilities sheet are allowed",
);
assert.deepEqual(
  voxImportOffenders(ROOT, F("app/vox-site/[locale]/layout.tsx", `import "../vox.css";\nimport { Archivo } from "next/font/google";\nimport x from "@/components/vox/Pill";\nimport y from "@/messages/vox/fr.json";\nimport z from "@/lib/connectors/types";`)),
  [],
  "the layout may load vox.css and fonts",
);
assert.equal(fontSizesPx("a{font-size:.7rem}").filter((s) => s.px < 12).length, 1, "11.2 px mutant caught");
assert.equal(fontSizesPx("a{font:500 11px/1 x}").filter((s) => s.px < 12).length, 1, "font shorthand mutant caught");
assert.equal(fontSizesPx("@theme{--text-tiny: clamp(0.6rem, 2vw, 1rem);}").filter((s) => s.px < 12).length, 1, "clamp min mutant caught");
assert.equal(fontSizesPx("@theme{--text-x--line-height: 0.5;}").length, 0, "line-height is not a size");

// Nothing here leaks to the repo: the kit specimen is a local fixture.
assert.equal(existsSync(at("app/vox-site/[locale]/kit")), process.env.VOX_KIT_FIXTURE === "1", "no committed kit route");

console.log("vox-kit: all assertions passed");
