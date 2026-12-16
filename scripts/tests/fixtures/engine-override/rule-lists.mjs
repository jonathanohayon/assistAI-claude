// Voice v2: the prompt's language rule names the SERVED engine's languages
// (lib/agent/call-language-rule.ts), so a payload whose engine moves (an
// override, the language fallback, an engine × language table edit) also
// changes the rule's list in `instructions`. For two config-bytes snapshots,
// prints one line per case whose `instructions` differ, sorted:
//   "<case>\t<list before> → <list after>"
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
for (const k of Object.keys(a)) {
  if (!b[k]) continue;
  const x = parse(a[k].text);
  const y = parse(b[k].text);
  if (!x || !y || typeof x.instructions !== "string" || typeof y.instructions !== "string" || x.instructions === y.instructions) continue;
  const lx = LIST_RE.exec(x.instructions)?.[1];
  const ly = LIST_RE.exec(y.instructions)?.[1];
  if (!lx || !ly || x.instructions.replace(LIST_RE, "") !== y.instructions.replace(LIST_RE, "")) {
    problems.push(`${k}: instructions differ beyond the language rule's list`);
    continue;
  }
  out.push(`${k}\t${lx} → ${ly}`);
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(out.sort().join("\n"));
