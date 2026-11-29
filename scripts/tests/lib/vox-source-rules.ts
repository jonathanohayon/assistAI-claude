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
