// The vox class spaces: which classes belong to the account space, which to the
// public pages, which to the shared kit, and what vox.css does with them.
// Used by scripts/tests/vox-class-spaces.test.ts. Pure functions over source
// text: every reader takes an `overrides` map (repo path → text) so a test can
// run a mutant without touching a file.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export type Space = "account" | "public" | "kit";
export type Overrides = ReadonlyMap<string, string>;

const ROOT = process.cwd();
const APP = "app/vox-site/[locale]";
const VOX_DIRS = ["components/vox", "app/vox-site"];
export const VOX_CSS = "app/vox-site/vox.css";

const posix = (p: string) => p.split(path.sep).join("/");

export function readSource(rel: string, overrides: Overrides = new Map()): string {
  return overrides.get(rel) ?? readFileSync(path.join(ROOT, rel), "utf8");
}

function walk(rel: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(path.join(ROOT, rel))) {
    const child = `${rel}/${name}`;
    if (statSync(path.join(ROOT, child)).isDirectory()) out.push(...walk(child));
    else if (/\.(tsx|ts)$/.test(name)) out.push(child);
  }
  return out;
}

/** Every vox source file (components/vox/**, app/vox-site/**), repo-relative. */
export function voxSourceFiles(): string[] {
  return VOX_DIRS.flatMap(walk).sort();
}

/** Strips JS comments, keeping strings intact enough for class scanning. */
export function stripJsComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

/** Runtime imports of a file (type-only imports render nothing: skipped). */
export function importsOf(src: string): string[] {
  const code = stripJsComments(src);
  const specs: string[] = [];
  for (const m of code.matchAll(/(?:^|[;\n])\s*(import|export)\s+(type\s+)?([^;"'`]*?)\s*from\s*["']([^"']+)["']/g)) {
    if (m[2]) continue;
    specs.push(m[4]);
  }
  for (const m of code.matchAll(/(?:^|[;\n])\s*import\s*["']([^"']+)["']/g)) specs.push(m[1]);
  for (const m of code.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) specs.push(m[1]);
  return specs;
}

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) base = posix(path.normalize(path.join(path.dirname(from), spec)));
  else return null;
  for (const cand of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
    if (/\.(tsx|ts)$/.test(cand) && existsSync(path.join(ROOT, cand)) && statSync(path.join(ROOT, cand)).isFile()) return cand;
  }
  return null;
}

const isVox = (rel: string) => VOX_DIRS.some((d) => rel.startsWith(`${d}/`));

/** The route files Next renders: pages and the files that wrap them. */
const ROUTE_FILE = /\/(page|layout|template|error|not-found|loading)\.tsx$/;

/** A page's space: under compte/ → account, any other vox page → public. A
 *  wrapper (layout, template, error, not-found, loading) belongs to every
 *  space that has a page under its folder. */
export function entrySpaces(files: string[]): Map<string, Set<"account" | "public">> {
  const pages = files.filter((f) => f.startsWith(`${APP}/`) && f.endsWith("/page.tsx"));
  const pageSpace = (p: string) => (p.startsWith(`${APP}/compte/`) ? "account" : "public");
  const out = new Map<string, Set<"account" | "public">>();
  for (const f of files) {
    if (!f.startsWith(`${APP}/`) || !ROUTE_FILE.test(f)) continue;
    if (f.endsWith("/page.tsx")) {
      out.set(f, new Set([pageSpace(f)]));
      continue;
    }
    const dir = path.posix.dirname(f);
    out.set(f, new Set(pages.filter((p) => p.startsWith(`${dir}/`)).map(pageSpace)));
  }
  return out;
}

/** Each vox file → the spaces whose route files reach it through runtime
 *  imports. Reached from both → kit; from one → that space; from none → absent. */
export function classifyFiles(overrides: Overrides = new Map()): Map<string, Space> {
  const files = voxSourceFiles();
  const reach = new Map<string, Set<"account" | "public">>();
  for (const [entry, spaces] of entrySpaces(files)) {
    for (const space of spaces) {
      const seen = new Set<string>();
      const stack = [entry];
      while (stack.length) {
        const f = stack.pop()!;
        if (seen.has(f)) continue;
        seen.add(f);
        if (!reach.has(f)) reach.set(f, new Set());
        reach.get(f)!.add(space);
        for (const spec of importsOf(readSource(f, overrides))) {
          const to = resolveImport(f, spec);
          if (to && isVox(to) && !seen.has(to)) stack.push(to);
        }
      }
    }
  }
  const out = new Map<string, Space>();
  for (const [f, s] of reach) out.set(f, s.size === 2 ? "kit" : [...s][0]);
  for (const f of UNROUTED_KIT) if (!out.has(f)) out.set(f, "kit");
  for (const f of UNROUTED_ACCOUNT) if (!out.has(f)) out.set(f, "account");
  return out;
}

/** Kit components no route renders yet (reviewed list). They count as kit;
 *  the test fails once a route reaches one (the list must then shrink). */
export const UNROUTED_KIT: readonly string[] = [
  "components/vox/Menu.tsx",
  // J1: the V2 hero stays behind the Hero skin slot (swap back = one line in
  // components/vox/skin/index.ts).
  "components/vox/Hero.tsx",
  // Direction C (14/12): J1's promise hero and its phone scene stay behind
  // the same slot (swap back = the same line).
  "components/vox/PromiseHero.tsx",
  "components/vox/PhoneScene.tsx",
];

/** Account components no route renders yet (reviewed list): they count as
 *  account; the test fails once a route reaches one (the list must then shrink). */
export const UNROUTED_ACCOUNT: readonly string[] = [
  // (B4's MicTest left this list when the agent page mounted it, behind VOX_MIC_TEST.)
  // (M3's EngineSelect left this list when « Voix et style » mounted it, behind VOX_ENGINE_CHOICE.)
  // VP 16/12: « Voix et style » is the ONE voice module now (its own engine row and mic card): EngineSelect and
  // MicTest are no longer mounted (kept: their units, the bundle allowance), back on this list.
  "components/vox/EngineSelect.tsx",
  "components/vox/MicTest.tsx",
];

/** Whether any vox route file reaches `file` through runtime imports. */
export function reachedByRoutes(file: string, overrides: Overrides = new Map()): boolean {
  const files = voxSourceFiles();
  const seen = new Set<string>();
  const stack = [...entrySpaces(files).keys()];
  while (stack.length) {
    const f = stack.pop()!;
    if (f === file) return true;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const spec of importsOf(readSource(f, overrides))) {
      const to = resolveImport(f, spec);
      if (to && isVox(to) && !seen.has(to)) stack.push(to);
    }
  }
  return false;
}

/** The vx-* classes a source file names (vx:* Tailwind utilities are not
 *  vx-* names and are shared by design; --vx-* custom properties are skipped).
 *  A template's literal head counts: `vx-pill--${look}` names vx-pill. */
export function classesOf(src: string): Set<string> {
  const code = stripJsComments(src);
  const out = new Set<string>();
  for (const m of code.matchAll(/(?<![\w$-])vx-[a-z0-9_-]*[a-z0-9_]/g)) out.add(m[0].replace(/-+$/, ""));
  return out;
}

export type ClassSpaces = {
  files: Map<string, Space>;
  /** class → the spaces of the files that name it */
  spaces: Map<string, Set<Space>>;
  /** class → the files that name it */
  users: Map<string, string[]>;
  kit: Set<string>;
};

export function classSpaces(overrides: Overrides = new Map()): ClassSpaces {
  const files = classifyFiles(overrides);
  const spaces = new Map<string, Set<Space>>();
  const users = new Map<string, string[]>();
  for (const [f, space] of files) {
    if (!f.endsWith(".tsx")) continue;
    for (const c of classesOf(readSource(f, overrides))) {
      if (!spaces.has(c)) spaces.set(c, new Set());
      spaces.get(c)!.add(space);
      users.set(c, [...(users.get(c) ?? []), f]);
    }
  }
  const kit = new Set([...spaces].filter(([, s]) => s.has("kit")).map(([c]) => c));
  return { files, spaces, users, kit };
}

/** Classes named by both an account-only file and a public-only file while no
 *  kit file names them: the collision V8 shipped (.vx-settings). */
export function crossSpaceClasses(cs: ClassSpaces): { cls: string; users: string[] }[] {
  return [...cs.spaces]
    .filter(([c, s]) => !cs.kit.has(c) && s.has("account") && s.has("public"))
    .map(([cls]) => ({ cls, users: cs.users.get(cls)! }))
    .sort((a, b) => a.cls.localeCompare(b.cls));
}

// ── vox.css ──────────────────────────────────────────────────────────────────

export type CssRule = {
  selector: string;
  declarations: string;
  /** inside an @media / @container */
  conditional: boolean;
  /** the `[space: …]` region the rule sits in (null before the first marker) */
  region: Space | null;
  line: number;
};

/** Parses vox.css into its style rules. Comments are blanked (offsets kept);
 *  @media / @container are tracked as conditions; @layer is transparent;
 *  @theme / @keyframes / @font-face bodies and nested blocks are skipped.
 *  A comment carrying `[space: account|public|kit]` opens a region. */
export function parseCss(css: string): CssRule[] {
  const markers = [...css.matchAll(/\/\*[^*]*?\[space:\s*(account|public|kit)\]/g)].map((m) => ({ at: m.index!, space: m[1] as Space }));
  const regionAt = (i: number) => markers.filter((m) => m.at < i).at(-1)?.space ?? null;
  const text = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
  type Frame = { kind: "cond" | "group" | "skip" | "rule"; selector?: string; start?: number; line?: number };
  const stack: Frame[] = [];
  const rules: CssRule[] = [];
  let prelude = 0;
  const lineOf = (i: number) => text.slice(0, i).split("\n").length;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === ";" && !stack.some((f) => f.kind === "rule" || f.kind === "skip")) prelude = i + 1;
    if (ch === "{") {
      const head = text.slice(prelude, i).trim();
      const inside = stack.some((f) => f.kind === "rule" || f.kind === "skip");
      let frame: Frame;
      if (inside) frame = { kind: "skip" };
      else if (/^@(media|container)\b/.test(head)) frame = { kind: "cond" };
      else if (/^@(layer|supports)\b/.test(head)) frame = { kind: "group" };
      else if (head.startsWith("@")) frame = { kind: "skip" };
      else frame = { kind: "rule", selector: head.replace(/\s+/g, " "), start: i + 1, line: lineOf(prelude + text.slice(prelude, i).search(/\S/)) };
      stack.push(frame);
      prelude = i + 1;
    } else if (ch === "}") {
      const frame = stack.pop();
      if (frame?.kind === "rule") {
        rules.push({
          selector: frame.selector!,
          declarations: text.slice(frame.start!, i),
          conditional: stack.some((f) => f.kind === "cond"),
          region: regionAt(i),
          line: frame.line!,
        });
      }
      prelude = i + 1;
    }
  }
  if (stack.length) throw new Error(`vox.css: ${stack.length} unclosed block(s)`);
  return rules;
}

/** Declarations as a comparable value: order and whitespace do not matter. */
export const normDecls = (d: string) =>
  d.split(";").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean).sort().join("; ");

const BARE = /^\.(-?[_a-zA-Z][\w-]*)$/;

/** A selector list's bare members: `.vx-foo` alone (no descendant, compound,
 *  pseudo-class or attribute). */
export const bareClasses = (selector: string) =>
  selector.split(",").map((s) => s.trim().match(BARE)?.[1]).filter((c): c is string => !!c);

/** Classes defined by a bare top-level rule more than once, with different
 *  declarations. Same-class rules inside @media / @container and every
 *  compound / state / descendant selector are allowed. */
export function conflictingBareRules(rules: CssRule[]): { cls: string; lines: number[] }[] {
  const seen = new Map<string, { decls: Set<string>; lines: number[] }>();
  for (const r of rules) {
    if (r.conditional) continue;
    for (const c of bareClasses(r.selector)) {
      const e = seen.get(c) ?? { decls: new Set(), lines: [] };
      e.decls.add(normDecls(r.declarations));
      e.lines.push(r.line);
      seen.set(c, e);
    }
  }
  return [...seen].filter(([, e]) => e.decls.size > 1).map(([cls, e]) => ({ cls, lines: e.lines }));
}

/** Rules of an account / public region that select a class the other space
 *  owns alone (account CSS restyling a public page, or the reverse). */
export function regionOffenders(rules: CssRule[], cs: ClassSpaces): { line: number; selector: string; why: string }[] {
  const out: { line: number; selector: string; why: string }[] = [];
  const ownedBy = (c: string): Space | null => {
    if (cs.kit.has(c)) return "kit";
    const s = cs.spaces.get(c);
    return s && s.size === 1 ? [...s][0] : null;
  };
  for (const r of rules) {
    if (r.region !== "account" && r.region !== "public") continue;
    const other = r.region === "account" ? "public" : "account";
    for (const m of r.selector.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) {
      if (ownedBy(m[1]) === other) out.push({ line: r.line, selector: r.selector, why: `.${m[1]} is ${other}-only, in a ${r.region} region` });
    }
  }
  return out;
}
