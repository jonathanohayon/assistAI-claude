// Voice v2: the prompt's language rule names the SERVED engine's languages
// (lib/agent/call-language-rule.ts), so a payload whose engine moves (an
// override, the language fallback, an engine × language table edit) also
// changes the rule's list in `instructions`. For two config-bytes snapshots,
// prints one line per `instructions` text that differs (top level, or a
// nested one such as the prompt preview's admin.instructions), sorted:
//   "<case>\t<list before> → <list after>"  /  "<case>\t<path>: <before> → <after>"
// and FAILS (exit 1) when a case's instructions differ by anything but that
// list (« seulement vers : <list>. »).
//   node rule-lists.mjs before.json after.json
import { readFileSync } from "node:fs";

const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, "utf8")));
const LIST_RE = /seulement vers : ([^.]+)\./;
const parse = (t) => {
  try {
    return JSON.parse(t);
  } catch {
    return null;
  }
};
const out = [];
const problems = [];
const obj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Every `instructions` text of a payload, by path (top level, or nested: the preview's admin.instructions). */
function texts(x, p = "", acc = []) {
  if (!obj(x)) return acc;
  for (const [k, v] of Object.entries(x)) {
    const at = p ? `${p}.${k}` : k;
    if (k === "instructions" && typeof v === "string") acc.push([at, v]);
    else texts(v, at, acc);
  }
  return acc;
}
for (const k of Object.keys(a)) {
  if (!b[k]) continue;
  const x = parse(a[k].text);
  const y = parse(b[k].text);
  if (!x || !y) continue;
  const ys = new Map(texts(y));
  for (const [at, tx] of texts(x)) {
    const ty = ys.get(at);
    if (typeof ty !== "string" || tx === ty) continue;
    const lx = LIST_RE.exec(tx)?.[1];
    const ly = LIST_RE.exec(ty)?.[1];
    if (!lx || !ly || tx.replace(LIST_RE, "") !== ty.replace(LIST_RE, "")) {
      problems.push(`${k} ${at}: instructions differ beyond the language rule's list`);
      continue;
    }
    // One line per changed text; a nested one names its path.
    out.push(at === "instructions" ? `${k}\t${lx} → ${ly}` : `${k}\t${at}: ${lx} → ${ly}`);
  }
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(out.sort().join("\n"));
