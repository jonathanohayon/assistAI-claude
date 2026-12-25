// A French quote mark never stands alone at a line's start or end: on every reception PAGE its inner space does
// not break (U+00A0). The vox file has its own rule (vox-home-c.test.ts).
// Left with ordinary spaces on purpose: texts sent outside a page (a no-break space can change an SMS's format or
// what a voice reads) and texts no screen shows today. Run with: npx tsx scripts/tests/fr-quote-space.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/** Sent outside a page: never a no-break space inside « ». */
const SENT = /^Email\./;
/** No use found in the app: left as they are. */
const UNUSED = new Set(["DashboardConfig.instructionsDescription", "AdminEngine.advancedModelHint"]);

function* texts(node: unknown, path = ""): Generator<[string, string]> {
  if (typeof node === "string") yield [path, node];
  else if (node && typeof node === "object") for (const [k, v] of Object.entries(node)) yield* texts(v, path ? `${path}.${k}` : k);
}
const loose = (o: unknown) => [...texts(o)].filter(([k, v]) => !SENT.test(k) && !UNUSED.has(k) && /« | »/.test(v)).map(([k]) => k);
const hard = (o: unknown) => [...texts(o)].filter(([k, v]) => SENT.test(k) && /«\u00a0|\u00a0»/.test(v)).map(([k]) => k);

const fr: unknown = JSON.parse(readFileSync("messages/fr.json", "utf8"));
assert.deepEqual(loose(fr), [], "a page's text: a no-break space (U+00A0) inside « »");
assert.deepEqual(hard(fr), [], "a text sent outside a page keeps ordinary spaces inside « »");
// Mutants: each rule sees its own mistake.
assert.deepEqual(loose({ A: { b: "la carte « Tarifs »" }, Email: { s: "« x »" } }), ["A.b"], "mutant: ordinary spaces on a page are seen");
assert.deepEqual(hard({ Email: { s: "«\u00a0x\u00a0»" } }), ["Email.s"], "mutant: a no-break space in an e-mail is seen");
console.log("  ✓ French quote marks keep to their words on reception pages; sent texts keep ordinary spaces");
