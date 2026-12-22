// The browser tests' account gate, end to end without a database:
//   1. lib/live-test/account-gate.ts over the calls' REAL rule (inboundTrialRefusal, the row and the count injected):
//      ended / paused / out of minutes → trial_ended; a deferred trial → trial_not_started; expired past its grace →
//      subscription_expired; controls: running trial, paid, in grace, admin → null; outbound: the expiry only;
//   2. both token routes: a refusal = 403 + the fixed code, NOTHING counted, NOTHING minted; controls: served → 200;
//      a gate that throws never mints (and never names an account cause);
//   3. the browser: the route's code → the card's true sentence + the link, checkout open / closed / no contact,
//      fr / en / he; controls: a real outage keeps the generic sentence, no link;
//   4. the engine line: GPT-Live selected → the card names the engine the mic test runs on.
// NETWORK: fetch, sockets and DNS are blocked BEFORE any import below; any attempt fails the test.
// Run with:  npx tsx scripts/tests/test-account-gate.test.ts

import assert from "node:assert/strict";
import dns from "node:dns";
import { readFileSync } from "node:fs";
import Module from "node:module";
import net from "node:net";
import { join } from "node:path";

import type { BrowserVoiceView } from "../../lib/voice/connector-voice-view";

const attempts: string[] = [];
globalThis.fetch = (async (u: unknown) => {
  attempts.push(`fetch ${String(u)}`);
  throw new Error("test: no network");
}) as typeof fetch;
net.Socket.prototype.connect = function (this: net.Socket) {
  attempts.push("socket");
  throw new Error("test: no socket");
} as typeof net.Socket.prototype.connect;
(dns as { lookup: unknown }).lookup = () => {
  attempts.push("dns");
  throw new Error("test: no DNS");
};
delete process.env.DATABASE_URL;
(Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};

const ROOT = join(__dirname, "..", "..");
const DAY = 86_400_000;
const NOW = new Date("2026-12-22T10:00:00.000Z");
const ago = (d: number) => new Date(NOW.getTime() - d * DAY);
const UID = "00000000-0000-4000-8000-0000000ca11e";
const CONN = "00000000-0000-4000-8000-00000000c0a1";
const CODES = ["trial_ended", "trial_not_started", "subscription_expired"] as const;

async function main() {
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { NextRequest } = await import("next/server");
  const { testAccountRefusal } = await import("../../lib/live-test/account-gate");
  const { callMeAccountRefusal } = await import("../../lib/call-me-gate");
  const { TRIAL_SECONDS_LIMIT } = await import("../../lib/trial");
  const { TEST_ACCOUNT_ERRORS } = await import("../../lib/live-test/policy");
  const { handleVoiceTestSession } = await import("../../lib/live-test/voice-test");
  const { handleLiveTestToken } = await import("../../lib/live-test/handler");
  const { testAccountAction } = await import("../../lib/grace-banner");
  const { createVoxStartTest } = await import("../../components/voice-module-adapters/vox-test");
  const { receptionTestFailure } = await import("../../components/voice-module-adapters/reception-test");
  const { liveTestErrorFromResponse } = await import("../../components/live-test/live-test-error");
  const { TestCardView } = await import("../../components/voice-module/TestCard");
  const { TestEngineLine } = await import("../../components/voice-module/notes");
  const { TEST_CARD_MESSAGES, ACCOUNT_REFUSAL_REASONS, toVoiceTestFailure } = await import("../../components/voice-module/test-messages");
  type Failure = ReturnType<typeof toVoiceTestFailure>;

  // ── 1. The rule ───────────────────────────────────────────────────────────
  type User = { subscriptionStatus: string; trialEndsAt?: Date | null; paidUntil?: Date | null; role?: string; site?: string };
  let deferredAsked = 0;
  const gate = (u: User, o: { seconds?: number; deferred?: boolean; outboundExpired?: boolean } = {}) => ({
    inbound: (id: string) =>
      callMeAccountRefusal(
        id,
        {
          loadUser: async () => ({ id, trialEndsAt: null, paidUntil: null, role: "user", trialRestartedAt: null, site: "vox", ...u }),
          countSeconds: async () => o.seconds ?? 0,
        },
        NOW,
      ),
    outboundExpired: async () => o.outboundExpired ?? false,
    trialDeferred: async () => {
      deferredAsked++;
      return o.deferred ?? false;
    },
  });
  const cases: Array<[string, ReturnType<typeof gate>, string | null]> = [
    ["trial past its end", gate({ subscriptionStatus: "trialing", trialEndsAt: ago(1) }), "trial_ended"],
    ["trial paused", gate({ subscriptionStatus: "trial_paused", trialEndsAt: ago(1) }), "trial_ended"],
    ["trial out of minutes", gate({ subscriptionStatus: "trialing", trialEndsAt: ago(-5) }, { seconds: TRIAL_SECONDS_LIMIT }), "trial_ended"],
    ["trial deferred (never started)", gate({ subscriptionStatus: "trial_paused", trialEndsAt: ago(1) }, { deferred: true }), "trial_not_started"],
    ["expired past the grace", gate({ subscriptionStatus: "expired", paidUntil: ago(10) }), "subscription_expired"],
    ["CONTROL running trial", gate({ subscriptionStatus: "trialing", trialEndsAt: ago(-5) }, { seconds: 60 }), null],
    ["CONTROL paid", gate({ subscriptionStatus: "active" }), null],
    ["CONTROL expired, in grace", gate({ subscriptionStatus: "expired", paidUntil: ago(1) }), null],
    ["CONTROL admin", gate({ subscriptionStatus: "trial_paused", trialEndsAt: ago(1), role: "admin" }), null],
    ["CONTROL leads (no account trial)", gate({ subscriptionStatus: "trialing", trialEndsAt: ago(1), site: "leads" }), null],
  ];
  for (const [name, d, want] of cases) assert.equal(await testAccountRefusal(UID, "inbound", d), want, name);
  assert.equal(deferredAsked, 4, "the deferred read runs only for a refused trial");
  const ended = gate({ subscriptionStatus: "trial_paused", trialEndsAt: ago(1) });
  assert.equal(await testAccountRefusal(UID, "outbound", ended), null, "an outbound agent's test is never refused on the trial (its config is not)");
  assert.equal(await testAccountRefusal(UID, "outbound", gate({ subscriptionStatus: "expired" }, { outboundExpired: true })), "subscription_expired");
  const src = readFileSync(join(ROOT, "lib/live-test/account-gate.ts"), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.ok(/callMeAccountRefusal\(/.test(src) && /expiredGraceRefused\(/.test(src), "the calls' own gates are asked");
  assert.ok(!/trialEndsAt|TRIAL_SECONDS|paidUntil|subscriptionStatus/.test(src), "no copy of the rule");
  assert.deepEqual([...TEST_ACCOUNT_ERRORS], [...CODES]);
  assert.deepEqual([...ACCOUNT_REFUSAL_REASONS], [...CODES], "the module's reasons = the server's codes");
  console.log("✓ 1. the calls' own rule → three fixed codes; running / paid / in grace / admin / leads served");

  // ── 2. Both routes ────────────────────────────────────────────────────────
  const TOKEN = { url: "wss://mock.invalid", token: "t", roomName: "r", identity: "i" };
  type Refusal = () => Promise<(typeof CODES)[number] | null>;
  const vox = async (accountRefusal: Refusal, enabled = true) => {
    const log: string[] = [];
    const run = handleVoiceTestSession(
      new Request("http://localhost/api/vox/mic-session", { method: "POST", body: JSON.stringify({ connectorId: CONN, profile: {} }) }),
      {
        env: { VOX_MIC_TEST: "on" },
        session: async () => ({ userId: UID, email: null }),
        accountSite: async () => "vox",
        findConnector: async () => ({ id: CONN, mode: "lead", enabled, voiceConfig: null }),
        accountRefusal,
        edit: {
          view: async () => ({ engine: "openai", model: "mock-model" }),
          accountVoice: async () => (await import("tamara-voice")).DEFAULT_VOICE_V2,
          opened: async () => ({}),
        },
        configured: () => true,
        consume: async (a) => (log.push(`count ${a.bucket}`), { ok: true }) as never,
        mint: async () => (log.push("mint"), TOKEN),
        logLimiterError: async () => {},
        logGlobalCap: async () => {},
      },
    );
    return { run, log };
  };
  const reception = async (accountRefusal: (u: string, k: "inbound" | "outbound") => Promise<(typeof CODES)[number] | null>, body: unknown = {}) => {
    const log: string[] = [];
    const run = handleLiveTestToken(new NextRequest("http://localhost/api/live-test/token", { method: "POST", body: JSON.stringify(body) }), {
      session: async () => ({ userId: UID, email: null }),
      configured: () => true,
      resolveScope: async (me, as) => ({ userId: as ?? me }),
      outboundGate: async () => null,
      accountRefusal,
      claim: async () => (log.push("count"), { ok: true }) as never,
      findOutboundAgent: async (id) => id,
      mint: async () => (log.push("mint"), TOKEN),
      receptionDraftRow: async () => assert.fail("a refused account's voice is never read"),
      mintReceptionDraft: async () => (log.push("mint draft"), TOKEN),
      logLimiterError: async () => {},
    });
    return { run, log };
  };
  for (const code of CODES) {
    for (const [name, r] of [
      ["vox", await vox(async () => code)],
      ["vox, agent switched off", await vox(async () => code, false)],
      ["reception", await reception(async () => code)],
      ["reception draft", await reception(async () => code, { profile: { style: { speed: 3 } } })],
      ["reception outbound agent", await reception(async () => code, { agentId: CONN })],
    ] as const) {
      const res = await r.run;
      assert.equal(res.status, 403, `${name} ${code}`);
      assert.deepEqual(await res.json(), { error: code }, `${name}: the code alone`);
      assert.deepEqual(r.log, [], `${name} ${code}: nothing counted, nothing minted`);
    }
  }
  for (const [name, r, n] of [["vox", await vox(async () => null), 4], ["reception", await reception(async () => null), 2]] as const) {
    assert.equal((await r.run).status, 200, `CONTROL ${name}: a served account gets its token`);
    assert.equal(r.log.length, n, `CONTROL ${name}: counted, then minted (${r.log.join(", ")})`);
    assert.equal(r.log.at(-1), "mint");
  }
  const asked: string[] = [];
  await (await reception(async (u, k) => (asked.push(`${u} ${k}`), null), { asUserId: CONN })).run;
  await (await reception(async (u, k) => (asked.push(`${u} ${k}`), null), { agentId: CONN })).run;
  assert.deepEqual(asked, [`${CONN} inbound`, `${UID} outbound`], "the tenant the token is FOR; the outbound gate for an outbound agent");
  for (const r of [await vox(async () => Promise.reject(new Error("db down"))), await reception(async () => Promise.reject(new Error("db down")))]) {
    await assert.rejects(r.run, /db down/);
    assert.deepEqual(r.log, [], "a failed read mints nothing");
  }
  console.log("✓ 2. both routes: 403 + the code, nothing counted or minted; served accounts get their token");

  // ── 3. The card ───────────────────────────────────────────────────────────
  const card = (locale: "fr" | "en" | "he", failure: Failure, action: ReturnType<typeof testAccountAction>) =>
    renderToStaticMarkup(
      createElement(TestCardView, {
        locale,
        accountAction: action,
        model: { phase: "error", lines: [], failure, remainingMs: null, start() {}, stop() {}, canMute: false, muted: false, toggleMute() {} },
      }),
    );
  const alertOf = (h: string) => /<p[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/.exec(h)?.[1] ?? "";
  const text = (h: string) => alertOf(h).replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").trim();
  const voxFailure = async (status: number, body: unknown): Promise<Failure> => {
    const start = createVoxStartTest(
      { connectorId: CONN, profile: {} },
      {
        fetch: (async () => new Response(JSON.stringify(body), { status })) as typeof fetch,
        getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
        loadRoom: async () => assert.fail("no room after a refusal"),
      },
    );
    return start().then(() => assert.fail("must refuse"), toVoiceTestFailure);
  };
  const receptionFailure = async (status: number, body: unknown): Promise<Failure> => toVoiceTestFailure(receptionTestFailure(liveTestErrorFromResponse(status, JSON.stringify(body), null)));
  const WA = "https://wa.me/33600000000?text=x";
  const open = testAccountAction(true, "/compte/facturation", WA);
  const closed = testAccountAction(false, "/compte/facturation", WA);
  assert.deepEqual([open, closed, testAccountAction(false, "/x", null)], [{ kind: "billing", href: "/compte/facturation" }, { kind: "contact", href: WA }, null]);
  for (const from of [voxFailure, receptionFailure]) {
    for (const code of CODES) assert.deepEqual(await from(403, { error: code }), { reason: code, minutes: null });
    const f = await from(403, { error: "trial_ended" });
    const h = card("fr", f, open);
    assert.equal(text(h), "Votre essai gratuit est terminé. Choisissez une offre pour continuer à tester. Voir les offres");
    assert.match(alertOf(h), /<a href="\/compte\/facturation"/);
    const c = card("fr", f, closed);
    assert.equal(text(c), "Votre essai gratuit est terminé. Écrivez-nous pour continuer à tester. Nous écrire");
    assert.ok(alertOf(c).includes(`href="${WA}"`) && !c.includes("facturation"), "checkout closed: the support link, never the plans");
    assert.equal(text(card("fr", f, null)), "Votre essai gratuit est terminé.", "no way to act: the fact alone");
    const e = await from(403, { error: "subscription_expired" });
    assert.equal(text(card("fr", e, open)), "Votre abonnement a expiré. Renouvelez-le pour continuer à tester. Voir les offres");
    assert.equal(text(card("fr", e, closed)), "Votre abonnement a expiré. Écrivez-nous pour le renouveler. Nous écrire");
    const n = await from(403, { error: "trial_not_started" });
    assert.ok(!alertOf(card("fr", n, open)).includes("<a "), "a trial not started: no plans link");
    assert.ok(alertOf(card("fr", n, closed)).includes(`href="${WA}"`));
    // CONTROL: a real outage (the limiter down, a crash) keeps a generic « try again » and gets no link.
    for (const [status, body] of [[503, { error: "unavailable" }], [500, {}]] as const) {
      const g = await from(status, body);
      assert.ok(!(CODES as readonly string[]).includes(g.reason), `${status}: not an account cause`);
      const gh = card("fr", g, open);
      assert.match(text(gh), /Réessayez/, `${status}: generic`);
      assert.ok(!alertOf(gh).includes("<a "), `${status}: no link`);
    }
  }
  for (const l of ["fr", "en", "he"] as const)
    for (const code of CODES) {
      const a = TEST_CARD_MESSAGES[l].account[code];
      assert.ok(a.fact.trim(), `${l} ${code}`);
      for (const act of [open, closed, null]) {
        const s = text(card(l, { reason: code, minutes: null }, act));
        assert.ok(s.startsWith(a.fact), `${l} ${code}: the fact first`);
        assert.notEqual(s, TEST_CARD_MESSAGES[l].errors.unavailable);
        assert.ok(!/undefined|\{/.test(s), s);
      }
    }
  console.log("✓ 3. the card: the true sentence + the plans / support link / neither, 3 locales; an outage stays generic");

  // ── 4. The engine line ────────────────────────────────────────────────────
  const line = (l: "fr" | "en" | "he", name: string | null) => renderToStaticMarkup(createElement(TestEngineLine, { locale: l, name }));
  for (const l of ["fr", "en", "he"] as const) {
    assert.ok(line(l, "Engine-Mock 1").includes("Engine-Mock 1"), l);
    assert.match(line(l, "Engine-Mock 1"), /^<div data-voice-engine-status/, "an engine name only inside the bundle guard's wrapper");
    assert.ok(!/\{name\}|<engine>|null/.test(line(l, null)), `${l}: nameless form`);
  }
  const { voxModuleProps, stateForView } = await import("../../components/voice-module-adapters/vox");
  const mock = await import("./fixtures/engine-choice-mock");
  const labels = { autoEngine: "AUTO", language: (c: string) => c };
  const base = mock.MOCK_ENGINE_CHOICE;
  const [A, B] = base.options.map((o) => o.key);
  const shown = (current: string, runs: Record<string, string> | undefined, micTest = true) => {
    const view: BrowserVoiceView = {
      profile: null,
      engineTag: "mock-tag",
      ifMatch: "0000000000000001",
      display: { controls: [], languages: [{ code: "fr", isDefault: true }] },
      engineChoice: { ...base, current, ...(runs ? { micTestRuns: runs } : {}) },
      byOption: mock.MOCK_BY_OPTION,
      byLanguage: mock.MOCK_BY_OPTION[A].byLanguage as BrowserVoiceView["byLanguage"],
    };
    return voxModuleProps(stateForView(view, "liat", true), null, {}, { admin: false, micTest, labels }).testEngine;
  };
  assert.ok(shown(A, { [A]: B })?.name, "the selected option is not the test's: named");
  assert.deepEqual(shown(A, { [A]: "o-unlisted" }), { name: null }, "an unlisted engine: the nameless line, never a wrong name");
  assert.equal(shown(B, { [A]: B }), undefined, "CONTROL another option: no line");
  assert.equal(shown("auto", { [A]: B }), undefined, "CONTROL as the account: no line");
  assert.equal(shown(A, undefined), undefined, "CONTROL the server names no exception: no line");
  assert.equal(shown(A, { [A]: B }, false), undefined, "CONTROL no mic card: no line");
  console.log("✓ 4. the engine line: only for an option the mic test does not run on");

  assert.deepEqual(attempts, [], "no network attempt");
  console.log("ALL TEST-ACCOUNT-GATE TESTS PASSED (0 network attempts)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
