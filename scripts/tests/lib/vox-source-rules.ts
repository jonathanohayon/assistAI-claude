// Source rules of the vox tree (app/vox-site, components/vox), pure over
// (file, source) pairs so the tests can prove each rule on a mutant.
import path from "node:path";

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");

/** Raw colour literals outside vox.css (hex only lives in the token file). */
export function hexOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    if (path.basename(file) === "vox.css") continue;
    for (const m of stripComments(src).matchAll(/#[0-9a-fA-F]{3,8}\b/g)) out.push(`${file}: ${m[0]}`);
  }
  return out;
}

// Physical (left/right) CSS, inline styles and Tailwind utilities. The one
// documented exception is the VALUE of --vx-origin-start (transform-origin has
// no logical keyword), which these patterns do not match (they match
// properties, not values).
const PHYSICAL: RegExp[] = [
  /\b(?:padding|margin|border|scroll-margin|scroll-padding)-(?:left|right)\b/,
  /\bborder-(?:top|bottom)-(?:left|right)-radius\b/,
  /(?:^|[\s;{(,])(?:left|right)\s*:/m,
  /\btext-align\s*:\s*(?:left|right)\b/,
  /\bfloat\s*:\s*(?:left|right)\b/,
  /\bclear\s*:\s*(?:left|right)\b/,
  /\b(?:margin|padding|border)(?:Left|Right)\b/,
  /\btextAlign\s*:\s*["'](?:left|right)["']/,
  /\bvx:(?:[a-z0-9-]+:)*-?(?:ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r|rounded-tl|rounded-tr|rounded-bl|rounded-br|text-left|text-right|float-left|float-right|scroll-ml|scroll-mr|scroll-pl|scroll-pr)(?:-|\b)/,
];

export function physicalOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    const lines = stripComments(src).split("\n");
    lines.forEach((line, i) => {
      for (const re of PHYSICAL) if (re.test(line)) out.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}

/** className literals in vox TSX: every token is a vx-* component class or a vx: utility. */
export function unscopedClassOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    if (!/\.tsx$/.test(file)) continue;
    for (const m of stripComments(src).matchAll(/className=["']([^"']*)["']/g)) {
      for (const tok of m[1].split(/\s+/).filter(Boolean)) {
        if (!/^vx-[a-z0-9_-]+$/.test(tok) && !/^vx:/.test(tok)) out.push(`${file}: ${tok}`);
      }
    }
  }
  return out;
}

/** Every font size in a stylesheet, in px (rem = 16 px); clamp() → its minimum. */
export function fontSizesPx(css: string): { decl: string; px: number }[] {
  const toPx = (v: string): number | null => {
    const m = v.trim().match(/^(-?[\d.]+)(rem|px)$/);
    if (!m) return null;
    return m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1]);
  };
  const out: { decl: string; px: number }[] = [];
  const src = stripComments(css);
  const decls = [
    ...[...src.matchAll(/font-size\s*:\s*([^;}]+)/g)].map((m) => m[1]),
    ...[...src.matchAll(/\bfont\s*:\s*(?:\d{3}\s+)?([\d.]+(?:rem|px))/g)].map((m) => m[1]),
    ...[...src.matchAll(/--(?:vx-)?text-[a-z0-9-]+(?<!--line-height)(?<!--letter-spacing)\s*:\s*([^;]+)/g)].map((m) => m[1]),
  ];
  for (const d of decls) {
    const clamp = d.match(/clamp\(\s*([^,]+),/);
    const px = toPx(clamp ? clamp[1] : d.split(/[\s/]/)[0]);
    if (px !== null) out.push({ decl: d.trim(), px });
  }
  return out;
}

// ── V2: the launch gate on the vox copy (gate 5) ─────────────────────────────
// The contract's limits are the ONLY figures the vox copy may hold. Prices,
// counts and numbers (§ n, fig. n, R1…, the agent count) are ICU arguments
// filled from code, so the copy itself carries no other digit.
const LIMITS_BY_LOCALE: Record<string, RegExp> = {
  fr: /(?<![\d,.])(?:1,5|2,5|2)[ \u00a0]s\b/g,
  en: /(?<![\d,.])(?:1\.5|2\.5|2)[ \u00a0]s\b/g,
};
// Names that contain a digit and are not figures.
const DIGIT_NAMES = /\b(?:n8n|HMAC-SHA256|SHA-?256)\b/g;

/** Every figure in a locale's copy that is not one of the contract's limits. */
export function copyFigureOffenders(locale: string, values: readonly string[]): string[] {
  const limits = LIMITS_BY_LOCALE[locale];
  if (!limits) return [`${locale}: unknown locale`];
  const out: string[] = [];
  for (const v of values) {
    const rest = v.replace(/\{[a-zA-Z]+\}/g, "").replace(DIGIT_NAMES, "").replace(limits, "");
    if (/\d/.test(rest)) out.push(`figure: ${v}`);
    if (/%/.test(v)) out.push(`percent: ${v}`);
    if (/\b(?:ms|millisecond|milliseconde|p50|p95|médiane|median|centile|percentile)/i.test(v)) out.push(`measure word: ${v}`);
  }
  return out;
}

/** A price typed into a vox file (the one price source is components/vox/pricing.ts, which types none). */
export function typedPriceOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    const code = stripComments(src);
    for (const m of code.matchAll(/\d+(?:[.,]\d+)?\s?(?:€|₪|EUR\b|ILS\b)|(?:€|₪)\s?\d/g)) out.push(`${file}: ${m[0]}`);
  }
  return out;
}

// ── V2 checkers, shared with V5 (the customer space) ─────────────────────────
/**
 * The holding line presented as a setting (its TEXT is fixed per call
 * language). "a voice engine is configured" (V10: the lead holding line needs
 * one, worker agent.ts:1758 at f347e59) speaks of the ENGINE, not the line.
 */
export const EDITABLE_HOLD = /modifiable|réglable|personnalis|votre texte|your text|editable|adjustable|changeable|customi[sz]|(?<!moteur de voix est |voice engine is )configur/i;

/**
 * M3 (VOX_ENGINE_CHOICE, components/vox/contract-facts.ts voxEnginePerAgent):
 * the messages shown ONLY with the switch on (the per-agent engine copy) and
 * their « one engine per account » twins shown ONLY with it off. Paths from
 * the messages root. Flipped together: with the switch off no OTHER message
 * may claim a per-agent engine (perAgentEngineClaim); the pages render the ON
 * keys only when on and the OFF keys only when off (vox-pages / vox-account).
 */
export const ENGINE_CHOICE_ON_KEYS = ["Vox.settings.engineNoteChoice", "Vox.account.wizard.details.voiceHelpChoice"] as const;
export const ENGINE_CHOICE_OFF_KEYS = ["Vox.settings.engineNote", "Vox.account.wizard.details.voiceHelp"] as const;

/** A deep copy of `messages` (rooted at `root`, e.g. "Vox.account") without the switch-on keys. */
export function withoutEngineChoiceOnKeys<T>(messages: T, root = ""): T {
  const copy = JSON.parse(JSON.stringify(messages)) as Record<string, unknown>;
  for (const full of ENGINE_CHOICE_ON_KEYS) {
    if (root && !full.startsWith(`${root}.`)) continue;
    const parts = (root ? full.slice(root.length + 1) : full).split(".");
    let o: Record<string, unknown> | undefined = copy;
    for (const k of parts.slice(0, -1)) o = o && typeof o[k] === "object" ? (o[k] as Record<string, unknown>) : undefined;
    if (o) delete o[parts[parts.length - 1]];
  }
  return copy as T;
}

/** A claim that the voice ENGINE is chosen per agent (allowed only in ENGINE_CHOICE_ON_KEYS, shown with the switch on). */
export function perAgentEngineClaim(v: string): boolean {
  return /(?:moteur|engine)[^.;:]{0,60}(?:par agent|per agent|au choix|agent par agent|agent by agent|chosen per|choisi)|(?:par agent|per agent|agent par agent|agent by agent|au choix)[^.;:]{0,60}(?:moteur|engine)/i.test(v);
}

// ── F: the token-driven theme ─────────────────────────────────────────────────
// vox.css holds its visual values in TOKEN BLOCKS only: `:root {…}` (and its
// `:root:dir(rtl)` / breakpoint `:root` variants), `:root[data-vx-theme=…]`
// and the `@theme` mirror. Everywhere else, a declaration of a VISUAL property
// may only use var(), calc() over var() and unitless factors, 0 and keywords.
//   visual = font, font-size, font-weight, font-stretch, line-height,
//            letter-spacing, border / border-* (except -radius, already
//            token-tested, -collapse and -style), outline / outline-*,
//            box-shadow, text-decoration-thickness, text-underline-offset,
//            and every colour property (color, background(-color), fill,
//            stroke, accent-color, caret-color, text-decoration-color);
//            a custom property set outside the token blocks may only hold
//            var() references (the grounds' role pairs).
//   allowed literals (LAYOUT, not theme): spacing, sizes and positions
//            (padding, margin, gap, inset*, width/height/min-/max-,
//            inline-size/block-size, grid-*, flex), the 900 px breakpoint,
//            transform, tab-size, z-index.
const TOKEN_BLOCK = /^(?::root\b|@theme\b)/;
const VISUAL_PROP =
  /^(?:font|font-size|font-weight|font-stretch|line-height|letter-spacing|border(?:-(?:block|inline)(?:-(?:start|end))?)?(?:-width)?|border-(?:top|bottom)(?:-width)?|outline(?:-width|-offset)?|box-shadow|text-decoration-thickness|text-underline-offset)$/;
const COLOUR_PROP = /^(?:color|background|background-color|fill|stroke|accent-color|caret-color|text-decoration-color|outline-color|border(?:-[a-z-]+)?-color)$/;

/** The CSS outside the token blocks (comments stripped). */
export function outsideTokenBlocks(css: string): string {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let out = "";
  let i = 0;
  while (i < src.length) {
    const open = src.indexOf("{", i);
    if (open < 0) {
      out += src.slice(i);
      break;
    }
    const prelude = src.slice(Math.max(src.lastIndexOf("}", open), src.lastIndexOf(";", open), i - 1) + 1, open).trim();
    if (TOKEN_BLOCK.test(prelude)) {
      // skip the whole block (nested braces included)
      let depth = 1;
      let j = open + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      out += src.slice(i, open - prelude.length) + "{}";
      i = j;
    } else {
      out += src.slice(i, open + 1);
      i = open + 1;
    }
  }
  return out;
}

const stripVars = (v: string) => {
  let prev;
  do {
    prev = v;
    v = v.replace(/var\([^()]*(?:\([^()]*\)[^()]*)*\)/g, " ");
  } while (v !== prev);
  return v;
};

/** Literal visual values (type, rules, rings, focus, colours) outside the token blocks. */
export function literalVisualOffenders(css: string): string[] {
  const out: string[] = [];
  for (const m of outsideTokenBlocks(css).matchAll(/(?:^|[;{\s])(--[a-z0-9-]+|[a-z-]+)\s*:\s*([^;{}]+)(?=;|})/g)) {
    const [prop, raw] = [m[1], m[2].trim()];
    const decl = `${prop}: ${raw}`;
    if (prop.startsWith("--")) {
      if (stripVars(raw).trim() !== "") out.push(decl);
      continue;
    }
    if (COLOUR_PROP.test(prop)) {
      const rest = stripVars(raw).trim().toLowerCase();
      if (rest !== "" && !/^(?:transparent|inherit|none|currentcolor|initial|unset)$/.test(rest)) out.push(decl);
      continue;
    }
    if (!VISUAL_PROP.test(prop)) continue;
    const rest = stripVars(raw);
    // numbers left once the var() references are gone: 0 is fine; inside a
    // calc() a unitless factor is fine; anything else is a literal.
    const inCalc = (at: number) => {
      const before = rest.slice(0, at);
      return before.lastIndexOf("calc(") > before.lastIndexOf(")");
    };
    for (const n of rest.matchAll(/-?(?:\d*\.)?\d+([a-z%]*)/gi)) {
      const unit = n[1];
      if (Number(n[0].replace(unit, "")) === 0 && unit === "") continue;
      if (unit === "" && inCalc(n.index ?? 0)) continue;
      out.push(decl);
      break;
    }
    if (/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|color-mix)\(/i.test(rest)) out.push(decl);
  }
  return [...new Set(out)];
}

/** vx: utilities with an arbitrary VISUAL value ([…] or (…)), or any arbitrary px value. */
export function arbitraryVisualOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  const VISUAL = /^(?:text|leading|tracking|font|border(?:-[xytblrse])?|outline|outline-offset|ring|ring-offset|shadow|inset-shadow|decoration|underline-offset|bg|fill|stroke|accent|caret|rounded(?:-[a-z]+)?)-/;
  for (const { file, src } of files) {
    if (!/\.tsx?$/.test(file)) continue;
    for (const m of stripComments(src).matchAll(/\bvx:((?:[a-z0-9-]+:)*)(-?[a-z][a-z0-9-]*-)(\[[^\]]*\]|\([^)]*\))/g)) {
      const [util, value] = [m[2], m[3]];
      const tokenRef = /^\((?:[a-z-]+:)?--vx-[a-z0-9-]+\)$/.test(value);
      if (/\d(?:\.\d+)?px\b/.test(value)) out.push(`${file}: ${m[0]}`);
      else if (VISUAL.test(util) && !tokenRef) out.push(`${file}: ${m[0]}`);
    }
  }
  return out;
}

/** Contrast ratio (WCAG 2) of two #rrggbb colours, or an rgba() over an opaque one. */
export function contrast(fg: string, bg: string): number {
  const rgb = (c: string, under?: number[]): number[] => {
    const hex = c.match(/^#([0-9a-f]{6})$/i);
    if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
    const m = c.match(/^rgba?\(([^)]+)\)$/);
    if (!m) throw new Error(`colour ${c}`);
    const [r, g, b, a = 1] = m[1].split(",").map(Number);
    const base = under ?? [255, 255, 255];
    return [r, g, b].map((v, i) => v * a + base[i] * (1 - a));
  };
  const lum = (p: number[]) => {
    const [r, g, b] = p.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const B = rgb(bg);
  const [l1, l2] = [lum(rgb(fg, B)), lum(B)];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/** The `--vx-*: value` declarations of the first block whose selector is exactly `sel`. */
export function tokenBlock(css: string, sel: string): Record<string, string> {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const at = src.indexOf(`${sel} {`);
  if (at < 0) return {};
  const body = src.slice(at + sel.length + 2, src.indexOf("}", at));
  return Object.fromEntries([...body.matchAll(/(--vx-[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

// ── Direction C (VP decision 13/12, Jonathan chose direction C) ──────────────
// Every border-radius and box-shadow of the vox CSS goes through the :root
// scales: a radius is ONE var(--vx-radius-<step>); a shadow is `none`, or
// layers that are each a var(--vx-shadow-*), a ring / halo prefix completed
// by a colour token (`var(--vx-ring-mark) var(--vx-accent)`), or the focus
// ring (`0 0 0 var(--vx-focus-w) var(--vx-focus-ring|outline)`). No literal.
export const RADIUS_STEPS = ["field", "row", "card", "media", "pill", "dot"] as const;
const RADIUS_OK = new RegExp(`^var\\(--vx-radius-(?:${RADIUS_STEPS.join("|")})\\)$`);
const SHADOW_LAYER_OK = [
  /^none$/,
  /^var\(--vx-shadow-[a-z0-9-]+\)$/,
  /^var\(--vx-(?:ring|halo)-[a-z0-9-]+\) var\(--vx-[a-z0-9-]+\)$/,
  /^0 0 0 var\(--vx-focus-w\) var\(--vx-focus-(?:ring|outline)\)$/,
];

/** border-radius / box-shadow declarations (outside the token blocks) that bypass the scales. */
export function shapeOffenders(css: string): string[] {
  const out: string[] = [];
  for (const m of outsideTokenBlocks(css).matchAll(/(?:^|[;{\s])(border(?:-[a-z-]+)?-radius|box-shadow)\s*:\s*([^;{}]+)(?=;|})/g)) {
    const [prop, raw] = [m[1], m[2].trim().replace(/\s+/g, " ")];
    if (prop === "box-shadow") {
      if (!raw.split(/\s*,\s*/).every((layer) => SHADOW_LAYER_OK.some((re) => re.test(layer)))) out.push(`${prop}: ${raw}`);
    } else if (!RADIUS_OK.test(raw)) {
      out.push(`${prop}: ${raw}`);
    }
  }
  return out;
}

/** vx: Tailwind utilities or inline styles that set a radius or a shadow in vox TSX (static ones like rounded-full included). */
export function shapeUtilityOffenders(files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    if (!/\.tsx?$/.test(file)) continue;
    const code = stripComments(src);
    for (const m of code.matchAll(/\bvx:(?:[a-z0-9-]+:)*(?:rounded|shadow|inset-shadow|ring|drop-shadow)(?:-[^\s"'`]*)?(?=[\s"'`]|$)/g)) out.push(`${file}: ${m[0]}`);
    for (const m of code.matchAll(/\b(?:borderRadius|boxShadow|border[A-Z][a-zA-Z]*Radius)\s*:/g)) out.push(`${file}: ${m[0]}`);
  }
  return out;
}
