// scrubSecrets: anything key-shaped becomes [redacted] before we store a
// provider's error text; normal words survive. MOCK values only (public repo):
// no string below is a real credential.
// Run with:  npx tsx scripts/tests/scrub-secrets.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { providerErrorSummary, scrubSecrets, scrubbedExcerpt } from "../../lib/security/scrub-secrets";

function test(name: string, fn: () => void) {
  fn();
  console.log(`  ok - ${name}`);
}

const root = new URL("../../", import.meta.url).pathname;
const MASKED = "sk-proj-********************MOCK";
const OPENAI_401 = JSON.stringify({
  error: {
    message: `Incorrect API key provided: ${MASKED}. You can find your API key at https://platform.example.com/account/api-keys.`,
    type: "invalid_request_error",
    param: null,
    code: "invalid_api_key",
  },
});

test("an OpenAI-style 401 body: the masked key is redacted, the words survive", () => {
  const out = scrubSecrets(OPENAI_401);
  assert.ok(!out.includes("sk-proj"), out);
  assert.ok(!out.includes("MOCK"), out);
  assert.ok(!out.includes("****"), out);
  assert.match(out, /Incorrect API key provided: \[redacted\]\.? You can find your API key at/);
  assert.match(out, /invalid_api_key/);
});

test("Authorization: Bearer … is redacted", () => {
  const out = scrubSecrets("Authorization: Bearer abc123def456ghi789MOCK");
  assert.ok(!out.includes("abc123def456"), out);
  assert.match(out, /\[redacted\]/);
  assert.ok(!scrubSecrets("bearer abc123def456ghi789MOCK and more").includes("abc123"));
});

test("a 40-char hex run is redacted", () => {
  const hex = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(hex.length, 40);
  assert.equal(scrubSecrets(`id ${hex} end`), "id [redacted] end");
});

test("sk-test-MOCK1234567890 is redacted", () => {
  assert.equal(scrubSecrets("key sk-test-MOCK1234567890 here"), "key [redacted] here");
});

test("worker patterns: key=…, token: …, xai-…, AIza…, a JWT", () => {
  for (const [input, leak] of [
    ["api_key=MOCKVALUE123", "MOCKVALUE123"],
    ['"token": "MOCKTOKEN42"', "MOCKTOKEN42"],
    ["password: hunter2mock", "hunter2mock"],
    ["xai-MOCKabcdef1234", "MOCKabcdef"],
    ["AIzaMOCKabcdefghij123", "MOCKabcdef"],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJtb2NrIn0.c2lnbmF0dXJl", "eyJhbGci"],
  ] as const) {
    const out = scrubSecrets(input);
    assert.ok(!out.includes(leak), `${input} -> ${out}`);
    assert.match(out, /\[redacted\]/);
  }
});

test("plain French / English / Hebrew sentences are unchanged", () => {
  for (const s of [
    "L'analyse n'a pas abouti. Vérifiez l'adresse du site et réessayez.",
    "Domaine introuvable (DNS).",
    "The website took too long to respond. Try again in a few minutes.",
    "The model is overloaded, please retry (status 503).",
    "הסריקה לא הושלמה. בדקו את כתובת האתר ונסו שוב.",
  ]) {
    assert.equal(scrubSecrets(s), s);
  }
});

test("providerErrorSummary keeps status, type, code and a scrubbed excerpt ≤ 200", () => {
  const out = providerErrorSummary(401, OPENAI_401);
  assert.match(out, /^status=401 type=invalid_request_error code=invalid_api_key excerpt=/);
  assert.ok(!out.includes("MOCK") && !out.includes("sk-proj"), out);
  const excerpt = out.slice(out.indexOf("excerpt=") + "excerpt=".length);
  assert.ok(excerpt.length <= 200, String(excerpt.length));
  // A key-shaped "code" is not kept as a code.
  assert.doesNotMatch(providerErrorSummary(400, JSON.stringify({ error: { code: "sk-live-MOCK123456" } })), /code=/);
  // Not JSON: status + excerpt.
  assert.equal(providerErrorSummary(502, "Bad gateway"), "status=502 excerpt=Bad gateway");
});

test("scrubbedExcerpt caps at 200 characters on one line", () => {
  const out = scrubbedExcerpt("word\n".repeat(100));
  assert.ok(out.length <= 200 && !out.includes("\n"));
});

test("scrub-secrets.ts is import-free", () =>
  assert.doesNotMatch(readFileSync(join(root, "lib/security/scrub-secrets.ts"), "utf8"), /^\s*import\s/m));

console.log("scrub-secrets: all passed");
