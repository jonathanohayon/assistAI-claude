// The vox support address is a SERVER env (VOX_SUPPORT_EMAIL), read by ONE
// reader (lib/vox-support-email.ts) and handed down by the server pages.
//   - the reader: unset / empty / whitespace / invalid → null; one plain
//     address → itself, trimmed; invalid → one masked warning per value;
//   - the client graph ("use client" files under components/vox and
//     app/vox-site, and everything they import at runtime) never reaches the
//     reader and never names the env;
//   - the five server places read the reader (the page renders themselves are
//     proven in vox-pages, vox-billing and vox-wizard);
//   - no address literal in vox code; no NEXT_PUBLIC_ variant anywhere;
//   - each rule fails on a mutant.
// Mock data only. Run with:
//   npx tsx scripts/tests/vox-support-email.test.ts
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { importsOf, stripJsComments, voxSourceFiles } from "./lib/vox-class-spaces";
import { maskSupportValue, voxSupportEmail } from "../../lib/vox-support-email";

const ROOT = path.resolve(__dirname, "..", "..");
const READER = "lib/vox-support-email.ts";
const MAIL = "support@example.com";
type Overrides = ReadonlyMap<string, string>;
const read = (rel: string, o: Overrides = new Map()) => o.get(rel) ?? readFileSync(path.join(ROOT, rel), "utf8");

// ── 1. The reader ────────────────────────────────────────────────────────────
type Reader = (env: Record<string, string | undefined>) => string | null;
const INVALID = [
  "",
  " ",
  "\t\n",
  "support",
  "support@",
  "@example.com",
  "support@example",
  "support@@example.com",
  "a@b@example.com",
  "support@example.com, other@example.com",
  "support@example.com other@example.com",
  "support@example.com;other@example.com",
  "Support <support@example.com>",
  "<support@example.com>",
  "mailto:support@example.com",
  "sup port@example.com",
  "support@exa mple.com",
  "support@example.c",
  '"support"@example.com',
];
const VALID: [string, string][] = [
  [MAIL, MAIL],
  [`  ${MAIL}\n`, MAIL],
  ["first.last+vox@mail.example.co.uk", "first.last+vox@mail.example.co.uk"],
];
function readerOffenders(reader: Reader): string[] {
  const out: string[] = [];
  if (reader({}) !== null) out.push("unset → not null");
  for (const v of INVALID) if (reader({ VOX_SUPPORT_EMAIL: v }) !== null) out.push(`${JSON.stringify(v)} → not null`);
  for (const [v, want] of VALID) if (reader({ VOX_SUPPORT_EMAIL: v }) !== want) out.push(`${JSON.stringify(v)} → not ${want}`);
  return out;
}
const warnings: string[] = [];
const realWarn = console.warn;
console.warn = (...a: unknown[]) => void warnings.push(a.join(" "));
try {
  assert.deepEqual(readerOffenders(voxSupportEmail), [], "the reader");
  // One warning per distinct invalid value (blank is "unset": none), the value masked.
  const before = warnings.length;
  voxSupportEmail({ VOX_SUPPORT_EMAIL: "Support <support@example.com>" });
  assert.equal(warnings.length, before, "an invalid value already seen → no second warning");
  voxSupportEmail({ VOX_SUPPORT_EMAIL: "never.seen@example" });
  voxSupportEmail({ VOX_SUPPORT_EMAIL: "never.seen@example" });
  assert.equal(warnings.length, before + 1, "a new invalid value → ONE warning");
  for (const w of warnings) {
    assert.match(w, /^\[vox\] VOX_SUPPORT_EMAIL=.… \(\d+ chars\) is not one plain address/, `the warning: ${w}`);
    assert.doesNotMatch(w, /@[A-Za-z]|[A-Za-z]@/, `the warning never prints an address: ${w}`);
    for (const v of INVALID.filter((x) => x.includes("@"))) assert.ok(!w.includes(v.trim()), `the warning never prints the value: ${w}`);
  }
  assert.equal(warnings.length, INVALID.filter((v) => v.trim() !== "").length + 1, "every non-blank invalid value warned once; blank values never");
  assert.equal(maskSupportValue("support@example.com"), "s… (19 chars)");
  // process.env is the default.
  const saved = process.env.VOX_SUPPORT_EMAIL;
  process.env.VOX_SUPPORT_EMAIL = ` ${MAIL} `;
  assert.equal(voxSupportEmail(), MAIL, "process.env by default");
  delete process.env.VOX_SUPPORT_EMAIL;
  assert.equal(voxSupportEmail(), null);
  if (saved !== undefined) process.env.VOX_SUPPORT_EMAIL = saved;
} finally {
  console.warn = realWarn;
}
// Mutant: a reader that accepts an invalid value.
const lax: Reader = (env) => env.VOX_SUPPORT_EMAIL?.trim() || null;
const looseRegex: Reader = (env) => {
  const v = (env.VOX_SUPPORT_EMAIL ?? "").trim();
  return /^\S+@\S+\.\S+$/.test(v) ? v : null;
};
const untrimmed: Reader = (env) => {
  const v = env.VOX_SUPPORT_EMAIL ?? "";
  return voxSupportEmail({ VOX_SUPPORT_EMAIL: v }) ? v : null;
};
for (const [name, m] of [["any non-blank value", lax], ["a loose regex", looseRegex], ["no trim", untrimmed]] as const) {
  const quiet = console.warn;
  console.warn = () => {};
  try {
    assert.ok(readerOffenders(m).length > 0, `reader mutant caught: ${name}`);
  } finally {
    console.warn = quiet;
  }
}
console.log("  ✓ reader: unset / blank / invalid → null, one plain address → itself trimmed; one masked warning; mutants caught");

// ── 2. The client graph never reaches the reader nor names the env ──────────
function resolve(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = spec.slice(2);
  else if (spec.startsWith(".")) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  for (const cand of [base, `${base}.tsx`, `${base}.ts`, `${base}/index.tsx`, `${base}/index.ts`]) {
    if (/\.(tsx?|mjs|js)$/.test(cand) && existsSync(path.join(ROOT, cand)) && statSync(path.join(ROOT, cand)).isFile()) return cand;
  }
  return null;
}
const isClient = (src: string) => /^\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*\s*["']use client["']/.test(src);
const ENV_READ = /\bVOX_SUPPORT_EMAIL\b/;
function clientGraphOffenders(o: Overrides = new Map(), extraFiles: string[] = []): string[] {
  const entries = [...voxSourceFiles(), ...extraFiles].filter((f) => isClient(read(f, o)));
  assert.ok(entries.length >= 10, "the guard sees the vox client files");
  const out: string[] = [];
  const seen = new Set<string>();
  const queue = entries.map((f) => [f, f] as const);
  while (queue.length) {
    const [file, from] = queue.shift()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file === READER) {
      out.push(`${from} → reaches ${READER}`);
      continue;
    }
    const src = read(file, o);
    if (ENV_READ.test(stripJsComments(src))) out.push(`${file} (client graph of ${from}) names VOX_SUPPORT_EMAIL`);
    for (const spec of importsOf(src)) {
      const t = resolve(file, spec);
      if (t) queue.push([t, from]);
    }
  }
  return out;
}
assert.deepEqual(clientGraphOffenders(), [], "no client module reaches the reader or names the env");
{
  // Mutant: a client file imports the reader (directly, then through a shared helper).
  const claim = "components/vox/ClaimNotice.tsx";
  const direct = new Map([[claim, read(claim).replace(/("use client";\n)/, `$1import { voxSupportEmail } from "@/lib/vox-support-email";\n`)]]);
  assert.ok(clientGraphOffenders(direct).some((x) => x.includes(READER)), "client import mutant caught (direct)");
  const helper = "components/vox/support.ts";
  const indirect = new Map([[helper, `import { voxSupportEmail } from "../../lib/vox-support-email";\n${read(helper)}`]]);
  assert.ok(clientGraphOffenders(indirect).some((x) => x.includes(READER)), "client import mutant caught (through support.ts)");
  // Mutant: a client file reads the env itself.
  const envRead = new Map([[claim, `${read(claim)}\nexport const leak = process.env.VOX_SUPPORT_EMAIL;\n`]]);
  assert.ok(clientGraphOffenders(envRead).some((x) => x.includes("names VOX_SUPPORT_EMAIL")), "client env read mutant caught");
  // A type-only import renders nothing: not an offender.
  const typeOnly = new Map([[claim, read(claim).replace(/("use client";\n)/, `$1import type { voxSupportEmail } from "@/lib/vox-support-email";\n`)]]);
  assert.deepEqual(clientGraphOffenders(typeOnly), [], "a type-only import is not a runtime import");
}
console.log("  ✓ client graph: no \"use client\" vox file (nor anything it imports) reaches the reader or names the env; mutants caught");

// ── 3. The five server places read the reader; no constant anywhere ─────────
const PLACES: [string, RegExp][] = [
  ["app/vox-site/[locale]/tarifs/page.tsx", /<PricingSection [^>]*supportEmail=\{voxSupportEmail\(\)\}/],
  ["app/vox-site/[locale]/aide/page.tsx", /<HelpContent [^>]*supportEmail=\{voxSupportEmail\(\)\}/],
  ["app/vox-site/[locale]/aide/demarrer/page.tsx", /<StartAskUs [^>]*email=\{voxSupportEmail\(\)\}/],
  ["app/vox-site/[locale]/compte/render.tsx", /<AgentWizard [^>]*supportEmail=\{voxSupportEmail\(deps\.env\)\}/],
  ["app/vox-site/[locale]/compte/billing-source.ts", /supportEmail: deps\.supportEmail === undefined \? voxSupportEmail\(deps\.env\) : deps\.supportEmail/],
];
function placeOffenders(o: Overrides = new Map()): string[] {
  const out: string[] = [];
  for (const [f, re] of PLACES) {
    const src = stripJsComments(read(f, o));
    if (!re.test(src)) out.push(`${f}: does not hand down voxSupportEmail(...)`);
    if (!/import \{ voxSupportEmail \} from "@\/lib\/vox-support-email";/.test(src)) out.push(`${f}: does not import the reader`);
  }
  // The constant is gone: no vox file names VOX_SUPPORT_EMAIL in code (comments may).
  for (const f of voxSourceFiles()) if (ENV_READ.test(stripJsComments(read(f, o)))) out.push(`${f}: names VOX_SUPPORT_EMAIL in code (the reader is the one place)`);
  return out;
}
assert.deepEqual(placeOffenders(), [], "the five places");
{
  // Mutant: a page reading a constant again.
  const tarifs = "app/vox-site/[locale]/tarifs/page.tsx";
  const support = "components/vox/support.ts";
  const m = new Map([
    [support, `export const VOX_SUPPORT_EMAIL: string | null = null;\n${read(support)}`],
    [tarifs, read(tarifs).replace("supportEmail={voxSupportEmail()}", "supportEmail={VOX_SUPPORT_EMAIL}")],
  ]);
  const off = placeOffenders(m);
  assert.ok(off.some((x) => x.startsWith(`${tarifs}: does not hand down`)), "constant mutant caught: the page");
  assert.ok(off.some((x) => x.startsWith(`${support}: names VOX_SUPPORT_EMAIL`)), "constant mutant caught: the constant");
}
assert.doesNotMatch(read("components/vox/support.ts"), /process\.env|=\s*VOX_SUPPORT_EMAIL|export const/, "support.ts: the pure href builder only");
console.log("  ✓ places: /tarifs, /aide, /aide/demarrer, the wizard page and the billing source hand down voxSupportEmail(...); constant mutant caught");

// ── 4. No address literal in vox code; no NEXT_PUBLIC_ variant ───────────────
const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
function walk(rel: string): string[] {
  const abs = path.join(ROOT, rel);
  if (!existsSync(abs)) return [];
  if (statSync(abs).isFile()) return [rel];
  return readdirSync(abs).flatMap((n) => walk(`${rel}/${n}`));
}
const VOX_CODE = () => [
  ...voxSourceFiles(),
  ...walk("app/vox-site").filter((f) => /\.(css|json)$/.test(f)),
  ...walk("messages/vox"),
  READER,
  "components/vox/support.ts",
  ...walk("scripts/gates").filter((f) => /vox/.test(f)),
];
function addressOffenders(o: Overrides = new Map()): string[] {
  return [...new Set(VOX_CODE())].filter((f) => ADDRESS.test(read(f, o))).map((f) => `${f}: ${read(f, o).match(ADDRESS)![0]}`);
}
assert.deepEqual(addressOffenders(), [], "no address literal in vox code");
assert.ok(addressOffenders(new Map([["components/vox/support.ts", `${read("components/vox/support.ts")}\nconst x = "support@vox-mock.fr";\n`]])).length === 1, "address literal mutant caught");
const tracked = (dir: string) => walk(dir).filter((f) => /\.(tsx?|mjs|js|json|md|example)$/.test(f));
for (const f of [...tracked("app"), ...tracked("components"), ...tracked("lib"), ...tracked("scripts"), "next.config.ts", ".env.example"].filter((f) => existsSync(path.join(ROOT, f)))) {
  if (f === "scripts/tests/vox-support-email.test.ts") continue;
  assert.doesNotMatch(read(f), /NEXT_PUBLIC_VOX_SUPPORT|NEXT_PUBLIC_SUPPORT_EMAIL/, `${f}: no NEXT_PUBLIC_ support address`);
}
console.log("  ✓ no address literal in vox code (mutant caught); no NEXT_PUBLIC_ support variable");

console.log("vox-support-email: all assertions passed");
