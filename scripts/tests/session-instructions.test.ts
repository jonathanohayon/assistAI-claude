// The session instructions builders (lib/agent/session-instructions.ts) —
// route-level identity is proven by the real-handler snapshots in the PR.
// Run with:  npx tsx scripts/tests/session-instructions.test.ts

import assert from "node:assert/strict";

import { languageRule } from "tamara-voice/engine";

import { BLOCK_SEPARATOR, inboundSessionInstructions, outboundSessionInstructions } from "../../lib/agent/session-instructions";
import { buildCampaignInstructions } from "../../lib/campaigns/prompt";

const directives = {
  globalByPlan: { premium: "Mock global rule." },
  spokenTimeByPlan: { premium: "Mock time rule." },
  spokenPhoneByPlan: { premium: "Mock phone rule." },
  hangupByPlan: { premium: "Mock hangup rule." },
  configBlocksByPlan: { premium: "Mock config blocks." },
  blockOrderByPlan: { premium: ["spoken_time", "spoken_phone", "hangup", "config_blocks", "persona", "knowledge", "language", "admin_global"] },
  capabilitiesByPlan: { premium: "Calendar: {calendar}." },
};
const config = { inheritAdminGlobals: true, primaryLanguage: "fr", personaConfig: null, business: null, instructions: "Mock persona.", knowledge: null };
const caps = { calendar: true, crm: false, orders: false };

{
  const out = inboundSessionInstructions({ config, planKey: "premium", directives, capabilities: caps });
  const blocks = out.split(BLOCK_SEPARATOR);
  assert.equal(blocks[0], "Mock time rule.");
  assert.equal(blocks[4], "Mock persona.");
  assert.match(blocks[5]!, /^LANGUE PAR DÉFAUT DU TENANT : français/);
  assert.match(blocks[6]!, /^RÈGLES TRANSVERSES ADDITIONNELLES \(à appliquer EN COMPLÉMENT du persona, jamais à sa place\) :\n\nMock global rule\.$/);
  assert.equal(blocks.length, 8, "empty knowledge block is dropped; capabilities last");
}
// inheritAdminGlobals=false → admin blocks blanked (persona, language, capabilities remain)
{
  const out = inboundSessionInstructions({ config: { ...config, inheritAdminGlobals: false }, planKey: "premium", directives, capabilities: caps });
  assert.doesNotMatch(out, /Mock (time|phone|hangup|global) rule|Mock config blocks/);
  assert.equal(out.split(BLOCK_SEPARATOR).length, 3);
}
// unknown plan → no block order → capabilities only (the default template)
assert.ok(inboundSessionInstructions({ config, planKey: "unknown", directives, capabilities: caps }).length > 0);

// outbound: no languages, disclosure off = buildCampaignInstructions verbatim + the ONE language rule (voice v2: every call)
{
  const campaign = { goalPreset: "sales", objective: "", persona: { agentName: "Dana", instructions: "x" } };
  const base = buildCampaignInstructions(campaign, { contactName: "Mock Contact" }, undefined);
  const rule = { supported: ["fr", "en", "he"], lock: false };
  assert.equal(
    outboundSessionInstructions({ campaign, contact: { contactName: "Mock Contact" }, framings: undefined, primaryLanguage: "fr", spokenLanguages: [], baseGreeting: "", disclosure: { enabled: false, text: "" }, languageRule: rule }),
    `${base}\n\n${languageRule({ call: "fr", supported: rule.supported, lock: false, lang: "fr" })}`,
  );
  const on = outboundSessionInstructions({ campaign, contact: {}, framings: undefined, primaryLanguage: "fr", spokenLanguages: ["en"], baseGreeting: "", disclosure: { enabled: true, text: "" } });
  assert.match(on, /seulement vers : français, anglais\./);
  assert.match(on, /ANNONCE IA/);
}
// inbound: the served rule reaches the language block (the served engine's languages, the lock)
{
  const sections = (rule?: { supported: string[]; lock: boolean }) =>
    inboundSessionInstructions({ config, planKey: "premium", directives, capabilities: caps, callLanguage: { primary: "fr", spoken: [], ...(rule ? { rule } : {}) } });
  assert.match(sections({ supported: ["fr", "en", "he"], lock: false }), /seulement vers : français, anglais, hébreu\./);
  assert.match(sections({ supported: ["fr", "en"], lock: true }), /parle uniquement en français pendant tout l'appel/);
  // No rule (a caller that doesn't know the engine): the call's own language only.
  assert.match(sections(), /seulement vers : français\./);
  // Only the language block differs: every other block byte-identical.
  const a = sections({ supported: ["fr", "en", "he"], lock: false }).split(BLOCK_SEPARATOR);
  const b = sections({ supported: ["fr"], lock: true }).split(BLOCK_SEPARATOR);
  assert.equal(a.length, b.length);
  assert.deepEqual(a.map((x, i) => (x === b[i] ? null : i)).filter((i) => i !== null), [5], "only block 5 (language) differs");
}

console.log("ALL SESSION-INSTRUCTIONS TESTS PASSED");
