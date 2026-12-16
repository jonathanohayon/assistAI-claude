// The public landing demo (POST /api/session, demo) takes its OpenAI model
// through the call rule (lib/openai-latest-model.ts, tamara-voice's
// isDefaultOpenaiModel / resolveOpenaiModel): a demo account model that means
// "OpenAI's default" runs the supplier's latest offered model; any other
// stored id is kept; a resolver throw gives today's value + ONE admin alert.
// Against a THROWAWAY Postgres. Demo sessions are minted through the real
// route against a local recorder standing in for the provider
// (REALTIME_API_BASE / XAI_API_BASE, placeholder keys): it records every
// outgoing client_secrets body. No real provider call.
//   DEMO_LATEST_PHASE=main    run from the PINNED pre-change tree: records the bodies;
//   DEMO_LATEST_PHASE=branch  this tree, three passes against main's bodies:
//     real catalogue  → the default cases (and, since 2026-12-16, a stored RETIRING
//                       id: rule (d)) differ ONLY in `model` (today's →
//                       offeredModels("openai")[0], read, never typed); every
//                       other case byte-identical;
//     mock latest     → the same, with a mock latest (the rule, not a coincidence);
//     resolver throw  → every case byte-identical to main + exactly ONE alert.
// The session is a test double (scripts/tests/fixtures/demo-sheet hooks).
// Skipped in a plain `npm test`. Run with:  bash scripts/demo-latest-model-db.sh
// Only a 127.0.0.1/localhost URL is accepted; DATABASE_URL is never read.
// Mock data only (example.test).

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

const url = process.env.DEMO_LATEST_DB_URL;
if (!url) {
  console.log("SKIPPED demo-latest-model-db (set DEMO_LATEST_DB_URL — see scripts/demo-latest-model-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (!(globalThis as { __demoSheetHooks?: boolean }).__demoSheetHooks) {
  throw new Error("module hooks missing: run through scripts/demo-latest-model-db.sh");
}
const PHASE = process.env.DEMO_LATEST_PHASE;
if (PHASE !== "main" && PHASE !== "branch") throw new Error("DEMO_LATEST_PHASE must be main or branch");
const SNAPSHOT = process.env.DEMO_LATEST_SNAPSHOT ?? "";
if (!SNAPSHOT) throw new Error("DEMO_LATEST_SNAPSHOT is required");
process.env.DATABASE_URL = url;

const LANGS = ["fr", "he"] as const;
// What the demo account stores in agent_configs.model (NOT NULL column).
// `undefined` = the row is inserted without a model: the column default.
const STORED: Array<{ key: string; model: string | undefined; isDefault: boolean; retiring?: boolean }> = [
  { key: "column-default", model: undefined, isDefault: true },
  { key: "empty", model: "", isDefault: true },
  { key: "blank", model: "   ", isDefault: true },
  // tamara-voice's exact match: a padded marker is an explicit id (today: trimmed).
  { key: "padded-marker", model: " gpt-realtime-2 ", isDefault: false },
  { key: "explicit-2.1", model: "gpt-realtime-2.1", isDefault: false },
  { key: "explicit-mini", model: "gpt-realtime-mini", isDefault: false },
  // DECLARED edit 2026-12-16 (rule (d)): a stored RETIRING id is served as the latest, like the
  // default (ONLY `model` + the SDP model move; resolver throw → today's value, byte-identical).
  { key: "explicit-gpt-realtime", model: "gpt-realtime", isDefault: false, retiring: true },
  { key: "explicit-unknown", model: "gpt-mock-unknown-id", isDefault: false },
  { key: "explicit-grok", model: "grok-voice-think-fast-1.0", isDefault: false },
];

type Minted = { sent: unknown; response: unknown };
type Snapshot = Record<string, Minted>;

async function main() {
  // The provider stand-in: records every client_secrets body, answers a mock token.
  const received: unknown[] = [];
  const recorder = createServer((req: IncomingMessage, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.url?.endsWith("/realtime/client_secrets")) received.push(JSON.parse(raw));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ value: "ek_mock", expires_at: 1900000000 }));
    });
  });
  await new Promise<void>((r) => recorder.listen(0, "127.0.0.1", r));
  const port = (recorder.address() as AddressInfo).port;
  process.env.REALTIME_API_BASE = `http://127.0.0.1:${port}/v1`;
  process.env.REALTIME_API_KEY = "placeholder-key";
  process.env.XAI_API_BASE = `http://127.0.0.1:${port}/xai/v1`;
  process.env.XAI_API_KEY = "placeholder-key";
  delete process.env.OPENAI_API_KEY;
  delete process.env.REALTIME_MODEL;
  delete process.env.REALTIME_VOICE;

  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { agentConfigs, users } = await import("../../lib/db/schema");
  const { setDemoUserId } = await import("../../lib/settings");
  const { POST } = await import("../../app/api/session/route");

  const DEMO = "00000000-0000-4000-8000-0000000000d7";
  const TENANT = "00000000-0000-4000-8000-0000000000e7";
  await db.execute(sql`DELETE FROM app_settings`);
  await db.execute(sql`DELETE FROM agent_configs`);
  await db.execute(sql`DELETE FROM users`);
  await db.insert(users).values([
    { id: DEMO, email: "demo-latest@example.test", passwordHash: "x", role: "user" },
    { id: TENANT, email: "tenant-latest@example.test", passwordHash: "x", role: "user", emailVerified: true },
  ]);
  await db.insert(agentConfigs).values({ userId: TENANT, instructions: "Mock tenant.", greetingInstructions: "Mock hello." });

  const g = globalThis as { __demoSheetSession?: { user: { id: string } } | null };
  let ip = 0;
  const mint = async (body: Record<string, unknown>, signedInAs: string | null = null): Promise<Minted> => {
    g.__demoSheetSession = signedInAs ? { user: { id: signedInAs } } : null;
    const before = received.length;
    const res = await POST(
      new NextRequest("http://localhost/api/session", {
        method: "POST",
        // A fresh client IP per call: the per-IP demo cap is not under test here.
        headers: { "content-type": "application/json", "x-forwarded-for": `198.51.100.${(++ip % 250) + 1}` },
        body: JSON.stringify(body),
      }),
    );
    const text = await res.text();
    assert.equal(res.status, 200, `session ${JSON.stringify(body)} → ${res.status} ${text}`);
    assert.equal(received.length, before + 1, "one client_secrets call per session");
    // The recorder's port changes per run: the SDP URL is compared on its path and query.
    const response = JSON.parse(text.split(`http://127.0.0.1:${port}`).join("http://recorder.test"));
    return { sent: received[received.length - 1], response };
  };

  // One pass over every case (the same order in every phase).
  const pass = async (): Promise<Snapshot> => {
    const out: Snapshot = {};
    for (const c of STORED) {
      await db.execute(sql`DELETE FROM agent_configs WHERE user_id = ${DEMO}`);
      await db.insert(agentConfigs).values({
        userId: DEMO,
        instructions: "Mock demo.",
        greetingInstructions: "Mock hello.",
        ...(c.model === undefined ? {} : { model: c.model }),
      });
      await setDemoUserId(DEMO);
      for (const lang of LANGS) out[`${c.key}:${lang}`] = await mint({ demo: true, primaryLanguage: lang });
      // The signed-in home demo (body.demo) takes the same path; its body model is ignored.
      out[`${c.key}:signed-in`] = await mint({ demo: true, primaryLanguage: "fr", model: "gpt-mock-body" }, TENANT);
    }
    // No demo account configured: no stored model at all.
    await setDemoUserId(null);
    for (const lang of LANGS) out[`no-demo-account:${lang}`] = await mint({ demo: true, primaryLanguage: lang });
    // Not the demo: the dashboard live test keeps the body's model, even the legacy id.
    out["dashboard:legacy"] = await mint({ model: "gpt-realtime-2", primaryLanguage: "fr" }, TENANT);
    out["dashboard:none"] = await mint({ primaryLanguage: "fr" }, TENANT);
    return out;
  };

  if (PHASE === "main") {
    const now = await pass();
    writeFileSync(SNAPSHOT, JSON.stringify(now, null, 2));
    recorder.close();
    console.log(`main bodies recorded (${Object.keys(now).length})`);
    process.exit(0);
  }

  // ---- branch ----
  const base = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Snapshot;
  const { offeredModels } = await import("tamara-voice/catalogue");
  const { mockLatestResolver, OPENAI_LATEST_MODEL_ALERT_KEY, setOpenaiCatalogueForTests } = await import(
    "../../lib/openai-latest-model"
  );
  const isDefaultKey = (key: string): boolean => {
    const [c] = key.split(":");
    if (c === "no-demo-account") return true;
    return STORED.find((s) => s.key === c)?.isDefault ?? false;
  };
  const isDemoKey = (key: string) => !key.startsWith("dashboard:");
  // A demo account stored on a retiring realtime id (rule (d)): served as the latest.
  const isRetiringKey = (key: string): boolean => STORED.find((s) => s.key === key.split(":")[0])?.retiring === true;
  // E0 (no retired model as a default): the sessions where NOTHING names a
  // model (an empty / blank demo model, no demo account, the dashboard with no
  // body model) used main's env default, the literal "gpt-realtime"; they now
  // take lib/openai-latest-model.ts envOrDefaultOpenaiModel: the latest, or,
  // when the resolver throws, the legacy column default (+ the same ONE alert).
  const isEnvDefaultKey = (key: string): boolean => {
    if (key === "dashboard:none") return true;
    const [c] = key.split(":");
    return c === "empty" || c === "blank" || c === "no-demo-account";
  };

  // `expect(key)` = null: byte-identical to main. Otherwise the case differs
  // ONLY in session.model (= that value) and the SDP URL's model query.
  const compare = (label: string, now: Snapshot, expect: (key: string) => string | null): number => {
    assert.deepEqual(Object.keys(now), Object.keys(base), `${label}: case list`);
    let moved = 0;
    for (const key of Object.keys(base)) {
      const was = base[key]!;
      const is = now[key]!;
      const latest = expect(key);
      if (latest === null) {
        assert.equal(JSON.stringify(is.sent), JSON.stringify(was.sent), `${label} ${key}: body must be byte-identical to main`);
        assert.equal(JSON.stringify(is.response), JSON.stringify(was.response), `${label} ${key}: response must be identical to main`);
        continue;
      }
      const sent = is.sent as { session: Record<string, unknown> };
      const wasSent = was.sent as { session: Record<string, unknown> };
      assert.equal(sent.session.model, latest, `${label} ${key}: model must be the latest`);
      assert.notEqual(wasSent.session.model, latest, `${label} ${key}: main must not already run the latest (vacuous)`);
      // The ONLY difference: model (same key order, so the bytes compare).
      const put = { ...sent, session: { ...sent.session, model: wasSent.session.model } };
      assert.equal(JSON.stringify(put), JSON.stringify(was.sent), `${label} ${key}: a field other than model moved`);
      const resp = is.response as { webrtc_url: string; model?: unknown };
      const wasResp = was.response as { webrtc_url: string; model?: unknown };
      const putResp = {
        ...resp,
        // The response names the session's model too (the dashboard with no
        // model): the same one leaf, put back to main's value.
        ...(resp.model === latest ? { model: wasResp.model } : {}),
        webrtc_url: resp.webrtc_url.replace(
          `?model=${encodeURIComponent(latest)}`,
          `?model=${encodeURIComponent(String(wasSent.session.model))}`,
        ),
      };
      assert.equal(JSON.stringify(putResp), JSON.stringify(wasResp), `${label} ${key}: response differs beyond the SDP model`);
      moved++;
    }
    return moved;
  };

  // The real / mock passes: every default demo case and the dashboard with no model → the latest.
  const toLatest = (latest: string) => (key: string) =>
    (isDemoKey(key) && (isDefaultKey(key) || isRetiringKey(key))) || isEnvDefaultKey(key) ? latest : null;
  const defaultKeys = Object.keys(base).filter((k) => (isDemoKey(k) && (isDefaultKey(k) || isRetiringKey(k))) || isEnvDefaultKey(k)).length;
  // Presence: the retiring cases are really in the moved set (fr + he + the signed-in home demo, same path).
  assert.deepEqual(
    Object.keys(base).filter((k) => isDemoKey(k) && isRetiringKey(k)).sort(),
    ["explicit-gpt-realtime:fr", "explicit-gpt-realtime:he", "explicit-gpt-realtime:signed-in"],
    "the retiring demo cases are compared as moved",
  );
  // Sanity: main's demo ran the legacy column default / the env default on these.
  assert.equal((base["column-default:fr"]!.sent as { session: { model: string } }).session.model, "gpt-realtime-2");

  // 1. The real catalogue.
  const latest = offeredModels("openai")[0];
  assert.ok(latest, "tamara-voice offers an OpenAI model");
  const realMoved = compare("real", await pass(), toLatest(latest));
  assert.equal(realMoved, defaultKeys);

  // 2. A mock latest: the rule, whatever the catalogue holds.
  {
    const restore = setOpenaiCatalogueForTests({ resolve: mockLatestResolver("gpt-mock-latest"), alert: async () => undefined });
    try {
      assert.equal(compare("mock", await pass(), toLatest("gpt-mock-latest")), defaultKeys);
    } finally {
      restore();
    }
  }

  // 3. The resolver throws: today's value everywhere + exactly ONE alert.
  {
    const alerts: Array<{ key: string }> = [];
    const restore = setOpenaiCatalogueForTests({
      resolve: () => {
        throw new Error("mock: no OpenAI model offered");
      },
      alert: async (a) => {
        alerts.push(a);
      },
    });
    try {
      // Today's value everywhere, except the sessions that named no model: main's
      // literal env default is gone, they get the legacy column default.
      const { LEGACY_DEFAULT_OPENAI_MODEL } = await import("../../lib/openai-latest-model");
      compare("throw", await pass(), (key) => (isEnvDefaultKey(key) ? LEGACY_DEFAULT_OPENAI_MODEL : null));
    } finally {
      restore();
    }
    assert.equal(alerts.length, 1, `one alert for the whole pass, got ${alerts.length}`);
    assert.equal(alerts[0]!.key, OPENAI_LATEST_MODEL_ALERT_KEY);
  }

  recorder.close();
  console.log(
    `ALL DEMO-LATEST-MODEL-DB TESTS PASSED (${Object.keys(base).length} sessions vs main; ${defaultKeys} default cases → ${latest}; throw → main + 1 alert)`,
  );
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
