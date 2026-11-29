// The vox import guard (T1, extended in V0 to components/vox): the vox site
// shares nothing with today's site. For every file of app/vox-site/** and
// components/vox/**, it lists the offending imports:
//   - anything under components/ except components/vox, anything under app/
//     except app/vox-site, today's i18n/ config, today's messages/<locale>.json;
//   - "next-intl/server" (it reads today's request config, i18n/request.ts);
//   - a CSS import anywhere but `../vox.css` in the vox root layout;
//   - next/font anywhere but the vox root layout;
//   - a CSS @import in a vox stylesheet other than Tailwind itself.
// Pure over (path, source) pairs so the tests can feed it mutants.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const VOX_LAYOUT = path.join("app", "vox-site", "[locale]", "layout.tsx");

const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");

export function voxFiles(root: string): string[] {
  return [path.join(root, "app", "vox-site"), path.join(root, "components", "vox")].flatMap((d) =>
    readdirSync(d, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => path.join(e.parentPath ?? e.path, e.name)),
  );
}

function forbiddenTarget(root: string, target: string): boolean {
  const rel = path.relative(root, target);
  const parts = rel.split(path.sep);
  if (parts[0] === "components" && parts[1] !== "vox") return true;
  if (parts[0] === "app" && parts[1] !== "vox-site") return true;
  if (parts[0] === "i18n") return true;
  if (parts[0] === "messages" && parts[1] !== "vox") return true;
  return false;
}

export function voxImportOffenders(root: string, files: readonly { file: string; src: string }[]): string[] {
  const out: string[] = [];
  for (const { file, src: raw } of files) {
    const rel = path.relative(root, file);
    if (!/\.(ts|tsx|js|jsx|mjs|css)$/.test(file)) {
      out.push(`${rel}: unexpected file type`);
      continue;
    }
    const src = strip(raw);
    if (file.endsWith(".css")) {
      for (const m of src.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)) {
        if (m[1] !== "tailwindcss") out.push(`${rel}: @import ${m[1]}`);
      }
      continue;
    }
    const specs = [...src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g)].map((m) => m[1]);
    const isLayout = rel === VOX_LAYOUT;
    for (const spec of specs) {
      const target = spec.startsWith("@/")
        ? path.join(root, spec.slice(2))
        : spec.startsWith(".")
          ? path.resolve(path.dirname(file), spec)
          : null;
      if (/\.css$/.test(spec) && !(isLayout && spec === "../vox.css")) out.push(`${rel}: imports css ${spec}`);
      if (/^next\/font\b/.test(spec) && !isLayout) out.push(`${rel}: imports a font ${spec}`);
      if (spec === "next-intl/server") out.push(`${rel}: imports ${spec}`);
      if (target && forbiddenTarget(root, target)) out.push(`${rel}: imports ${spec}`);
    }
  }
  return out;
}

export function voxSources(root: string) {
  return voxFiles(root).map((file) => ({ file, src: readFileSync(file, "utf8") }));
}
