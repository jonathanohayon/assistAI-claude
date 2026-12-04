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
    ...[...src.matchAll(/--text-[a-z0-9-]+(?<!--line-height)(?<!--letter-spacing)\s*:\s*([^;]+)/g)].map((m) => m[1]),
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

/** A claim that the voice ENGINE is chosen per agent (VOX_ENGINE_PER_AGENT is false). */
export function perAgentEngineClaim(v: string): boolean {
  return /(?:moteur|engine)[^.;:]{0,60}(?:par agent|per agent|au choix|agent par agent|agent by agent|chosen per|choisi)|(?:par agent|per agent|agent par agent|agent by agent|au choix)[^.;:]{0,60}(?:moteur|engine)/i.test(v);
}
