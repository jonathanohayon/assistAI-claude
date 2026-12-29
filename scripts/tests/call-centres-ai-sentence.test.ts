// The fixed first sentence, name by name, and the company names refused.
// fixtures/ai-sentence.json is kept identical, byte for byte, in the
// call-centres app's repo, whose tests check the same sha256: change the two
// files together.
// Mock data only. Run with:  npx tsx scripts/tests/call-centres-ai-sentence.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { checkAgentInput } from "../../lib/call-centres-api/agent-input";
import { openingSentence } from "../../lib/call-centres-api/opening";
import { sale } from "./lib/call-centres-agent-samples";

const bytes = readFileSync(new URL("./fixtures/ai-sentence.json", import.meta.url));
assert.equal(createHash("sha256").update(bytes).digest("hex"), "9de923a8e4ae31a6495da4096f77204cbc84f18de1f49e38365288d6a69688d0");

const { sentences, refused } = JSON.parse(bytes.toString("utf8")) as {
  sentences: { language: string; name: string; sentence: string }[];
  refused: { because: string; name: string }[];
};
assert.deepEqual([sentences.length, refused.length], [20, 18]);

const stored = (companyName: string, language: string) =>
  openingSentence("account-1", { userId: "account-1", language, mission: { version: 1, app: "call-centres", companyName } });

for (const { language, name, sentence } of sentences) {
  assert.equal(stored(name, language), sentence, `${language}: ${JSON.stringify(name)}`);
  assert.ok(checkAgentInput(sale({ companyName: name, language })).ok, `saved: ${JSON.stringify(name)}`);
}
for (const { because, name } of refused) {
  for (const language of ["fr", "en"]) {
    assert.deepEqual(checkAgentInput(sale({ companyName: name, language })), { ok: false, refusal: { code: "invalid_agent" } }, because);
    assert.equal(stored(name, language), null, because);
  }
}

console.log("ALL CALL-CENTRES AI SENTENCE TESTS PASSED");
