// The sample agent's machine names as key terms of its calls (lib/agent/sample-key-terms.ts). Pure.
// Run with:  npx tsx scripts/tests/sample-key-terms.test.ts
import assert from "node:assert/strict";

import { isSampleAgentUrl as buttonsRule, fillSampleAgent } from "../../components/vox/sample-agent";
import { withSampleKeyTerms } from "../../lib/agent/sample-key-terms";
import { isSampleAgentUrl, SAMPLE_AGENT_URL, sampleMachineNames } from "../../lib/sample-agent";
import { MACHINES } from "../../lib/sample-agent-coffee";
import { voiceProfileSchema } from "../../lib/voice-profile";

const engine = (keyTerms: string[]) => ({ model: "m", voiceProfile: { keyTerms, bargeIn: true } });
const terms = (own: string[], language: unknown = "fr") => withSampleKeyTerms(engine(own), SAMPLE_AGENT_URL, language).voiceProfile.keyTerms;

// 1. One rule and one address: the button's.
let filled = "";
fillSampleAgent((u) => (filled = u));
assert.equal(filled, SAMPLE_AGENT_URL);
assert.equal(buttonsRule, isSampleAgentUrl, "the pages and the calls use the same function");

// 2. Any other address: the same object, untouched.
for (const url of [null, undefined, "", "https://bot.example.com/hook", `${SAMPLE_AGENT_URL}/`, `${SAMPLE_AGENT_URL}?a=1`, SAMPLE_AGENT_URL.toUpperCase()]) {
  const e = engine(["Acme"]);
  assert.equal(withSampleKeyTerms(e, url, "fr"), e, `untouched: ${url}`);
}

// 3. One name per machine of the sample's own list, no article, and valid key terms.
for (const l of ["fr", "en", "he"] as const) {
  const names = sampleMachineNames(l);
  assert.equal(names.length, MACHINES.length);
  names.forEach((n, i) => assert.ok(MACHINES[i].name[l].endsWith(n) && n.length > 0, n));
  assert.equal(new Set(names).size, names.length, "no duplicate");
  assert.ok(!names.some((n) => /^(la|le|the) |^l'/i.test(n)), "no article");
  assert.ok(voiceProfileSchema.shape.keyTerms.safeParse(names).success, `valid key terms (${l})`);
  assert.deepEqual(terms([], l), names);
}
assert.ok(sampleMachineNames("fr").includes("Moka") && sampleMachineNames("fr").includes("Espresso Vapeur"));

// 4. The customer's own first, no duplicate, 50 at most, the input not changed.
const own = engine(["Acme", " MOKA "]);
const got = withSampleKeyTerms(own, SAMPLE_AGENT_URL, "fr");
assert.deepEqual(got.voiceProfile.keyTerms.slice(0, 2), ["Acme", " MOKA "]);
assert.equal(got.voiceProfile.keyTerms.length, 2 + MACHINES.length - 1);
assert.deepEqual(own, engine(["Acme", " MOKA "]));
assert.deepEqual({ ...got, voiceProfile: { ...got.voiceProfile, keyTerms: 0 } }, { model: "m", voiceProfile: { keyTerms: 0, bargeIn: true } });
for (const n of [45, 50]) {
  const many = Array.from({ length: n }, (_, i) => `Term ${i}`);
  const t = terms(many);
  assert.equal(t.length, 50);
  assert.deepEqual(t.slice(0, n), many, "the customer's own are all kept");
}

console.log("ALL SAMPLE KEY TERMS TESTS PASSED");
