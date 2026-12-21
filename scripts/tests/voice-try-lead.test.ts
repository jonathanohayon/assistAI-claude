// The vox real-voice try on the REALTIME engine (lib/voice-try/seed.ts,
// lib/voice-try/account.ts): the try connector in « lead » mode (Tamara's
// model talks, the sample agent is the client agent it asks), the try's voice
// constant on the try's engine, a MINIMAL company sheet valid against the
// knowledge contract, the content rules in fr AND en, and the OLD-shape rows
// (connector in « voice » mode) reported as their own drift kind with the
// visitor's 503 unchanged.
// Behavioural where possible: the session instructions are built by THE
// inbound builder (lib/agent/session-instructions.ts, what
// lib/agent/session-config/inbound.ts serves) from the seeded row; the
// greeting by THE greeting function (lib/ai-disclosure.ts effectiveGreeting);
// the mic test's voice by THE shared edit, over the seeded connector voice.
// No DB, no network. Mock data only (documentation IPs, example.com hosts).
// The DB side (ensureTryAccount on a throwaway Postgres, the OLD rows → the
// drift kind with nothing written): scripts/tests/voice-try-db.test.ts.
// Run with:  npx tsx scripts/tests/voice-try-lead.test.ts

import assert from "node:assert/strict";
import net from "node:net";

import type { VoiceTestCallDeps } from "../../lib/live-test/voice-test-call";
import type { RateLimitLedger } from "../../lib/rate-limit-db-core";
import type { EnsureTryAccountResult } from "../../lib/voice-try/account";
import type { VoiceTryConsumeArgs, VoiceTryDeps, VoiceTryEvent } from "../../lib/voice-try/handler";

// NETWORK BLOCKED before any module that could open a connection is imported
// (every runtime import below is dynamic, inside main): fetch and raw sockets
// throw AND are recorded; the run FAILS if any attempt was made, even one a
// fail-open path swallowed.
const networkAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  networkAttempts.push(`fetch ${String(input)}`);
  throw new Error(`network disabled in voice-try-lead: ${String(input)}`);
}) as typeof fetch;
net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
  networkAttempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("network disabled in voice-try-lead: socket connect");
} as typeof net.Socket.prototype.connect;

for (const k of Object.keys(process.env)) assert.ok(!k.startsWith("LIVEKIT"), "run without any signer env");

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

async function main() {
  const { DEFAULT_VOICE_V2 } = await import("tamara-voice");
  const { DEFAULT_PROMPT_BLOCK_ORDER } = await import("../../lib/agent-prompt-defaults");
  const { inboundSessionInstructions } = await import("../../lib/agent/session-instructions");
  const { effectiveGreeting } = await import("../../lib/ai-disclosure");
  const { parseCompanySheet } = await import("../../lib/knowledge/contract");
  const { PLANS } = await import("../../lib/plans");
  const { mintVoiceTryToken } = await import("../../lib/live-test/mint");
  const { voiceTestVoiceSafely } = await import("../../lib/live-test/voice-test-call");
  const { decideRateLimit, refundRateLimitEntry } = await import("../../lib/rate-limit-db-core");
  const { SAMPLE_AGENT_URL } = await import("../../lib/sample-agent");
  const { voiceSchema } = await import("../../lib/voice/contract");
  const { effectiveCallLanguage } = await import("../../lib/voice/engine");
  const { tryAgentConfigMatches, tryConnectorMatches, tryRowsOldMode } = await import("../../lib/voice-try/account");
  const { handleVoiceTry } = await import("../../lib/voice-try/handler");
  const { servedGreetingFallbackTemplate } = await import("../../lib/voice-try/greeting-fallback");
  const { TRY_ACCOUNT_ID, TRY_AGENT_CONFIG_ID, TRY_CONNECTOR_ID } = await import("../../lib/voice-try/ids");
  const { VOICE_TRY_LOCALES } = await import("../../lib/voice-try/policy");
  const { sameJson, VOICE_TRY_BUSINESS, VOICE_TRY_CONNECTOR_MODE, VOICE_TRY_ENGINE, VOICE_TRY_OPENING, VOICE_TRY_VOICE, voiceTrySeed } = await import("../../lib/voice-try/seed");

  // The content rules, one sentence each, per language (presence in the SERVED text).
  const RULES = {
    fr: {
      opening: VOICE_TRY_OPENING.fr,
      onlyAbout: "Tu parles uniquement de Comptoir Exemple, du café et de ce que fait Tamara.",
      declineOne: "Pour toute autre demande, dis en une seule phrase que, dans cette démo, tu ne parles que de Comptoir Exemple et de Tamara, puis reviens à la démo.",
      noPersonalData: "Ne collecte jamais de données personnelles : ne demande ni nom, ni numéro, ni e-mail. Si la personne donne son nom ou un numéro, ne le répète pas et ne demande rien de plus.",
      demoOnce: "Tu ne redis plus ensuite que c'est une démo.",
      pricing: "Si on te demande comment avoir Tamara ou combien ça coûte : dis que l'on peut créer un compte et l'essayer gratuitement sur ce site, et que les tarifs sont sur la page Tarifs. Ne cite aucun prix de Tamara.",
      firstNothingBefore: `Ta toute première réponse est cette phrase, mot pour mot, sans rien dire avant : « ${VOICE_TRY_OPENING.fr} »`,
    },
    en: {
      opening: VOICE_TRY_OPENING.en,
      onlyAbout: "You only talk about Comptoir Exemple, coffee and what Tamara does.",
      declineOne: "For any other request, say in one sentence that in this demo you only talk about Comptoir Exemple and Tamara, then return to the demo.",
      noPersonalData: "Never collect personal data: never ask for a name, a number or an e-mail. If the caller gives their name or a number, don't repeat it and don't ask for anything more.",
      demoOnce: "After that, you never say again that this is a demo.",
      pricing: "If asked how to get Tamara or what it costs: say they can create an account and try it for free on this website, and that prices are on the Pricing page. Never quote a price for Tamara.",
      firstNothingBefore: `Your very first reply is this sentence, word for word, with nothing said before it: "${VOICE_TRY_OPENING.en}"`,
    },
  } as const;

  /** The seeded agent_configs row as the call path reads it (the columns the builder takes). */
  function seededConfigRow() {
    const s = voiceTrySeed();
    return {
      inheritAdminGlobals: s.agentConfig.inheritAdminGlobals as boolean,
      primaryLanguage: s.agentConfig.primaryLanguage,
      personaConfig: null,
      business: s.agentConfig.business,
      instructions: s.agentConfig.instructions,
      knowledge: [],
    };
  }

  // Admin per-plan blocks written for a real receptionist (mock text): the try must NOT inherit them.
  const ADMIN_MOCK = "MOCK_ADMIN_BLOCK: take a message, ask the caller's name and phone number.";
  const directives = {
    globalByPlan: { essential: ADMIN_MOCK },
    spokenTimeByPlan: { essential: ADMIN_MOCK },
    spokenPhoneByPlan: { essential: ADMIN_MOCK },
    hangupByPlan: { essential: ADMIN_MOCK },
    configBlocksByPlan: { essential: ADMIN_MOCK },
    blockOrderByPlan: { essential: [...DEFAULT_PROMPT_BLOCK_ORDER] },
    capabilitiesByPlan: {},
  };
  const served = (config: ReturnType<typeof seededConfigRow>, language: "fr" | "en") =>
    inboundSessionInstructions({
      config,
      planKey: "essential",
      directives,
      capabilities: { calendar: false, crm: false, orders: false },
      callLanguage: { primary: language, spoken: [language] },
    });

  /** The handler with in-memory limiter and a fake ensure (the same shape as voice-try.test.ts). */
  function world(ensure: () => Promise<EnsureTryAccountResult>) {
    const ledgers: Record<string, RateLimitLedger> = {};
    const reports: VoiceTryEvent[] = [];
    const minted: { locale: string }[] = [];
    const clock = 1_800_000_000_000;
    const deps: VoiceTryDeps = {
      env: {
        SITE_HOSTS: "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com",
        SITE_PROXY_SECRET: "vtl-mock-proxy-secret",
        AUTH_SECRET: "vtl-mock-auth-secret",
        VOICE_TRY: "on",
      },
      consume: async (a: VoiceTryConsumeArgs) => {
        const d = decideRateLimit(ledgers[a.bucket] ?? {}, a.accountId, clock, a, { withCount: a.withCount, withAt: a.withAt });
        ledgers[a.bucket] = d.next;
        return d.result;
      },
      refund: async (r) => {
        const d = refundRateLimitEntry(ledgers[r.bucket] ?? {}, r.accountId, r.at);
        ledgers[r.bucket] = d.next;
        return d.refunded;
      },
      ensureAccount: ensure,
      configured: () => true,
      mint: async (input) => {
        minted.push(input);
        return mintVoiceTryToken({ url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" }, input);
      },
      report: async (e) => {
        reports.push(e);
      },
    };
    const call = async () => {
      const req = new Request("https://aitamara.example.com/api/public/voice-try", {
        method: "POST",
        headers: {
          host: "aitamara.example.com",
          "content-type": "application/json",
          origin: "https://vox.aitamara.example.com",
          "x-tamara-site-host": "vox.aitamara.example.com",
          "x-tamara-site-proxy-secret": "vtl-mock-proxy-secret",
          "x-tamara-client-ip": "198.51.100.40",
        },
        body: JSON.stringify({ locale: "fr" }),
      });
      const res = await handleVoiceTry(req, deps);
      const text = await res.text();
      await new Promise((r) => setImmediate(r));
      return { status: res.status, json: text ? (JSON.parse(text) as Record<string, unknown>) : null };
    };
    return { call, reports, minted, ledgers };
  }

  // ── The seed ────────────────────────────────────────────────────────────
  await test("the seed: connector in LEAD mode, the voice constant on the engine constant (OpenAI Realtime, marin), a valid v1 voice", () => {
    const s = voiceTrySeed();
    assert.equal(VOICE_TRY_CONNECTOR_MODE, "lead");
    assert.equal(s.connector.mode, "lead");
    assert.equal(VOICE_TRY_VOICE, "marin");
    assert.equal(VOICE_TRY_ENGINE, "openai");
    assert.equal(s.connector.voiceConfig.voiceId, VOICE_TRY_VOICE);
    assert.equal(s.connector.voiceConfig.engine, VOICE_TRY_ENGINE);
    assert.equal(s.agentConfig.voice, VOICE_TRY_VOICE, "the account's voice column: the same constant");
    const v = voiceSchema.safeParse(s.connector.voiceConfig);
    assert.ok(v.success, "the stored voice is a valid voice contract v1");
    // A fresh object per call: a caller can't mutate the next seed.
    assert.notEqual(voiceTrySeed().connector.voiceConfig, s.connector.voiceConfig);
  });

  await test("the seed: the company sheet is valid against the knowledge contract, MINIMAL (no service, no price), names the sample's fictional business; the business JSON the calls read is the same sheet", () => {
    const s = voiceTrySeed();
    const p = parseCompanySheet(s.companySheet);
    assert.ok(p.ok, p.ok ? "" : p.error);
    assert.equal(s.companySheet.services.length, 0);
    assert.equal(s.companySheet.locations.length, 0);
    for (const lang of VOICE_TRY_LOCALES) assert.ok(s.companySheet.identity.name.includes(VOICE_TRY_BUSINESS[lang]), lang);
    assert.equal(s.agentConfig.business.identity.name, s.companySheet.identity.name);
    assert.equal(s.agentConfig.business.knowledgeBase, s.companySheet.notes);
  });

  await test("the seed agrees with the sample agent: the business it names in fr and en is the sample's own (its SHOP)", async () => {
    const { SHOP } = await import("../../lib/sample-agent-coffee");
    for (const lang of VOICE_TRY_LOCALES) {
      assert.equal(VOICE_TRY_BUSINESS[lang], SHOP[lang], `sample ${lang}`);
      assert.match(VOICE_TRY_OPENING[lang], lang === "fr" ? /^Bonjour, je suis Tamara, une voix d'intelligence artificielle\. Ceci est une démo/ : /^Hello, I'm Tamara, an AI voice\. This is a demo/, `opening ${lang}: the AI voice disclosed first, then the demo (Jonathan's words)`);
    }
  });

  // ── The content, as SERVED ──────────────────────────────────────────────
  for (const lang of ["fr", "en"] as const) {
    await test(`the served instructions (${lang} call): the opening line (business + demo + AI voice), only-about, the one-sentence decline, no personal data, demo said once; the sheet's business named`, () => {
      const text = served(seededConfigRow(), lang);
      for (const [rule, sentence] of Object.entries(RULES[lang])) assert.ok(text.includes(sentence), `${lang}: ${rule}`);
      assert.ok(/\b(AI|IA)\b|intelligence artificielle/.test(VOICE_TRY_OPENING[lang]), "the opening says it is an AI voice");
      assert.ok(/démo|demo/.test(VOICE_TRY_OPENING[lang]), "the opening says it is a demo");
      assert.ok(text.includes("Comptoir Exemple"), "the company sheet reaches the prompt (knowledge block)");
      assert.ok(text.includes(`[${lang.toUpperCase()}]`) || text.includes(lang === "fr" ? "SI L'APPEL EST EN FRANÇAIS" : "IF THE CALL IS IN ENGLISH"));
    });
  }

  await test("the served instructions inherit NO admin per-plan block (a receptionist's « take a message »); presence control: the same row with inheritAdminGlobals on carries it", () => {
    const text = served(seededConfigRow(), "en");
    assert.ok(!text.includes("MOCK_ADMIN_BLOCK"), "no admin block");
    const control = served({ ...seededConfigRow(), inheritAdminGlobals: true }, "en");
    assert.ok(control.includes("MOCK_ADMIN_BLOCK"), "presence: the sensor sees an admin block");
  });

  await test("the greeting served to the worker is EMPTY (nothing spoken literally in the account's language): the model's first reply is the opening line; presence control: the disclosure ON would add a French sentence", () => {
    const s = voiceTrySeed();
    const cfg = {
      greetingInstructions: s.agentConfig.greetingInstructions,
      agentName: "Tamara",
      primaryLanguage: s.agentConfig.primaryLanguage,
      aiDisclosureEnabled: s.agentConfig.aiDisclosureEnabled as boolean,
      aiDisclosureText: "",
    };
    assert.equal(effectiveGreeting(cfg, "Essai voix (site vox)"), "");
    const control = effectiveGreeting({ ...cfg, aiDisclosureEnabled: true }, "Essai voix (site vox)");
    assert.ok(control.length > 0 && /intelligence artificielle/.test(control), "presence: disclosure ON = a French sentence");
  });

  await test("the per-plan greeting template (an admin's « Bonjour, cabinet X » on every plan) is NEVER served to the try account (any id case): its served greeting and fallback stay empty, so its first line is its instructions' opening line; presence control: another account on the same plan IS served it", () => {
    // Keyed by the REAL plan keys (lib/plans.ts PLANS; an unknown stored plan resolves to PLANS[0]).
    const byPlan = Object.fromEntries(PLANS.map((p) => [p.key, "Bonjour, cabinet X"]));
    for (const p of PLANS) {
      assert.equal(servedGreetingFallbackTemplate(TRY_ACCOUNT_ID, byPlan, p.key), "", p.key);
      assert.equal(servedGreetingFallbackTemplate(TRY_ACCOUNT_ID.toUpperCase(), byPlan, p.key), "", `${p.key} (upper-case id)`);
      assert.equal(servedGreetingFallbackTemplate("00000000-0000-4000-8000-000000000001", byPlan, p.key), "Bonjour, cabinet X", `presence: a customer on ${p.key} gets the template`);
    }
    assert.equal(servedGreetingFallbackTemplate("00000000-0000-4000-8000-000000000001", {}, PLANS[0].key), "");
    // What the worker then does (agent.ts: empty greeting + empty template → generateReply() with no
    // override): the try's first line is the opening line its served instructions impose.
    assert.ok(served(seededConfigRow(), "fr").includes(RULES.fr.firstNothingBefore));
  });

  // ── The voice path of the try (the mic test edit over the SEEDED voice) ──
  await test("the session's test voice over the SEEDED connector voice: the minted language served (fr / en), the voice stays the constant on the constant engine", async () => {
    const seeded = voiceTrySeed().connector.voiceConfig;
    for (const locale of VOICE_TRY_LOCALES) {
      const t = await mintVoiceTryToken({ url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" }, { locale });
      const claims = JSON.parse(Buffer.from(t.token.split(".")[1], "base64url").toString("utf8")) as { metadata: string };
      const meta = JSON.parse(claims.metadata) as { connectorId: string; profile: Record<string, unknown> };
      const deps: VoiceTestCallDeps = {
        view: async () => ({ engine: "openai", model: "mock-model" }),
        accountVoice: async () => DEFAULT_VOICE_V2,
        opened: async () => ({}),
        connector: async (u, c) => (u === TRY_ACCOUNT_ID && c === TRY_CONNECTOR_ID ? { voiceConfig: seeded } : null),
      };
      const out = await voiceTestVoiceSafely({ marker: { connectorId: meta.connectorId, profile: meta.profile }, userId: TRY_ACCOUNT_ID, routedConnectorId: TRY_CONNECTOR_ID, deps });
      assert.ok(out, `${locale}: the test voice applies`);
      assert.equal(effectiveCallLanguage(out!.v2, "fr").language, locale);
      assert.equal(out!.v1.voiceId, VOICE_TRY_VOICE, `${locale}: the voice`);
      assert.equal(out!.v1.engine, VOICE_TRY_ENGINE, `${locale}: the engine`);
    }
  });

  // ── The rows' checks ────────────────────────────────────────────────────
  const seed = voiceTrySeed();
  const newConn = { userId: TRY_ACCOUNT_ID, url: SAMPLE_AGENT_URL, mode: "lead", enabled: true, deletedAt: null, phoneNumberId: null, secret: "sealed", voiceConfig: seed.connector.voiceConfig };
  const oldConn = { ...newConn, mode: "voice", voiceConfig: null };

  await test("tryConnectorMatches: the NEW row matches (jsonb key order ignored); the OLD row (voice mode, no voice) does not; another voice / engine does not", () => {
    assert.equal(tryConnectorMatches(newConn), true);
    const reordered = JSON.parse(JSON.stringify(seed.connector.voiceConfig, Object.keys(seed.connector.voiceConfig).reverse()));
    assert.equal(tryConnectorMatches({ ...newConn, voiceConfig: { ...reordered, advanced: seed.connector.voiceConfig.advanced } }), true, "key order");
    assert.equal(tryConnectorMatches(oldConn), false, "old");
    for (const v of [{ voiceId: "cedar" }, { engine: "auto" }, { engine: "xai" }]) {
      assert.equal(tryConnectorMatches({ ...newConn, voiceConfig: { ...seed.connector.voiceConfig, ...v } }), false, JSON.stringify(v));
    }
    assert.equal(tryConnectorMatches({ ...newConn, voiceConfig: null }), false, "no voice");
  });

  await test("tryAgentConfigMatches: the seeded row matches; each edited field is a drift (the old neutral persona included)", () => {
    const row = { id: TRY_AGENT_CONFIG_ID, agentName: "Tamara", ...seed.agentConfig };
    assert.equal(tryAgentConfigMatches(row), true);
    const edits: Record<string, unknown>[] = [
      { id: "00000000-0000-4000-8000-000000000001" },
      { instructions: "Tu es Tamara, l'assistante vocale de l'entreprise : tu réponds au téléphone à sa place." },
      { greetingInstructions: "Bonjour !" },
      { primaryLanguage: "en" },
      { agentName: "" },
      { voice: "cedar" },
      { aiDisclosureEnabled: true },
      { inheritAdminGlobals: true },
      { business: { identity: { name: "", tagline: "", email: "" }, centres: [], services: [] } },
    ];
    for (const e of edits) assert.equal(tryAgentConfigMatches({ ...row, ...e } as never), false, JSON.stringify(e));
    assert.equal(tryAgentConfigMatches(undefined), false);
  });

  await test("tryRowsOldMode: the ONE try connector in « voice » mode = the OLD rows; presence control: the new (lead) row, another id, two rows are not", () => {
    assert.equal(tryRowsOldMode([{ id: TRY_CONNECTOR_ID, mode: "voice" }]), true);
    assert.equal(tryRowsOldMode([{ id: TRY_CONNECTOR_ID, mode: "lead" }]), false);
    assert.equal(tryRowsOldMode([{ id: "00000000-0000-4000-8000-000000000002", mode: "voice" }]), false);
    assert.equal(tryRowsOldMode([{ id: TRY_CONNECTOR_ID, mode: "voice" }, { id: "00000000-0000-4000-8000-000000000002", mode: "lead" }]), false);
    assert.equal(tryRowsOldMode([]), false);
  });

  await test("sameJson: key order ignored, values compared; presence control: a changed value differs", () => {
    assert.equal(sameJson({ a: 1, b: { c: [1, { d: 2, e: 3 }] } }, { b: { c: [1, { e: 3, d: 2 }] }, a: 1 }), true);
    assert.equal(sameJson({ a: 1 }, { a: 2 }), false);
    assert.equal(sameJson(null, {}), false);
    assert.equal(sameJson([1, 2], [2, 1]), false);
  });

  // ── The OLD rows → the route: the visitor's 503, the admin-visible kind ──
  await test("OLD rows (ensure → try_rows_old_mode) → the visitor's 503 unavailable unchanged, NO token, ONE voice_try_account_drift { tables: [try_rows_old_mode] }, every count given back; presence control: matching rows → 200", async () => {
    const w = world(async () => ({ ok: false, drift: ["try_rows_old_mode"] }));
    const r = await w.call();
    assert.equal(r.status, 503);
    assert.deepEqual(r.json, { error: "unavailable" });
    assert.equal(w.minted.length, 0);
    assert.deepEqual(w.reports, [{ event: "voice_try_account_drift", metadata: { tables: ["try_rows_old_mode"] } }]);
    for (const [bucket, ledger] of Object.entries(w.ledgers)) {
      assert.equal(Object.values(ledger).reduce((n, l) => n + l.length, 0), 0, `${bucket}: refunded`);
    }
    const ok = world(async () => ({ ok: true }));
    const r2 = await ok.call();
    assert.equal(r2.status, 200);
    assert.equal(ok.reports.length, 0);
    assert.equal(ok.minted.length, 1);
  });

  assert.deepEqual(networkAttempts, [], "no network attempt during the run");
  console.log(`voice-try-lead: ${passed} ok`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
