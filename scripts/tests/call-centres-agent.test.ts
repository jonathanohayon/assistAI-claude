// The call-centres app's agent, without a database: every refusal and their
// order, the keys of new questions, the columns a call reads, the shared
// readers of outbound_agents.mission, and the default texts.
// The routes and the storage: scripts/call-centres-agent-db.sh.
// Mock data only. Run with:  npx tsx scripts/tests/call-centres-agent.test.ts
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { planOutboundAgentPatch } from "../../lib/outbound-agents/patch";
import { AGENT_LIMITS as L, checkAgentInput, MAX_AGENT_BODY_BYTES, withKeys, type AgentInput, type AgentQuestion } from "../../lib/call-centres-api/agent-input";
import { agentFromRow, rowFromAgent } from "../../lib/call-centres-api/agent-row";
import { openingRules, openingSentence } from "../../lib/call-centres-api/opening";
import { PURPOSE_DEFAULTS } from "../../lib/call-centres-api/purpose-defaults";
import { MAX_BODY_BYTES } from "../../lib/call-centres-api/gate";
import type { OutboundAgent } from "../../lib/db/schema";
import { SALES_MISSIONS } from "../../lib/mission/contract";
import { agentMissionUpdates, currentAgentMission } from "../../lib/mission/store";
import { currentOutboundPersona } from "../../lib/persona/store";
import { VOICE_SLUGS } from "../../lib/voice/public";
import { full, largest, sale, VOICE } from "./lib/call-centres-agent-samples";

const said = (input: Record<string, unknown>) => {
  const r = checkAgentInput(input);
  return r.ok ? "ok" : "question" in r.refusal ? `${r.refusal.code}:${r.refusal.question}` : r.refusal.code;
};
const valid = (input: Record<string, unknown>): AgentInput => {
  const r = checkAgentInput(input);
  assert.ok(r.ok, JSON.stringify(r));
  return r.value;
};
const q = (over: Record<string, unknown> = {}) => ({ label: "Surface ?", type: "text", options: [], required: false, ...over });
const without = (o: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));

// ── The order: everything wrong at once, put right one thing at a time ──
{
  type Step = [refusal: string, repair: Record<string, unknown>];
  const walk = (start: Record<string, unknown>, steps: Step[]) => {
    let input = start;
    for (const [refusal, repair] of steps) {
      assert.equal(said(input), refusal, `before ${JSON.stringify(Object.keys(repair))}`);
      input = { ...input, ...repair };
    }
    assert.equal(said(input), "ok");
  };
  const long = "x".repeat(4001);
  const tooMany = Array.from({ length: L.questions + 1 }, (_, i) => (i === 1 ? q({ label: "" }) : q()));
  const last: Step[] = [
    ["invalid_agent", { voice: { ...VOICE, voiceId: "nobody" } }], // the voice's settings
    ["voice_not_available", { voice: VOICE }],
    ["invalid_agent", { advanced: null }],
  ];
  const broken = { companyName: " ", objective: long, successRule: long, questions: tooMany, voice: { ...VOICE, voiceId: "nobody", patience: 6 }, advanced: {} };
  walk(sale({ ...broken, offer: " ", goal: null }), [
    ["invalid_agent", { companyName: "Exemple" }],
    ["objective_too_long", { objective: "" }],
    ["success_rule_too_long", { successRule: "" }],
    ["offer_missing", { offer: "Jardins" }],
    ["goal_missing", { goal: { kind: "meeting" } }],
    ["goal_not_available", { goal: { kind: "qualification" } }],
    ["too_many_questions", { questions: tooMany.slice(0, 20) }],
    ["question_invalid:2", { questions: [] }],
    ...last,
  ]);
  walk(sale({ ...broken, purpose: "other", offer: "" }), [
    ["invalid_agent", { companyName: "Exemple" }],
    ["objective_too_long", { objective: " " }],
    ["success_rule_too_long", { successRule: " " }],
    ["goal_not_allowed", { goal: null }],
    ["objective_missing", { objective: "Rappeler" }],
    ["success_rule_missing", { successRule: "Une réponse" }],
    ["too_many_questions", { questions: [q(), q({ type: "x" })] }],
    ["question_invalid:2", { questions: [] }],
    ...last,
  ]);
  for (const purpose of ["survey", "confirm_or_remind"]) {
    walk(sale({ ...broken, purpose, offer: "", companyName: "E", objective: "Demander", successRule: "", goal: null }), [
      ["too_many_questions", { questions: [q({ label: "x".repeat(121) })] }],
      ["question_invalid:1", { questions: [] }],
      ["questions_missing", { questions: [q()] }],
      ...last,
    ]);
  }
  console.log("ok: the refusals come in the contract's order");
}

// ── Types, limits and texts ──────────────────────────────────────────────
{
  for (const input of [sale(), full()]) {
    assert.equal(said(input), "ok");
    for (const key of Object.keys(input)) {
      assert.equal(said(without(input, key)), "invalid_agent", `${key} missing`);
      for (const wrong of [7, true, {}, ["x"], "nope"]) {
        if (typeof wrong === "string" && ["companyName", "offer", "objective", "successRule", "greeting", "neverSay"].includes(key)) continue;
        if (Array.isArray(wrong) && key === "questions") continue;
        assert.equal(said({ ...input, [key]: wrong }), "invalid_agent", `${key} = ${JSON.stringify(wrong)}`);
      }
    }
  }
  const adv = full().advanced as Record<string, unknown>;
  const voice = full().voice as Record<string, unknown>;
  for (const [name, part, key] of [["advanced", adv, "advanced"], ["voice", voice, "voice"]] as const) {
    for (const k of Object.keys(part)) {
      assert.equal(said(sale({ [key]: without(part, k) })), "invalid_agent", `${name}.${k} missing`);
      for (const wrong of [null, {}, 0, 2.5, 11, "1"]) {
        if (typeof wrong === "string" && ["spokenName", "instructions", "knowledge"].includes(k)) continue;
        if (typeof wrong === "string" && k === "voiceId") continue;
        assert.equal(said(sale({ [key]: { ...part, [k]: wrong } })), "invalid_agent", `${name}.${k} = ${JSON.stringify(wrong)}`);
      }
    }
  }

  // The app reads an agent back with these same limits: change them there first.
  assert.deepEqual(L, {
    objective: 4000, successRule: 4000, questions: 20, questionLabel: 120, questionOptions: 20, questionOption: 60,
    noiseReduction: { min: 1, max: 10 }, patience: { min: 1, max: 5 }, dial: { min: 1, max: 10 },
    keyTerms: { items: 50, chars: 40 }, pronunciations: { items: 50, termChars: 40, sayAsChars: 80 }, knowledgeUrls: 10,
    companyName: 120, offer: 2000, greeting: 750, neverSay: 2000, spokenName: 80, instructions: 4000, knowledge: 12_000, knowledgeUrl: 2000,
  });

  // Each length: at the limit, and one over. An emoji counts for two, as in the app.
  const texts: [string, number, (t: string) => Record<string, unknown>, string][] = [
    ["companyName", 120, (t) => sale({ companyName: t }), "invalid_agent"],
    ["offer", 2000, (t) => sale({ offer: t }), "invalid_agent"],
    ["objective", 4000, (t) => sale({ objective: t }), "objective_too_long"],
    ["successRule", 4000, (t) => sale({ successRule: t }), "success_rule_too_long"],
    ["greeting", 750, (t) => sale({ greeting: t }), "invalid_agent"],
    ["neverSay", 2000, (t) => sale({ neverSay: t }), "invalid_agent"],
    ["spokenName", 80, (t) => sale({ advanced: { ...adv, spokenName: t } }), "invalid_agent"],
    ["instructions", 4000, (t) => sale({ advanced: { ...adv, instructions: t } }), "invalid_agent"],
    ["knowledge", 12_000, (t) => sale({ advanced: { ...adv, knowledge: t } }), "invalid_agent"],
    ["label", 120, (t) => sale({ questions: [q({ label: t })] }), "question_invalid:1"],
    ["option", 60, (t) => sale({ questions: [q({ options: [t] })] }), "question_invalid:1"],
    ["keyTerm", 40, (t) => sale({ voice: { ...VOICE, keyTerms: [t] } }), "invalid_agent"],
    ["term", 40, (t) => sale({ voice: { ...VOICE, pronunciations: [{ term: t, sayAs: "a" }] } }), "invalid_agent"],
    ["sayAs", 80, (t) => sale({ voice: { ...VOICE, pronunciations: [{ term: "a", sayAs: t }] } }), "invalid_agent"],
  ];
  for (const [name, max, make, refusal] of texts) {
    assert.equal(said(make("🌿".repeat(max / 2))), "ok", `${name}: at the limit`);
    assert.equal(said(make("🌿".repeat(max / 2) + "x")), refusal, `${name}: one over`);
    // What the database would refuse, or not give back as sent.
    const unkept = refusal.startsWith("question") ? refusal : "invalid_agent";
    for (const bad of ["a\0b", "a\ud83c", "\udf3f b"]) assert.equal(said(make(bad)), unkept, `${name}: ${JSON.stringify(bad)}`);
    const control = name === "companyName" || name === "greeting" ? "" : "\u0001";
    assert.equal(said(make(`עברית \u202e\u200d e\u0301 ${control}\ufffe`)), "ok", `${name}: unusual but storable`);
  }
  for (const greeting of ["Bonjour.\nUne minute ?", "A\r\nB\tC", "Le \"Jardin\" et \"\"", "« Oui »\u2028''oui''"]) assert.equal(said(sale({ greeting })), "ok", JSON.stringify(greeting));
  for (const greeting of ['A """ B', '""""', "A\rB", "A\u0001", "\u001b", "A\u0085B", "\u007f"]) assert.equal(said(sale({ greeting })), "invalid_agent", JSON.stringify(greeting));
  const many = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`);
  for (const [name, max, make, refusal] of [
    ["options", 20, (n: number) => sale({ questions: [q({ type: "choice", options: many(n) })] }), "question_invalid:1"],
    ["keyTerms", 50, (n: number) => sale({ voice: { ...VOICE, keyTerms: many(n) } }), "invalid_agent"],
    ["pronunciations", 50, (n: number) => sale({ voice: { ...VOICE, pronunciations: many(n).map((t) => ({ term: t, sayAs: t })) } }), "invalid_agent"],
    ["knowledgeUrls", 10, (n: number) => sale({ advanced: { ...adv, knowledgeUrls: many(n).map((t) => `https://example.com/${t}`) } }), "invalid_agent"],
  ] as const) {
    assert.equal(said(make(max)), "ok", `${name}: at the limit`);
    assert.equal(said(make(max + 1)), refusal, `${name}: one over`);
  }
  for (const url of ["", " ", "example.com", "ftp://example.com", "javascript:alert(1)", "https://", `https://example.com/${"x".repeat(2000)}`]) {
    assert.equal(said(sale({ advanced: { ...adv, knowledgeUrls: [url] } })), "invalid_agent", `address ${url.slice(0, 30)}`);
  }
  for (const t of ["", " a", "a "]) assert.equal(said(sale({ voice: { ...VOICE, keyTerms: [t] } })), "invalid_agent", "a term is trimmed and not empty");
  console.log("ok: every type, length and count; nothing is cut");
}

// ── Questions ────────────────────────────────────────────────────────────
{
  for (const bad of [
    null, "x", [], q({ key: null }), q({ key: "" }), q({ key: "Q1" }), q({ key: "1a" }), q({ key: "a-b" }), q({ key: "a\n" }), q({ key: "a".repeat(61) }), q({ key: "ok" }),
    q({ label: " " }), q({ type: "string" }), q({ required: undefined }), q({ options: null }), q({ options: [" "] }),
    q({ type: "choice" }), q({ type: "choice", options: ["a"] }), q({ type: "choice", options: ["a", "a"] }),
  ]) {
    assert.equal(said(sale({ questions: [q({ key: "ok" }), bad, null] })), "question_invalid:2", JSON.stringify(bad));
  }
  const sent = (keys: (string | undefined)[]) => keys.map((key) => ({ ...(key === undefined ? {} : { key }), label: "x", type: "text" as const, options: [], required: false }));
  const keys = (now: (string | undefined)[], held: string[] = []) => withKeys(sent(now), sent(held) as AgentQuestion[]).map((x) => x.key);
  assert.deepEqual(keys([undefined, undefined]), ["q1", "q2"]);
  assert.deepEqual(keys([undefined, "q7", "answer", undefined]), ["q8", "q7", "answer", "q9"]);
  assert.deepEqual(keys([undefined], ["q4"]), ["q5"], "the key of a removed question is not given again");
  console.log("ok: questions: each offence at its place; new keys never reuse one");
}

// ── Voices: the 13 on offer, by slug only ───────────────────────────────
for (const slug of VOICE_SLUGS) assert.equal(said(sale({ voice: { ...VOICE, voiceId: slug } })), "ok", slug);
for (const id of ["", "Liat", "marin", "voice-101", "voice-201", "constructor", "li\0at"]) assert.equal(said(sale({ voice: { ...VOICE, voiceId: id } })), "voice_not_available", id);

// ── The row: what a call reads, and back ─────────────────────────────────
{
  const row = (input: Record<string, unknown>, held: OutboundAgent | null = null) =>
    ({
      id: "00000000-0000-4000-8000-0000000000c3", userId: "u", toolsConfig: null, notifications: {}, channels: { phone: true },
      createdAt: new Date(0), updatedAt: new Date(0), ...held, ...rowFromAgent(valid(input), held),
    }) as unknown as OutboundAgent;
  const FR = "Bonjour, je suis une intelligence artificielle, l’assistant vocal de l’entreprise Exemple Jardins.";
  const EN = "Hello, I’m an artificial intelligence, Exemple Jardins’s voice assistant.";
  const a = row(full());
  assert.deepEqual(
    { name: a.name, agentName: a.agentName, voice: a.voice, language: a.language, greeting: a.greeting, noise: a.noiseReductionLevel, personality: a.personality, sources: a.knowledgeSources },
    { name: "Marc", agentName: "Marc", voice: "cedar", language: "fr", greeting: `${FR} Bonjour, ici Exemple Jardins.`, noise: 3, personality: { vitesse: 7, creativite: 2, reactivite: 9 }, sources: ["https://example.com/a"] },
  );
  assert.equal(a.knowledge, "Entreprise : Exemple Jardins\n\nCe que l’entreprise propose :\nCréation de jardins.\n\nOuvert le samedi.");
  assert.equal(a.instructions, `Reste bref.\n\nNe dis jamais :\nUn prix.\n\n${openingRules(FR)}`, "the rules come last");
  const back = ({ id: _i, updatedAt: _u, ...rest }: ReturnType<typeof agentFromRow>) => (void [_i, _u], rest);
  assert.deepEqual(back(agentFromRow(a)), full());

  // The least an agent holds, in English; the offer is said for a sale only.
  const b = row(sale({ purpose: "other", goal: null, objective: "Call back", successRule: "An answer", language: "en", offer: "Unused", greeting: "  ", neverSay: "" }));
  assert.equal(b.knowledge, "Company: Exemple Jardins");
  assert.deepEqual([b.instructions, b.greeting, b.language, b.agentName], [openingRules(EN), EN, "en", "Liat"]);
  const read = agentFromRow(b);
  assert.equal(read.language, "en");
  assert.deepEqual([read.offer, read.greeting, read.neverSay, read.advanced], ["Unused", null, null, null]);
  assert.equal(row(sale({ voice: { ...VOICE, voiceId: "noam" } })).agentName, "Noam", "without a name: its voice's");
  for (const speed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    assert.equal(row(full({ advanced: { ...(full().advanced as object), speed } })).personality.vitesse, speed);
  }

  // Saved again with another name, then in another language: the new sentence only, and the owner's words as they were.
  const said2 = (language: string, name: string) => openingSentence(language, name)!;
  for (const greeting of ["Bonjour {{name}} !\n Une minute ?", null, `${FR} Une minute ?`]) {
    let held = row(sale({ greeting }));
    const seen = [FR];
    assert.equal(held.greeting, greeting === null || greeting.startsWith(FR) ? greeting ?? FR : `${FR} ${greeting}`, "said once");
    assert.deepEqual(row(sale({ greeting }), held), held, "the same save twice: the same row");
    for (const [language, companyName] of [["fr", "Autre Exemple"], ["en", "Autre Exemple"]] as const) {
      held = row(sale({ greeting, language, companyName }), held);
      const now = said2(language, companyName);
      assert.equal(held.greeting, greeting === null ? now : `${now} ${greeting}`);
      assert.equal((held.personaConfig as { greeting: { text: string } }).greeting.text, held.greeting);
      if (!greeting?.startsWith(FR)) for (const old of seen) assert.ok(!JSON.stringify(held).includes(old), "nothing left of the old sentence");
      assert.ok(held.instructions.endsWith(openingRules(now)));
      assert.equal(agentFromRow(held).greeting, greeting, "the owner's words, never the sentence");
      seen.push(now);
    }
  }
  // An agent saved before the sentence: its column holds the owner's words alone.
  for (const [greeting, read] of [["Bonjour !", "Bonjour !"], ["", null]] as const) {
    const { greeting: _g, ...mission } = a.mission as Record<string, unknown>;
    void _g;
    const old = { ...a, greeting, mission } as OutboundAgent;
    assert.equal(agentFromRow(old).greeting, read);
    assert.equal(row(full({ greeting: read }), old).greeting, read ? `${FR} ${read}` : FR);
  }
  // The longest name and the longest greeting fit in the shared limit, and are read back whole.
  for (const language of ["fr", "en"]) {
    const input = sale({ language, companyName: "n".repeat(120), greeting: "g".repeat(750) });
    const r = row(input);
    assert.equal(r.greeting, `${said2(language, "n".repeat(120))} ${"g".repeat(750)}`);
    assert.ok(r.greeting.length <= 1000, `${language}: ${r.greeting.length}`);
    assert.deepEqual(currentOutboundPersona(r.personaConfig, r).greeting, { mode: "custom", text: r.greeting }, "a dashboard read gives what a call says");
    assert.equal(agentFromRow(r).greeting, "g".repeat(750));
  }
  console.log("ok: the first sentence follows the name and the language; the owner's words stay apart");

  // What the app does not send stays as stored.
  const persona = a.personaConfig as Record<string, unknown>;
  const kept = row(sale(), { ...a, personaConfig: { ...persona, aiDisclosure: { enabled: true, text: "" } } } as OutboundAgent);
  assert.deepEqual((kept.personaConfig as { aiDisclosure: unknown }).aiDisclosure, { enabled: true, text: "" });

  const engine = row(sale(), { ...a, voiceConfig: { ...(a.voiceConfig as object), engine: "openai" } } as OutboundAgent);
  assert.equal((a.voiceConfig as { engine: unknown }).engine, "auto");
  assert.equal((engine.voiceConfig as { engine: unknown }).engine, "openai");

  // ── The dashboard edits any agent but the app's ──
  for (const isAdmin of [false, true]) {
    for (const body of [{}, { name: "x" }, { mission: null }, { mission: { kind: "qualify_lead" } }, { voiceConfig: { patience: 1 } }]) {
      assert.deepEqual(planOutboundAgentPatch(body, a, isAdmin), { error: { status: 409, body: { error: "managed_in_app" } } }, JSON.stringify(body));
    }
    for (const mission of [null, { version: 1, kind: "qualify_lead", cold: true }]) assert.ok("set" in planOutboundAgentPatch({ name: "x" }, { ...a, mission }, isAdmin));
  }

  // ── The shared readers of the same column ──
  assert.equal(currentAgentMission(a.mission), null, "the app's shape reads as never set");
  assert.ok("error" in agentMissionUpdates({ mission: a.mission })!, "and is refused in a dashboard save");
  for (const kind of SALES_MISSIONS) {
    const m = { version: 1 as const, kind, cold: false };
    assert.equal(JSON.stringify(currentAgentMission(m)), JSON.stringify(m), "a mission valid before reads the same");
    assert.throws(() => agentFromRow({ ...a, mission: m }), "and is never read as the app's agent");
  }
  assert.throws(() => rowFromAgent(valid(sale()), { ...a, mission: { ...(a.mission as object), version: 2 } }), "an unreadable agent is not saved over");
  console.log("ok: the columns are coherent and read back; the two shapes of `mission` never mix");
}

// ── The body limit ───────────────────────────────────────────────────────
{
  const big = largest();
  assert.equal(said(big), "ok");
  const escaped = JSON.stringify({ agent: big, pausing: Number.MAX_SAFE_INTEGER }).replace(/[^\0-\x7f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
  assert.ok(escaped.length <= MAX_AGENT_BODY_BYTES, `the largest agent fits (${escaped.length} bytes)`);
  assert.ok(escaped.length > MAX_AGENT_BODY_BYTES * 0.75, `the limit is not far above it (${escaped.length} bytes)`);
  assert.equal(MAX_BODY_BYTES, 8 * 1024, "the other routes keep theirs");
  console.log(`ok: the largest agent is ${escaped.length} bytes, under the limit of ${MAX_AGENT_BODY_BYTES}`);
}

// ── The default texts ────────────────────────────────────────────────────
{
  const lines = (["fr", "en"] as const).flatMap((language) =>
    (["sell_or_qualify", "confirm_or_remind", "survey", "other"] as const).map((purpose) => {
      const { objective, successRule } = PURPOSE_DEFAULTS[language][purpose];
      return [language, purpose, objective, successRule].join("\t");
    }),
  );
  assert.equal(createHash("sha256").update(lines.join("\n"), "utf8").digest("hex"), "536a9b98594b27d708df08f7498ec70921a8cf9aea40d8bac10b2fbcd94f280d");
  console.log("ok: the default texts are the app's, word for word");
}
// ── Every writer of the agents' table knows of the app's agents ──────────
{
  // file → its writes, and what it must hold: the check itself, or the function that does it.
  const WRITERS: Record<string, [writes: number, holds: string]> = {
    "app/api/dashboard/outbound-agents/route.ts": [1, "normalizeAgentFields(body)"], // creates; the mark is not a field
    "app/api/dashboard/outbound-agents/[id]/route.ts": [1, "planOutboundAgentPatch(body, agent, isAdmin)"], // edits
    "lib/tools/write.ts": [1, "isCallCentresAppAgent(row.mission)"],
    "lib/call-centres-api/agent.ts": [2, "APP_MARK"],
    "lib/call-centres-api/dial-check.ts": [2, "isCallCentresAppAgent(agent.mission)"], // deletes one of the app, not during its calls; any other
    "scripts/outbound-tools-check.ts": [1, ""], // a manual check on its own mock agent
  };
  const WRITE = /\.(?:update|insert|delete)\(\s*(?:\w+\.)?outboundAgents\b|\b(?:update|insert\s+into|delete\s+from)\s+(?:"?public"?\.)?"?(?:outbound_agents\b|\$\{\s*(?:\w+\.)?outboundAgents\b)/gi;
  // The table under another name would hide a write from WRITE.
  const RENAMED = /\boutboundAgents\s+as\s+\w|\boutboundAgents\s*:\s*\w+\s*\}|(?<![=!<>])=\s*(?:\w+\.)?outboundAgents\s*[;,\n]/;
  for (const s of ["import { outboundAgents as oa } from", "const t = outboundAgents;", "const { outboundAgents: oa } = schema"]) assert.match(s, RENAMED);
  const found: Record<string, number> = {};
  for (const file of execFileSync("git", ["ls-files", "-co", "--exclude-standard", "app", "lib", "scripts"], { encoding: "utf8" }).split("\n")) {
    if (!/\.(ts|tsx|mjs|js)$/.test(file) || file.startsWith("scripts/tests/") || !existsSync(file)) continue;
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(src, RENAMED, `${file}: use outboundAgents under its own name, so that this test sees its writes`);
    const n = src.match(WRITE)?.length ?? 0;
    if (n) found[file] = n;
  }
  assert.deepEqual(
    found,
    Object.fromEntries(Object.entries(WRITERS).map(([f, [n]]) => [f, n])),
    "a new write to outbound_agents: refuse the agents of the call-centres app (isCallCentresAppAgent), then add it here",
  );
  for (const [file, [, holds]] of Object.entries(WRITERS)) assert.ok(readFileSync(file, "utf8").includes(holds), `${file}: ${holds}`);
  console.log("ok: every writer of the agents' table is known, and refuses the app's agents or says why not");
}

// ── The dashboard's page ─────────────────────────────────────────────────
{
  const view = readFileSync("app/[locale]/dashboard/campaigns/agents/managed-agent-view.tsx", "utf8");
  assert.doesNotMatch(view, /fetch\(|saveCta|LiveTest|<input|<textarea/, "read only: no save, no test");
  for (const locale of ["en", "fr", "he"]) {
    const m = (JSON.parse(readFileSync(`messages/${locale}.json`, "utf8")) as { DashboardCampaigns: Record<string, string> }).DashboardCampaigns;
    for (const key of ["agentManagedTitle", "agentManagedBody"]) assert.ok(m[key]?.trim(), `${locale}: ${key}`);
  }
}

console.log("ALL CALL-CENTRES AGENT TESTS PASSED");
