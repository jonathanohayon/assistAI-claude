// The leads tree's source guards (H), pure over (file, source) pairs so the
// tests can prove each rule on a mutant. The leads tree = app/leads-site/**,
// components/leads/**, messages/leads/**.
//   - imports: nothing under components/ but components/leads (today's UI AND
//     the vox kit), nothing under app/ but app/leads-site, no i18n/, no
//     messages but messages/leads, no "next-intl/server", no next/font
//     (none yet), CSS only `../leads.css` from the leads root layout, and a
//     leads stylesheet @imports nothing but Tailwind;
//   - hex colours only in leads.css;
//   - no physical left/right;
//   - every className token is ld-* or an ld: utility;
//   - the leads copy and code never name the other two sites.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type Src = { file: string; src: string };

export const LEADS_LAYOUT = path.join("app", "leads-site", "[locale]", "layout.tsx");
export const LEADS_DIRS = [path.join("app", "leads-site"), path.join("components", "leads"), path.join("messages", "leads")];

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");

export function leadsSources(root: string): Src[] {
  return LEADS_DIRS.flatMap((d) =>
    readdirSync(path.join(root, d), { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath ?? e.path, e.name)),
  ).map((file) => ({ file, src: readFileSync(file, "utf8") }));
}

function forbiddenTarget(root: string, target: string): boolean {
  const parts = path.relative(root, target).split(path.sep);
  if (parts[0] === "components" && parts[1] !== "leads") return true;
  if (parts[0] === "app" && parts[1] !== "leads-site") return true;
  if (parts[0] === "i18n") return true;
  if (parts[0] === "messages" && parts[1] !== "leads") return true;
  return false;
}

export function leadsImportOffenders(root: string, files: readonly Src[]): string[] {
  const out: string[] = [];
  for (const { file, src: raw } of files) {
    const rel = path.relative(root, file);
    if (!/\.(ts|tsx|css|json)$/.test(file)) {
      out.push(`${rel}: unexpected file type`);
      continue;
    }
    if (file.endsWith(".json")) continue;
    const src = strip(raw);
    if (file.endsWith(".css")) {
      for (const m of src.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)) {
        if (m[1] !== "tailwindcss") out.push(`${rel}: @import ${m[1]}`);
      }
      continue;
    }
    const specs = [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g)].map((m) => m[1]);
    for (const spec of specs) {
      const target = spec.startsWith("@/")
        ? path.join(root, spec.slice(2))
        : spec.startsWith(".")
          ? path.resolve(path.dirname(file), spec)
          : null;
      if (/\.css$/.test(spec) && !(rel === LEADS_LAYOUT && spec === "../leads.css")) out.push(`${rel}: imports css ${spec}`);
      if (/^next\/font\b/.test(spec)) out.push(`${rel}: imports a font ${spec}`);
      if (spec === "next-intl/server") out.push(`${rel}: imports ${spec}`);
      if (target && forbiddenTarget(root, target)) out.push(`${rel}: imports ${spec}`);
    }
  }
  return out;
}

/** Raw hex colours outside leads.css. */
export function leadsHexOffenders(files: readonly Src[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    if (path.basename(file) === "leads.css") continue;
    for (const m of strip(src).matchAll(/#[0-9a-fA-F]{3,8}\b/g)) out.push(`${file}: ${m[0]}`);
  }
  return out;
}

const PHYSICAL: RegExp[] = [
  /\b(?:padding|margin|border|scroll-margin|scroll-padding)-(?:left|right)\b/,
  /(?:^|[\s;{(,])(?:left|right)\s*:/m,
  /\btext-align\s*:\s*(?:left|right)\b/,
  /\bfloat\s*:\s*(?:left|right)\b/,
  /\b(?:margin|padding|border)(?:Left|Right)\b/,
  /\bld:(?:[a-z0-9-]+:)*-?(?:ml|mr|pl|pr|left|right|border-l|border-r|rounded-l|rounded-r|text-left|text-right|float-left|float-right)(?:-|\b)/,
];

export function leadsPhysicalOffenders(files: readonly Src[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    strip(src)
      .split("\n")
      .forEach((line, i) => {
        for (const re of PHYSICAL) if (re.test(line)) out.push(`${file}:${i + 1}: ${line.trim()}`);
      });
  }
  return out;
}

/** className literals: every token is an ld-* class or an ld: utility. */
export function leadsUnscopedClassOffenders(files: readonly Src[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    if (!/\.tsx$/.test(file)) continue;
    for (const m of strip(src).matchAll(/className=["']([^"']*)["']/g)) {
      for (const tok of m[1].split(/\s+/).filter(Boolean)) {
        if (!/^ld-[a-z0-9_-]+$/.test(tok) && !/^ld:/.test(tok)) out.push(`${file}: ${tok}`);
      }
    }
  }
  return out;
}

// The other two sites, by host, id or product name (fr / en / he).
const OTHER_SITES = /aitamara|\bvox\b|vx-|--vx|réception|reception|receptionist|réceptionniste|קבלה/i;

/** Code (comments stripped) and copy of the leads tree that name another site. */
export function leadsNamesOtherSite(files: readonly Src[]): string[] {
  const out: string[] = [];
  for (const { file, src } of files) {
    const body = file.endsWith(".json") ? src : strip(src);
    body.split("\n").forEach((line, i) => {
      if (OTHER_SITES.test(line)) out.push(`${file}:${i + 1}: ${line.trim()}`);
    });
  }
  return out;
}
