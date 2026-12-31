// The internal call-centres API's read routes on a THROWAWAY Postgres: the
// real exported handlers, sessions and storage. Around them, the same address
// holds a reception account with a trial, an agent, a campaign and calls of
// its own, and so does another call-centres account.
// Plain `npm test` skips it. Run it with:  bash scripts/call-centres-reads-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";

import { sale } from "./lib/call-centres-agent-samples";

const url = process.env.CALL_CENTRES_READS_DB_URL;
if (!url) {
  console.log("skip: call-centres reads DB part (no CALL_CENTRES_READS_DB_URL — see scripts/call-centres-reads-db.sh)");
  process.exit(0);
}
const host = new URL(url).hostname;
if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
type Ambient = { session: { user: { id: string } } | null; headers: Record<string, string>; reads: string[] };
const ambient = (globalThis as unknown as { __ccAmbient?: Ambient }).__ccAmbient!;
if (!ambient) throw new Error("module hooks missing: run through scripts/call-centres-reads-db.sh");
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

const SECRET = "mock-secret-0123456789-0123456789-abc";
process.env.DATABASE_URL = url;
process.env.AUTH_SECRET = "db-test-secret-not-a-real-one";
process.env.CALL_CENTRES_API_SECRET = SECRET;
process.env.SITES_LIVE = "leads";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const [ONE, TWO, RECEPTION, ADMIN] = [0xa01, 0xa02, 0xa03, 0xa04].map(id);
const DAY = 86_400_000;
const HASH = "mock-hash-never-compared";
const EMAIL = "same@example.com";

type Row = Record<string, unknown>;
type Answer = { status: number; json: Row };

async function main() {
  const { NextRequest } = await import("next/server");
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../lib/db");
  const { newSession } = await import("../../lib/call-centres-api/session-token");
  const { OPTIONS } = await import("../../lib/call-centres-api/options");
  const { saveAgent } = await import("../../lib/call-centres-api/agent");
  const { checkAgentInput } = await import("../../lib/call-centres-api/agent-input");
  const { newWindow } = await import("../../lib/call-centres-api/campaign-window");
  const { testContactVars } = await import("../../lib/campaigns/test-contact");
  const { salesTrialGate } = await import("../../lib/campaigns/sales-trial-gate");
  const { VOICES } = await import("../../lib/call-centres-api/voices");
  const { passwordFingerprint } = await import("../../lib/auth/password-fingerprint");
  type Route = { GET: (r: InstanceType<typeof NextRequest>) => Promise<Response> };
  const ROUTES: Record<string, Route> = {
    options: await import("../../app/api/internal/call-centres/v1/options/route"),
    voices: await import("../../app/api/internal/call-centres/v1/voices/route"),
    limits: await import("../../app/api/internal/call-centres/v1/limits/route"),
    path: await import("../../app/api/internal/call-centres/v1/path/route"),
  };

  const token = (uid: string, hash = HASH) => newSession(uid, passwordFingerprint(hash)).session;
  /** `path`: a route's name, with its query. */
  const get = async (path: string, session: string | null, headers: Record<string, string> = {}): Promise<Answer> => {
    ambient.session = { user: { id: RECEPTION } };
    ambient.reads = [];
    const target = new URL(`https://app.example.com/api/internal/call-centres/v1/${path}`);
    target.searchParams.set("asUserId", RECEPTION);
    const res = await ROUTES[path.split("?")[0]].GET(
      new NextRequest(target, { headers: { "x-cc-secret": SECRET, ...(session === null ? {} : { "x-cc-session": session }), ...headers } }),
    );
    assert.deepEqual(ambient.reads, [], "the browser session and the ambient headers are not read");
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Row) : {} };
  };
  const refused = (error: string, status: number) => ({ status, json: { error } });

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale) VALUES
    (${ONE}, ${EMAIL}, ${HASH}, 'user', true, 'leads', 'fr'),
    (${TWO}, 'two@example.com', ${HASH}, 'user', true, 'leads', 'en'),
    (${RECEPTION}, ${EMAIL}, ${HASH}, 'user', true, 'reception', 'he'),
    (${ADMIN}, 'admin@example.com', ${HASH}, 'admin', true, 'leads', 'fr')`);

  // ── 1. The secret, the site, the session, the account: every route ──────
  for (const path of Object.keys(ROUTES)) {
    // voices is asked without its language: what comes before it is answered first.
    for (const secret of ["", "wrong", `${SECRET}x`]) {
      assert.deepEqual(await get(path, token(ONE), { "x-cc-secret": secret }), { status: 404, json: {} }, `${path}: secret "${secret}"`);
    }
    process.env.SITES_LIVE = "";
    assert.deepEqual(await get(path, token(ONE)), refused("unavailable", 503), `${path}: closed site`);
    process.env.SITES_LIVE = "leads";
    for (const [why, session] of [
      ["none", null], ["changed", `${token(ONE)}x`], ["reception", token(RECEPTION)], ["admin", token(ADMIN)], ["old password", token(ONE, "before")], ["unknown", token(id(0xfff))],
    ] as const) {
      assert.deepEqual(await get(path, session, { "x-cc-expected-account": TWO }), refused("signed_out", 401), `${path}, session: ${why}`);
    }
    assert.deepEqual(await get(path, token(ONE), { "x-cc-expected-account": TWO }), refused("account_changed", 409), `${path}: another account`);
    const own = await get(path === "voices" ? "voices?language=fr" : path, token(ONE), { "x-cc-expected-account": ONE });
    assert.equal(own.status, 200, `${path}: the expected account`);
    assert.deepEqual(Object.keys(own.json), [path], `${path}: one key, its name`);
  }
  console.log(`ok: ${Object.keys(ROUTES).length} routes: 404, 503, 401, 409, then the answer`);

  // ── 2. Options and voices ──────────────────────────────────────────────
  {
    for (const account of [ONE, TWO]) assert.deepEqual(await get("options", token(account)), { status: 200, json: { options: OPTIONS } });
    assert.deepEqual(Object.keys(((await get("options", token(ONE))).json.options as Row).opening as Row), ["fr", "en"]);
    for (const language of ["fr", "en"]) assert.deepEqual(await get(`voices?language=${language}`, token(ONE)), { status: 200, json: { voices: VOICES } }, language);
    for (const query of ["", "?language=", "?language=he", "?language=FR", "?language=fr-FR", "?language=fr&language=en", "?language=fr&language=fr", "?Language=fr", "?lang=fr"]) {
      assert.deepEqual(await get(`voices${query}`, token(ONE)), refused("invalid_request", 400), `voices${query}`);
    }
    console.log("ok: options for every account; voices in fr or en, else 400");
  }
  // ── What the accounts hold ─────────────────────────────────────────────
  /** Replaces the account's trial: started and ending so many ms from now. */
  const setTrial = async (uid: string, fromMs: number, toMs: number, minutes = 30, product = "sales") => {
    const [start, end] = [fromMs, toMs].map((ms) => new Date(Date.now() + ms).toISOString());
    await db.execute(sql`DELETE FROM account_product_trials WHERE user_id = ${uid} AND product = ${product}`);
    await db.execute(sql`INSERT INTO account_product_trials (user_id, product, started_at, ends_at, minutes_included) VALUES (${uid}, ${product}, ${start}, ${end}, ${minutes})`);
    return { start, end };
  };
  let next = 0xd000;
  const campaign = async (uid: string, createdAt: string, over: { id?: string; status?: string; startedAt?: string; ours?: false } = {}) => {
    const cid = over.id ?? id(next++);
    const window = over.ours === false ? { timezone: "Europe/Paris", days: [1], startHour: 9, endHour: 18, respectDnc: true } : newWindow({ days: [1], windows: [] });
    await db.execute(sql`INSERT INTO campaigns (id, user_id, name, status, started_at, created_at, call_window) VALUES (${cid}, ${uid}, 'Mock', ${over.status ?? "draft"}, ${over.startedAt ?? null}, ${createdAt}, ${JSON.stringify(window)}::jsonb)`);
    return cid;
  };
  const contact = async (uid: string, cid: string, status = "queued", attempts = 0, vars: object = {}) => {
    const lead = id(next++);
    await db.execute(sql`INSERT INTO campaign_contacts (id, campaign_id, user_id, phone_number, status, attempts, vars) VALUES (${lead}, ${cid}, ${uid}, '+33199000001', ${status}, ${attempts}, ${JSON.stringify(vars)}::jsonb)`);
    return lead;
  };
  const talk = (uid: string, cid: string, lead: string, seconds: number, at: string) =>
    db.execute(sql`INSERT INTO campaign_calls (campaign_id, contact_id, user_id, outcome, duration_seconds, created_at) VALUES (${cid}, ${lead}, ${uid}, 'connected', ${seconds}, ${at})`);
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const agent = checkAgentInput(sale());
  assert.ok(agent.ok);

  const limits = async (uid: string) => {
    const a = await get("limits", token(uid));
    assert.equal(a.status, 200, JSON.stringify(a.json));
    return a.json.limits as { activation: string; agentTestConnected: boolean; dialingOpen: boolean; hasCallerNumber: boolean; trial: Row; minutes: Row };
  };
  /** [campaignId, then each step's state, or its reason when locked]. */
  const path = async (uid: string) => {
    const a = await get("path", token(uid));
    assert.equal(a.status, 200, JSON.stringify(a.json));
    const { campaignId, steps } = a.json.path as { campaignId: string | null; steps: Row[] };
    assert.deepEqual(steps.map((s) => s.step), ["agent", "test_call", "leads", "launch"]);
    return [campaignId, ...steps.map((s) => (s.state === "locked" ? s.reason : s.state))];
  };

  // The reception account of the same address: everything done, much used, all of it newer.
  await setTrial(RECEPTION, -2 * DAY, 5 * DAY, 500);
  await db.execute(sql`INSERT INTO outbound_agents (user_id, name, mission) VALUES (${RECEPTION}, 'Mock', '{"version":1,"app":"call-centres","questions":[]}'::jsonb)`);
  const theirs = await campaign(RECEPTION, new Date(Date.now() + DAY).toISOString(), { status: "running", startedAt: ago(DAY) });
  await talk(RECEPTION, theirs, await contact(RECEPTION, theirs, "completed", 1), 700, ago(1000));

  // ── 3. Limits ──────────────────────────────────────────────────────────
  {
    // Not started: no trial row (another product's changes nothing).
    await setTrial(ONE, -DAY, 9 * DAY, 100, "connect");
    assert.deepEqual(await get("limits", token(ONE)), {
      status: 200,
      json: {
        limits: {
          activation: "trial",
          agentTestConnected: false,
          trial: { state: "none", endsAt: null, daysLeft: null },
          minutes: { includedSeconds: 0, usedSeconds: 0, leftSeconds: 0 },
          dialingOpen: false,
          hasCallerNumber: false,
        },
      },
    });

    // Running. Of the calls stored, those since the trial started count.
    const { start, end } = await setTrial(ONE, -2 * DAY - 60_000, 5 * DAY - 60_000);
    const cid = await campaign(ONE, ago(3 * DAY));
    const lead = await contact(ONE, cid, "completed", 1);
    await talk(ONE, cid, lead, 900, ago(2 * DAY + 120_000));
    assert.equal((await limits(ONE)).minutes.usedSeconds, 0, "a call from before the trial");
    await talk(ONE, cid, lead, 61, start);
    await talk(ONE, cid, await contact(ONE, cid, "completed", 1, testContactVars()), 40, ago(DAY));
    const mid = await limits(ONE);
    assert.deepEqual(mid.trial, { state: "active", endsAt: end, daysLeft: 5 });
    assert.match(String(mid.trial.endsAt), /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    assert.deepEqual(mid.minutes, { includedSeconds: 1800, usedSeconds: 101, leftSeconds: 1699 }, "the owner's own test call counts");

    // Another account's trial and calls are its own.
    await setTrial(TWO, -DAY, 6 * DAY - 60_000, 45);
    const other = await campaign(TWO, ago(DAY));
    await talk(TWO, other, await contact(TWO, other, "completed", 1), 300, ago(1000));
    assert.deepEqual((await limits(TWO)).minutes, { includedSeconds: 2700, usedSeconds: 300, leftSeconds: 2400 });
    assert.deepEqual(await limits(ONE), mid);

    // Ended, by its minutes then by its date: what stops a call says the same.
    const agrees = async (state: string, refusal: string | null) => {
      assert.equal((await limits(ONE)).trial.state, state);
      assert.equal(await salesTrialGate(ONE), refusal, `the dial-time reading, ${state}`);
    };
    await db.execute(sql`UPDATE users SET products = '{"base":"sales","addons":[]}'::jsonb WHERE id = ${ONE}`);
    await agrees("active", null);
    await talk(ONE, cid, lead, 1698, ago(500));
    await agrees("active", null);
    await talk(ONE, cid, lead, 1, ago(400));
    await agrees("ended_by_minutes", "sales_trial_minutes_used");
    await talk(ONE, cid, lead, 600, ago(300));
    const usedUp = await limits(ONE);
    assert.deepEqual([usedUp.trial.daysLeft, usedUp.minutes], [5, { includedSeconds: 1800, usedSeconds: 2400, leftSeconds: 0 }]);
    const ended = await setTrial(ONE, -8 * DAY, -DAY);
    await agrees("ended_by_days", "sales_trial_ended");
    assert.deepEqual((await limits(ONE)).trial, { state: "ended_by_days", endsAt: ended.end, daysLeft: 0 });

    // Whatever the row says of a payment, no account is active yet.
    await db.execute(sql`UPDATE users SET subscription_status = 'active', paid_until = now() + interval '20 days' WHERE id = ${ONE}`);
    await db.execute(sql`INSERT INTO phone_numbers (user_id, phone_number) VALUES (${ONE}, '+33199000099')`);
    const paid = await limits(ONE);
    assert.deepEqual([paid.activation, paid.dialingOpen, paid.hasCallerNumber], ["trial", false, false]);
    assert.equal((await path(ONE))[4], "activation_needed");
    await db.execute(sql`UPDATE users SET subscription_status = 'trialing', paid_until = NULL WHERE id = ${ONE}`);
    await db.execute(sql`DELETE FROM phone_numbers WHERE user_id = ${ONE}`);
    console.log("ok: limits: no trial, running, ended by minutes, ended by date; each account's own; nobody is active");
  }

  // ── 4. Path ────────────────────────────────────────────────────────────
  {
    await db.execute(sql`DELETE FROM campaigns WHERE user_id IN (${ONE}, ${TWO})`);
    await setTrial(ONE, -DAY, 6 * DAY);
    assert.deepEqual(await get("path", token(ONE)), {
      status: 200,
      json: {
        path: {
          campaignId: null,
          steps: [
            { step: "agent", state: "open" },
            { step: "test_call", state: "locked", reason: "agent_missing" },
            { step: "leads", state: "locked", reason: "agent_missing" },
            { step: "launch", state: "locked", reason: "activation_needed" },
          ],
        },
      },
    });
    // An agent the app did not make is not the app's.
    await db.execute(sql`INSERT INTO outbound_agents (user_id, name) VALUES (${ONE}, 'Made elsewhere')`);
    assert.equal((await path(ONE))[1], "open");
    assert.ok(await saveAgent(ONE, agent.value));
    assert.deepEqual(await path(ONE), [null, "done", "recommended", "open", "activation_needed"]);
    assert.equal((await path(TWO))[1], "open", "another account's agent");

    // Nor is a campaign without the app's mark.
    await campaign(ONE, "2026-12-09T10:00:00Z", { status: "running", startedAt: ago(DAY), ours: false });
    assert.deepEqual(await path(ONE), [null, "done", "recommended", "open", "activation_needed"]);

    // Several campaigns made in the same instant: the greatest id, however they were added.
    const instant = "2026-12-01T10:00:00.123456Z";
    const [a, b, c, d] = [0xe04, 0xe01, 0xe09, 0xe05].map(id);
    for (const cid of [a, b, c, d]) await campaign(ONE, instant, { id: cid });
    for (let i = 0; i < 5; i++) assert.equal((await path(ONE))[0], c);
    await db.execute(sql`UPDATE campaigns SET name = 'Renamed' WHERE id = ${b}`); // moves the row
    assert.equal((await path(ONE))[0], c);
    // A microsecond later wins over any id; older with a greater id does not.
    const latest = await campaign(ONE, "2026-12-01T10:00:00.123457Z", { id: id(0xe00) });
    await campaign(ONE, "2026-11-01T10:00:00Z", { id: id(0xeff), status: "running", startedAt: ago(DAY) });
    assert.deepEqual(await path(ONE), [latest, "done", "recommended", "open", "activation_needed"]);

    // The contacts are the newest campaign's own. Neither the owner's test
    // call nor someone set aside before any call makes the step done.
    await contact(ONE, c);
    await contact(ONE, latest, "completed", 1, testContactVars());
    await contact(ONE, latest, "skipped", 0);
    assert.equal((await path(ONE))[3], "open");
    const kept = await contact(ONE, latest, "skipped", 1);
    assert.equal((await path(ONE))[3], "done", "set aside after a call");
    await db.execute(sql`UPDATE campaign_contacts SET status = 'queued', attempts = 0 WHERE id = ${kept}`);
    assert.equal((await path(ONE))[3], "done", "waiting for a call");

    // A launch that happened stays done; one that never did is not.
    for (const [status, started, said] of [["archived", null, "activation_needed"], ["completed", null, "activation_needed"], ["running", ago(1000), "done"], ["paused", ago(1000), "done"], ["completed", ago(1000), "done"], ["archived", ago(1000), "done"]] as const) {
      await db.execute(sql`UPDATE campaigns SET status = ${status}, started_at = ${started} WHERE id = ${latest}`);
      assert.deepEqual(await path(ONE), [latest, "done", "recommended", "done", said], `${status}, ${started ? "started" : "never started"}`);
    }
    await setTrial(ONE, -8 * DAY, -DAY);
    assert.equal((await path(ONE))[2], "trial_ended");
    await setTrial(ONE, -DAY, DAY, 0);
    assert.equal((await path(ONE))[2], "minutes_used");

    // The other accounts of this database are not in it, nor is this one in theirs.
    assert.deepEqual(await path(TWO), [null, "open", "agent_missing", "agent_missing", "activation_needed"]);
    // An agent that cannot be read: no answer, never "no agent yet".
    await db.execute(sql`UPDATE outbound_agents SET mission = '{"app":"call-centres","version":2}'::jsonb WHERE user_id = ${ONE} AND mission ->> 'app' IS NOT NULL`);
    const quiet = console.error;
    console.error = () => {};
    assert.deepEqual(await get("path", token(ONE)), refused("unavailable", 503));
    console.error = quiet;
    console.log("ok: path: no campaign, several of the same instant, contacts, launches, a trial over; each account's own");
  }
  console.log("ALL CALL-CENTRES READS DB TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
