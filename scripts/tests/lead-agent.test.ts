// The voice of a customer's own agent in "lead" mode (lib/agent/lead-agent.ts):
// its instructions, its greeting, and which calls get them. Pure; mock data.
// Run with:  npx tsx scripts/tests/lead-agent.test.ts

import assert from "node:assert/strict";

import { mentionsAi } from "../../lib/ai-disclosure";
import { isLeadAgentCall, leadAgentGreeting, leadAgentInstructions } from "../../lib/agent/lead-agent";
import type { InboundInstructionsInput } from "../../lib/agent/session-instructions";
import type { ResolvedCallRoute } from "../../lib/connectors/route-load";
import { buildOpenerText } from "../../lib/opener";
import { TRY_ACCOUNT_ID } from "../../lib/voice-try/ids";

const route = (mode: "lead" | "voice"): ResolvedCallRoute => ({
  kind: "connector",
  connectorId: "k",
  serving: { clientAgent: { enabled: true, url: "https://bot.example.com/hook", mode, secret: "x" }, voice: null },
});
const vox = { id: "u", site: "vox" };
assert.equal(isLeadAgentCall(vox, route("lead")), true);
for (const site of ["reception", "leads", ""]) assert.equal(isLeadAgentCall({ id: "u", site }, route("lead")), false, `${site}: Tamara stays the receptionist`);
assert.equal(isLeadAgentCall(vox, route("voice")), false, "voice mode: today's payload");
assert.equal(isLeadAgentCall({ id: TRY_ACCOUNT_ID, site: "vox" }, route("lead")), false, "the public try keeps its own script");
for (const r of [{ kind: "legacy" }, { kind: "reception" }, { kind: "reception", failed: true }] as ResolvedCallRoute[]) assert.equal(isLeadAgentCall(vox, r), false);

for (const lang of ["fr", "en", "he", "es"]) {
  const g = leadAgentGreeting(lang);
  assert.ok(mentionsAi(g), `${lang}: the AI disclosure`);
  assert.equal(buildOpenerText(g, lang), g, `${lang}: already asks how to help, so nothing is added to the recorded greeting`);
  // Spoken word for word: never a directive about the greeting.
  assert.doesNotMatch(g, /Salue|Greet|présente-toi|introduce yourself|ברכי/);
}
assert.match(leadAgentGreeting("he"), /[\u0590-\u05FF]/);

const input: InboundInstructionsInput = {
  config: { inheritAdminGlobals: true, primaryLanguage: "fr", personaConfig: null, business: null, instructions: "PERSONA", knowledge: null },
  planKey: "premium",
  directives: {
    globalByPlan: { premium: "GLOBAL" },
    spokenTimeByPlan: { premium: "TIME" },
    spokenPhoneByPlan: { premium: "PHONE" },
    hangupByPlan: { premium: "HANGUP" },
    configBlocksByPlan: { premium: "CONFIG" },
    blockOrderByPlan: { premium: ["persona"] },
    capabilitiesByPlan: { premium: "CAPS" },
  },
  capabilities: { calendar: true, crm: true, orders: true },
};
const served = leadAgentInstructions(input, { served: true, canTransfer: false });
assert.match(served, /ask_client_agent/);
for (const kept of ["TIME", "PHONE", "HANGUP", "LANGUE PAR DÉFAUT DU TENANT : français"]) assert.ok(served.includes(kept), `kept: ${kept}`);
for (const gone of ["PERSONA", "GLOBAL", "CONFIG", "CAPS"]) assert.ok(!served.includes(gone), `not served: ${gone}`);
assert.ok(!served.includes("transfer_call"));
assert.ok(leadAgentInstructions(input, { served: true, canTransfer: true }).includes("transfer_call"));
const alone = leadAgentInstructions(input, { served: false, canTransfer: false });
assert.ok(!alone.includes("ask_client_agent"), "agent not served: never told to ask it");
assert.match(alone, /Ne promets jamais qu'on la rappellera/, "agent not served: no call-back promise");

console.log("lead-agent.test: ok");
