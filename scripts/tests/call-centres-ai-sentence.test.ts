// The fixed first sentence, name by name, then with an owner's greeting; the
// company names and the greetings refused. fixtures/ai-sentence.json and
// fixtures/ai-greeting.json are kept identical, byte for byte, in the
// call-centres app's repo, whose tests check the same sha256: change a file in
// the two repos together.
// Mock data only. Run with:  npx tsx scripts/tests/call-centres-ai-sentence.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { checkAgentInput } from "../../lib/call-centres-api/agent-input";
import { agentFromRow, rowFromAgent } from "../../lib/call-centres-api/agent-row";
import { openingSentence } from "../../lib/call-centres-api/opening";
import type { OutboundAgent } from "../../lib/db/schema";
import { sale } from "./lib/call-centres-agent-samples";

const shared = (file: string, sha256: string): unknown => {
  const bytes = readFileSync(new URL(`./fixtures/${file}`, import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"), sha256, file);
  return JSON.parse(bytes.toString("utf8"));
};
const REFUSED = { ok: false, refusal: { code: "invalid_agent" } };

const { sentences, refused } = shared("ai-sentence.json", "9de923a8e4ae31a6495da4096f77204cbc84f18de1f49e38365288d6a69688d0") as {
  sentences: { language: string; name: string; sentence: string }[];
  refused: { because: string; name: string }[];
};
assert.deepEqual([sentences.length, refused.length], [20, 18]);

for (const { language, name, sentence } of sentences) {
  assert.equal(openingSentence(language, name), sentence, `${language}: ${JSON.stringify(name)}`);
  assert.ok(checkAgentInput(sale({ companyName: name, language })).ok, `saved: ${JSON.stringify(name)}`);
}
for (const { because, name } of refused) {
  for (const language of ["fr", "en"]) {
    assert.deepEqual(checkAgentInput(sale({ companyName: name, language })), REFUSED, because);
    assert.equal(openingSentence(language, name), null, because);
  }
}

const greetings = shared("ai-greeting.json", "59bba963d0c1774d418ec871cbc3255001f6f89b3feded859a25d11bdf96934f") as {
  greetings: { language: string; name: string; greeting: string; said: string }[];
  refused: { because: string; greeting: string }[];
  refusedNames: { because: string; name: string }[];
};
assert.deepEqual([greetings.greetings.length, greetings.refused.length, greetings.refusedNames.length], [15, 5, 1]);
for (const { language, name, greeting, said } of greetings.greetings) {
  const input = checkAgentInput(sale({ language, companyName: name, greeting }));
  assert.ok(input.ok, greeting);
  const row = { ...rowFromAgent(input.value, null), id: "mock", updatedAt: new Date(0) } as unknown as OutboundAgent;
  assert.equal(row.greeting, said);
  assert.equal(agentFromRow(row).greeting, greeting || null, "the owner's words as sent, an empty text being none");
}
for (const { because, greeting } of greetings.refused) assert.deepEqual(checkAgentInput(sale({ greeting })), REFUSED, because);
for (const { because, name } of greetings.refusedNames) {
  for (const language of ["fr", "en"]) assert.deepEqual(checkAgentInput(sale({ companyName: name, language })), REFUSED, because);
}

console.log("ALL CALL-CENTRES AI SENTENCE TESTS PASSED");
