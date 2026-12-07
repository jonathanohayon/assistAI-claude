// The per-call context template's zone lines use `{timeZone}` (the worker
// fills it per call, worker PR #73), instead of the literal Asia/Jerusalem.
//   1. the built-in default carries the placeholder in its two zone lines and
//      no literal zone;
//   2. served text: every built-in prompt text is byte-identical to main
//      (fixtures/prompt-timezone-placeholder/defaults-main.json, sha256 of each
//      export captured on main) EXCEPT the per-call template, whose ONLY change
//      is the literal → `{timeZone}` in those two lines;
//   3. previews shown to a human never show a raw `{timeZone}`: the account's
//      zone, or Asia/Jerusalem; a stored template with the old literal, and
//      the default with no zone, preview exactly as on main;
//   4. the served session config keeps the placeholder (the worker fills it):
//      the call path never runs the preview fill.
// Mock data only; no DB. Run with:  npx tsx scripts/tests/prompt-timezone-placeholder.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import * as defaults from "../../lib/agent-prompt-defaults";
import { DEFAULT_PER_CALL_CONTEXT_TEMPLATE, DEFAULT_PROMPT_BLOCK_ORDER } from "../../lib/agent-prompt-defaults";
import { TIME_ZONE_PLACEHOLDER, buildAgentPromptPreview, previewPerCallContext } from "../../lib/agent-prompt-preview";
import type { AgentConfig } from "../../lib/db/schema";

const ROOT = new URL("../../", import.meta.url).pathname;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const JLM = "Asia/Jerusalem";
const PARIS = "Europe/Paris";
const count = (s: string, sub: string) => s.split(sub).length - 1;

// ── 1. The default carries the placeholder ──
assert.equal(TIME_ZONE_PLACEHOLDER, "{timeZone}");
assert.equal(count(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, "{timeZone}"), 2, "two placeholders");
assert.equal(count(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, JLM), 0, "no literal zone left");
assert.ok(DEFAULT_PER_CALL_CONTEXT_TEMPLATE.includes("**CONTEXTE TEMPOREL ({timeZone})**"));
assert.ok(DEFAULT_PER_CALL_CONTEXT_TEMPLATE.includes("- Fuseau de référence : {timeZone} ("));

// ── 2. Served text: the only change vs main is those two lines ──
const main = JSON.parse(
  readFileSync(join(ROOT, "scripts/tests/fixtures/prompt-timezone-placeholder/defaults-main.json"), "utf8"),
) as { exports: Record<string, string> };
const now: Record<string, string> = {};
for (const [k, v] of Object.entries(defaults)) {
  if (typeof v === "function") continue;
  now[k] = sha(typeof v === "string" ? v : JSON.stringify(v));
}
assert.deepEqual(Object.keys(now).sort(), Object.keys(main.exports).sort(), "same exports as main");
const changed = Object.keys(now).filter((k) => now[k] !== main.exports[k]);
assert.deepEqual(changed, ["DEFAULT_PER_CALL_CONTEXT_TEMPLATE"], "one leaf changed");
// #577: DEFAULT_SPOKEN_PHONE_DIRECTIVE's digit-reading EXAMPLE became a fictional number (the old example was the
// real support number, removed from the public repo); its fixture hash was re-captured for that change only
// (see the fixture's "note"). The example is the directive's ONLY phone number, and it is the fictional one.
{
  const nums = defaults.DEFAULT_SPOKEN_PHONE_DIRECTIVE.replace(/[\s.-]/g, "").match(/\d{9,}/g) ?? [];
  assert.ok(nums.length > 0 && nums.every((n) => n === "0500000123"), `the spoken-phone example is the fictional 050 000 0123 only: ${nums.join(",")}`);
}
const mainTemplate = DEFAULT_PER_CALL_CONTEXT_TEMPLATE.replaceAll("{timeZone}", JLM);
assert.equal(sha(mainTemplate), main.exports.DEFAULT_PER_CALL_CONTEXT_TEMPLATE, "placeholder → literal = main, byte for byte");
{
  const a = mainTemplate.split("\n");
  const b = DEFAULT_PER_CALL_CONTEXT_TEMPLATE.split("\n");
  assert.equal(a.length, b.length);
  const diff = a.flatMap((l, i) => (l === b[i] ? [] : [[l, b[i]!]]));
  assert.deepEqual(diff, [
    ["**CONTEXTE TEMPOREL (Asia/Jerusalem)**", "**CONTEXTE TEMPOREL ({timeZone})**"],
    [
      "- Fuseau de référence : Asia/Jerusalem (toutes les dates et heures que tu manipules sont dans ce fuseau)",
      "- Fuseau de référence : {timeZone} (toutes les dates et heures que tu manipules sont dans ce fuseau)",
    ],
  ]);
}

// ── 3. Previews ──
assert.equal(previewPerCallContext(DEFAULT_PER_CALL_CONTEXT_TEMPLATE), mainTemplate, "no zone → today's preview");
assert.equal(previewPerCallContext(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, null), mainTemplate);
assert.equal(previewPerCallContext(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, ""), mainTemplate);
assert.equal(previewPerCallContext(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, JLM), mainTemplate);
assert.equal(previewPerCallContext(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, PARIS), mainTemplate.replaceAll(JLM, PARIS));
assert.equal(previewPerCallContext(mainTemplate, PARIS), mainTemplate, "a stored literal template previews as stored");
assert.equal(previewPerCallContext("{timezone} {time} {date_fr}", PARIS), "{timezone} {time} {date_fr}", "other placeholders untouched");

const config = {
  primaryLanguage: "fr",
  instructions: "Mock persona.",
  greetingInstructions: "Mock greeting.",
} as unknown as AgentConfig;
const preview = (perCallContextTemplate: string, timeZone?: string | null) =>
  buildAgentPromptPreview({
    config,
    globalForPlan: "Mock global.",
    planKey: "essential",
    spokenTime: "t",
    spokenPhone: "p",
    hangup: "h",
    perCallContextTemplate,
    configBlocks: "c",
    blockOrder: [...DEFAULT_PROMPT_BLOCK_ORDER],
    capabilities: "cap",
    timeZone,
  });
const pcc = (blocks: ReturnType<typeof preview>) => blocks.find((b) => b.id === "per_call_ctx")!;
for (const [zone, want] of [
  [undefined, JLM],
  [null, JLM],
  [JLM, JLM],
  [PARIS, PARIS],
] as const) {
  const blocks = preview(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, zone);
  const all = blocks.map((b) => b.content).join("\n");
  assert.ok(!all.includes("{timeZone}"), `${String(zone)}: no raw placeholder in the preview`);
  assert.ok(pcc(blocks).content.includes(`**CONTEXTE TEMPOREL (${want})**`), `${String(zone)}: header`);
  assert.ok(pcc(blocks).content.includes(`- Fuseau de référence : ${want} (`), `${String(zone)}: reference line`);
  assert.equal(pcc(blocks).editable, undefined, "never edited from the preview (the filled text is never saved back)");
}
// No zone: the whole preview is what main showed (the literal template).
assert.deepEqual(preview(DEFAULT_PER_CALL_CONTEXT_TEMPLATE), preview(mainTemplate), "default zone → today's preview, every block");
// Every other block is independent of the zone.
{
  const a = preview(DEFAULT_PER_CALL_CONTEXT_TEMPLATE, PARIS).filter((b) => b.id !== "per_call_ctx");
  const b = preview(DEFAULT_PER_CALL_CONTEXT_TEMPLATE).filter((b) => b.id !== "per_call_ctx");
  assert.deepEqual(a, b);
}

// ── 4. The served session config keeps the placeholder ──
// (no DB here: the call path's template is the stored / default text as is;
// it never imports the preview fill.)
const strip = (f: string) =>
  readFileSync(join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
for (const f of ["lib/agent/session-config/inbound.ts", "lib/agent/session-instructions.ts", "lib/settings.ts"]) {
  const src = strip(f);
  assert.ok(!src.includes("previewPerCallContext") && !src.includes("agent-prompt-preview"), `${f}: no preview fill on the call path`);
}
assert.match(strip("lib/agent/session-config/inbound.ts"), /perCallContextByPlan\[planKey\] \?\? ""/);

console.log("prompt-timezone-placeholder: OK");
