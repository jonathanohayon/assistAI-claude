// GET /api/dashboard/calls?connectorId= through the REAL handler, against a
// real Postgres. Seed: account A with two connectors (one live, one
// soft-deleted) and calls on each plus calls without a connector; account B
// with its own connector and calls. Checks the four gate cases:
//   allowed   — A's own connector, live or soft-deleted (also via admin ?asUserId);
//   refused   — B's connector id, an unknown uuid, malformed values: the SAME
//               status and byte-identical body, one ownership query each;
//   unchanged — no ?connectorId: every page's body bytes AND SQL statements
//               (text + params) equal the same request with the agent filter
//               FORCED ABSENT through the test-only seam
//               (lib/calls/core.ts __forceAgentFilterAbsentForTests: the route
//               then lists exactly as before the filter), same tree, same seed,
//               with and without ?outcome, tenant and admin ?asUserId;
//   omitted   — the absent param = that forced-absent path (same comparison).
// The seam is checked to be effective (forced absent, a ?connectorId= is
// ignored). No other git ref is read: the suite never assumes origin/main.
// Plus ?outcome= combined, keyset pagination with the cursor alone, cursor
// misuse, no N+1 and an unchanged row shape. Mock data only (+1555, example.com).
// Runs only when CALLS_FILTER_DB_URL points at a THROWAWAY, migrated database
// (scripts/calls-connector-filter-db.sh starts one and maps "@/auth" to a test
// session stub); otherwise skipped, so plain `npm test` never touches a DB.

import assert from "node:assert/strict";

const url = process.env.CALLS_FILTER_DB_URL;
if (!url) {
  console.log("SKIPPED calls-connector-filter-db (set CALLS_FILTER_DB_URL to a throwaway Postgres)");
  process.exit(0);
}
process.env.DATABASE_URL = url;

async function main() {
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { setTestSession } = await import("./helpers/auth-session-stub");
  const { GET } = await import("../../app/api/dashboard/calls/route");
  const { __forceAgentFilterAbsentForTests, decodeCursor } = await import("../../lib/calls/core");

  // Query log: the SQL text of every query lib/db builds (lib/db is a Proxy
  // over the real instance; its dialect object is the real one, and every
  // db.execute goes through dialect.sqlToQuery once). Wrapped after the seed.
  const log: string[] = [];
  const exec = (q: ReturnType<typeof sql>) => db.execute(q);
  const wrapQueryLog = () => {
    const d = (db as unknown as { dialect: { sqlToQuery: (q: unknown) => { sql: string; params: unknown[] } } }).dialect;
    const original = d.sqlToQuery.bind(d);
    d.sqlToQuery = (q: unknown) => {
      const built = original(q);
      log.push(`${built.sql} -- params ${JSON.stringify(built.params)}`);
      return built;
    };
  };

  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM users`); // cascades to calls, connectors, agent_configs

  const A = "00000000-0000-4000-8000-00000000000a";
  const B = "00000000-0000-4000-8000-00000000000b";
  const ADMIN = "00000000-0000-4000-8000-0000000000ad";
  for (const [id, email, role] of [
    [A, "tenant-a@example.com", "user"],
    [B, "tenant-b@example.com", "user"],
    [ADMIN, "admin@example.com", "admin"],
  ]) {
    await exec(sql`INSERT INTO users (id, email, password_hash, role) VALUES (${id}, ${email}, 'x', ${role})`);
  }
  const KA1 = "50000000-0000-4000-8000-0000000000a1"; // A, live
  const KA2 = "50000000-0000-4000-8000-0000000000a2"; // A, soft-deleted
  const KB = "50000000-0000-4000-8000-0000000000b1"; // B
  const UNKNOWN = "50000000-0000-4000-8000-0000000000ff";
  await exec(sql`INSERT INTO connectors (id, user_id, name, mode) VALUES (${KA1}, ${A}, 'Agent one', 'voice')`);
  await exec(sql`INSERT INTO connectors (id, user_id, name, mode, deleted_at) VALUES (${KA2}, ${A}, 'Agent two', 'lead', now())`);
  await exec(sql`INSERT INTO connectors (id, user_id, name, mode) VALUES (${KB}, ${B}, 'Agent B', 'voice')`);

  const T = (min: number) => new Date(Date.UTC(2026, 10, 1, 10, 0, 0) + min * 60_000).toISOString();
  const cid = (n: number) => `60000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const addCall = async (n: number, user: string, connector: string | null, endMin: number, event: string | null) => {
    const room = `call-_+1555000${String(n).padStart(4, "0")}_x`;
    await exec(sql`INSERT INTO calls (id, user_id, from_number, to_number, transcript, summary, duration_seconds, call_id,
                                      created_at, connector_id)
      VALUES (${cid(n)}, ${user}, ${`+1555000${String(n).padStart(4, "0")}`}, '+15550009999',
              ${JSON.stringify([{ role: "user", text: "Hello" }])}::jsonb, 'Mock summary', 60, ${room}, ${T(endMin)}, ${connector})`);
    if (event) {
      await exec(sql`INSERT INTO events (user_id, source, event, message, metadata, created_at)
        VALUES (${user}, 'agent', ${event}, 'mock', ${JSON.stringify({ callId: room, ok: true })}::jsonb, ${T(endMin - 0.5)})`);
    }
  };
  // A on KA1: 5 calls (3 booked), two at the same minute for the keyset tie.
  await addCall(1, A, KA1, 10, "book_success");
  await addCall(2, A, KA1, 20, null);
  await addCall(3, A, KA1, 30, "book_success");
  await addCall(4, A, KA1, 30, "call_transfer");
  await addCall(5, A, KA1, 50, "book_success");
  // A on KA2 (soft-deleted): 2 calls (1 booked).
  await addCall(6, A, KA2, 15, "book_success");
  await addCall(7, A, KA2, 25, null);
  // A without a connector (reception): 2 calls.
  await addCall(8, A, null, 35, "book_success");
  await addCall(9, A, null, 45, null);
  // B on KB: 2 calls, and B without a connector: 1.
  await addCall(10, B, KB, 12, "book_success");
  await addCall(11, B, KB, 22, null);
  await addCall(12, B, null, 32, null);

  wrapQueryLog();
  log.length = 0;
  await db.execute(sql`SELECT 1 FROM connectors LIMIT 0`);
  assert.equal(log.length, 1, "the query log sees db.execute");

  const PERIOD = `since=${encodeURIComponent(T(-60))}&until=${encodeURIComponent(T(600))}`;
  const call = async (handler: typeof GET, session: string, qs: string) => {
    setTestSession(session);
    const res = await handler(new NextRequest(`http://localhost/api/dashboard/calls?${PERIOD}${qs ? `&${qs}` : ""}`));
    return { status: res.status, text: await res.text() };
  };
  const get = (session: string, qs: string) => call(GET, session, qs);
  const json = (r: { text: string }) => JSON.parse(r.text);
  /** Every page of a list, following nextCursor with ?cursor= alone (plus `keep` when given). */
  const walk = async (session: string, first: string, keep = "") => {
    const ids: string[] = [];
    const bodies: Array<Record<string, unknown>> = [];
    let r = await get(session, first);
    for (;;) {
      assert.equal(r.status, 200, `${first}: page ${bodies.length + 1} is 200 (${r.text})`);
      const b = json(r);
      bodies.push(b);
      ids.push(...b.items.map((i: { id: string }) => i.id));
      if (!b.nextCursor) return { ids, bodies };
      r = await get(session, [keep, `cursor=${b.nextCursor}`].filter(Boolean).join("&"));
    }
  };

  // ── Unchanged / omitted: no ?connectorId = the filter forced absent, byte for byte ──
  /** One request, its response and the SQL statements it ran. */
  const traced = async (session: string, qs: string, forcedAbsent: boolean) => {
    __forceAgentFilterAbsentForTests(forcedAbsent);
    try {
      log.length = 0;
      const r = await get(session, qs);
      return { ...r, sql: [...log] };
    } finally {
      __forceAgentFilterAbsentForTests(false);
    }
  };
  const sameAsForcedAbsent = async (session: string, first: string, label: string, keep = "limit=2") => {
    let qs = first;
    let pages = 0;
    for (;;) {
      const mine = await traced(session, qs, false);
      const absent = await traced(session, qs, true);
      assert.equal(mine.status, 200, `${label}: page ${pages + 1} is 200`);
      assert.equal(mine.status, absent.status, `${label}: page ${pages + 1} same status`);
      assert.equal(mine.text, absent.text, `${label}: page ${pages + 1} body byte-identical to the filter forced absent`);
      assert.deepEqual(mine.sql, absent.sql, `${label}: page ${pages + 1} same SQL statements, same order, same params`);
      assert.ok(mine.sql.length > 0, `${label}: the query log saw the request`);
      assert.ok(!mine.sql.some((q) => /from connectors/i.test(q)), `${label}: no ownership query`);
      assert.ok(!mine.text.includes('"connectorId"'), `${label}: no connectorId key without the filter`);
      pages++;
      const next = json(mine).nextCursor;
      if (!next) return pages;
      qs = [keep, `cursor=${next}`].filter(Boolean).join("&");
    }
  };
  assert.ok((await sameAsForcedAbsent(A, "limit=2", "tenant A, limit 2")) >= 5);
  assert.equal(await sameAsForcedAbsent(A, "", "tenant A, default limit"), 1);
  assert.ok((await sameAsForcedAbsent(A, "limit=2&outcome=booked", "tenant A, booked, limit 2")) >= 2);
  assert.equal(await sameAsForcedAbsent(B, "", "tenant B"), 1);
  assert.ok((await sameAsForcedAbsent(ADMIN, `asUserId=${A}&limit=3`, "admin as A", `asUserId=${A}&limit=3`)) >= 3);
  assert.equal(await sameAsForcedAbsent(ADMIN, "", "admin, own (empty) account"), 1);
  // The seam is effective: forced absent, a ?connectorId= (own, foreign,
  // malformed) is ignored and the response is the no-param one.
  const noParam = await traced(A, "", false);
  for (const qs of [`connectorId=${KA1}`, `connectorId=${KB}`, "connectorId=not-a-uuid"]) {
    const forced = await traced(A, qs, true);
    assert.equal(forced.status, 200, `seam: ${qs} ignored (200)`);
    assert.equal(forced.text, noParam.text, `seam: ${qs} ignored (no-param body)`);
    assert.deepEqual(forced.sql, noParam.sql, `seam: ${qs} ignored (no-param SQL)`);
  }
  assert.notEqual((await traced(A, `connectorId=${KA1}`, false)).text, noParam.text, "seam released: the filter applies again");
  const allA = json(await get(A, ""));
  assert.equal(allA.items.length, 9, "the unfiltered list keeps every account call (all agents + reception)");

  // ── Allowed: own connector, live ──
  const k1 = json(await get(A, `connectorId=${KA1}`));
  assert.deepEqual(k1.items.map((i: { id: string }) => i.id), [cid(5), cid(4), cid(3), cid(2), cid(1)], "only KA1's calls, newest first, id desc on ties");
  assert.equal(k1.connectorId, KA1, "the applied filter is echoed");
  assert.deepEqual(k1.figures, { callsReceived: 5, booked: 3, transferred: 1 }, "figures cover this agent's calls of the period");
  assert.deepEqual(k1.period, allA.period);
  assert.equal(k1.accountLanguage, allA.accountLanguage);
  assert.equal(k1.nextCursor, null);
  // Case-insensitive id, canonical echo.
  const k1Upper = await get(A, `connectorId=${KA1.toUpperCase()}`);
  assert.equal(k1Upper.status, 200);
  assert.equal(k1Upper.text, (await get(A, `connectorId=${KA1}`)).text, "uppercase id = same response");

  // Row shape unchanged: a filtered row is the unfiltered row, byte for byte.
  const unfilteredById = new Map(allA.items.map((i: { id: string }) => [i.id, JSON.stringify(i)]));
  for (const i of k1.items) assert.equal(JSON.stringify(i), unfilteredById.get(i.id), `row ${i.id} unchanged under the filter`);

  // ── Allowed: own connector, soft-deleted → its calls still listed ──
  const k2 = await get(A, `connectorId=${KA2}`);
  assert.equal(k2.status, 200, "a soft-deleted connector of the account is still a valid filter");
  assert.deepEqual(json(k2).items.map((i: { id: string }) => i.id), [cid(7), cid(6)]);
  assert.deepEqual(json(k2).figures, { callsReceived: 2, booked: 1, transferred: 0 });

  // ── Allowed: admin with ?asUserId → the TARGET account's connectors ──
  const adminA = await get(ADMIN, `asUserId=${A}&connectorId=${KA1}`);
  assert.equal(adminA.status, 200);
  assert.equal(adminA.text, (await get(A, `connectorId=${KA1}`)).text, "admin as A sees exactly what A sees");
  assert.equal((await get(ADMIN, `asUserId=${A}&connectorId=${KA2}`)).status, 200, "admin as A, A's deleted connector");
  assert.deepEqual(json(await get(ADMIN, `asUserId=${B}&connectorId=${KB}`)).items.map((i: { id: string }) => i.id), [cid(11), cid(10)]);
  assert.deepEqual(json(await get(B, `connectorId=${KB}`)).items.map((i: { id: string }) => i.id), [cid(11), cid(10)]);

  // ── Refused: another account's / unknown / malformed → identical, one query each ──
  const refusals: Array<[string, string, string]> = [
    ["A asks B's connector", A, `connectorId=${KB}`],
    ["A asks an unknown uuid", A, `connectorId=${UNKNOWN}`],
    ["A asks a malformed id", A, "connectorId=not-a-uuid"],
    ["A asks an empty id", A, "connectorId="],
    ["A asks an injection-shaped id", A, `connectorId=${encodeURIComponent("' OR 1=1 --")}`],
    ["A asks a uuid with a suffix", A, `connectorId=${KA1}x`],
    ["B asks A's live connector", B, `connectorId=${KA1}`],
    ["B asks A's deleted connector", B, `connectorId=${KA2}`],
    ["admin as B asks A's connector", ADMIN, `asUserId=${B}&connectorId=${KA1}`],
    ["admin as A asks B's connector", ADMIN, `asUserId=${A}&connectorId=${KB}`],
    ["admin without asUserId asks A's connector", ADMIN, `connectorId=${KA1}`],
    ["A asks B's connector with ?outcome", A, `outcome=booked&connectorId=${KB}`],
  ];
  let refusalText: string | null = null;
  for (const [label, session, qs] of refusals) {
    log.length = 0;
    const r = await get(session, qs);
    assert.equal(r.status, 404, `${label}: 404`);
    refusalText ??= r.text;
    assert.equal(r.text, refusalText, `${label}: byte-identical body`);
    const connectorQueries = log.filter((q) => /from connectors/i.test(q));
    assert.equal(connectorQueries.length, 1, `${label}: exactly one ownership query`);
    assert.ok(!log.some((q) => /from calls/i.test(q)), `${label}: no calls query`);
  }
  assert.equal(refusalText, JSON.stringify({ error: "not_found" }));
  // The allowed path runs the same single ownership query (same timing class).
  log.length = 0;
  await get(A, `connectorId=${KA1}`);
  assert.equal(log.filter((q) => /from connectors/i.test(q)).length, 1, "allowed: one ownership query too");
  // No filter → no ownership query at all.
  log.length = 0;
  await get(A, "");
  assert.equal(log.filter((q) => /from connectors/i.test(q)).length, 0, "absent param: no ownership query");

  // ── No N+1: the query count does not grow with the page size ──
  const countFor = async (qs: string) => {
    log.length = 0;
    const r = await get(A, qs);
    assert.equal(r.status, 200);
    return log.length;
  };
  assert.equal(await countFor(`connectorId=${KA1}&limit=1`), await countFor(`connectorId=${KA1}&limit=50`), "same query count for 1 or 5 rows");
  assert.equal(
    await countFor(`connectorId=${KA1}&outcome=booked&limit=1`),
    await countFor(`connectorId=${KA1}&outcome=booked&limit=50`),
    "same query count for 1 or 3 rows (filtered)",
  );

  // ── Pagination: limit 2, the cursor alone carries the agent filter ──
  const paged = await walk(A, `connectorId=${KA1}&limit=2`, "limit=2");
  assert.deepEqual(paged.ids, k1.items.map((i: { id: string }) => i.id), "pages = the full agent list, no gap, no duplicate");
  assert.equal(paged.bodies.length, 3);
  for (const b of paged.bodies) {
    assert.equal(b.connectorId, KA1, "every page echoes the filter");
    assert.deepEqual(b.figures, k1.figures, "figures do not move between pages");
  }
  const c1 = decodeCursor(paged.bodies[0].nextCursor as string);
  assert.equal(c1?.connectorId, KA1, "the cursor carries the agent filter");
  assert.ok(!("outcome" in c1!), "no outcome in an agent-only cursor");

  // ── Combined with ?outcome= ──
  const booked = await walk(A, `connectorId=${KA1}&outcome=booked&limit=1`, "limit=1");
  assert.deepEqual(booked.ids, [cid(5), cid(3), cid(1)], "KA1's booked calls only, every page full");
  for (const b of booked.bodies) {
    assert.equal(b.outcome, "booked");
    assert.equal(b.connectorId, KA1);
    assert.deepEqual(b.figures, k1.figures, "figures: the agent's period, not the outcome filter");
  }
  const cb = decodeCursor(booked.bodies[0].nextCursor as string);
  assert.equal(cb?.outcome, "booked");
  assert.equal(cb?.connectorId, KA1);
  assert.deepEqual(
    json(await get(A, `connectorId=${KA2}&outcome=booked`)).items.map((i: { id: string }) => i.id),
    [cid(6)],
    "deleted connector + outcome",
  );
  assert.deepEqual(json(await get(A, `connectorId=${KA1}&outcome=cancelled`)).items, [], "no match = empty 200 list");
  assert.deepEqual(
    json(await get(A, `connectorId=${KA1}&outcome=transferred`)).items.map((i: { id: string }) => i.id),
    [cid(4)],
  );

  // ── Cursor misuse ──
  const kCursor = paged.bodies[0].nextCursor as string;
  const plainCursor = json(await get(A, "limit=2")).nextCursor as string;
  const invalidCursor = JSON.stringify({ error: "invalid_cursor" });
  for (const [label, qs] of [
    ["agent cursor + another agent", `cursor=${kCursor}&connectorId=${KA2}`],
    ["agent cursor + B's agent", `cursor=${kCursor}&connectorId=${KB}`],
    ["unfiltered cursor + an agent", `cursor=${plainCursor}&connectorId=${KA1}`],
    ["unfiltered cursor + B's agent", `cursor=${plainCursor}&connectorId=${KB}`],
    ["unfiltered cursor + malformed", `cursor=${plainCursor}&connectorId=nope`],
  ]) {
    const r = await get(A, qs);
    assert.equal(r.status, 400, `${label}: 400`);
    assert.equal(r.text, invalidCursor, `${label}: invalid_cursor`);
  }
  assert.equal((await get(A, `cursor=${kCursor}&connectorId=${KA1}`)).status, 200, "same agent repeated with the cursor");
  // A cursor made for A's agent, replayed by B: the ownership check still runs → the same 404.
  const replay = await get(B, `cursor=${kCursor}`);
  assert.equal(replay.status, 404);
  assert.equal(replay.text, refusalText, "a cursor carrying another account's agent → the same refusal");

  // GET /api/dashboard/client-visits: one row per phone of this account, the
  // latest name that is not empty, the past visits counted, last and next.
  {
    const { GET: visits } = await import("../../app/api/dashboard/client-visits/route");
    const day = (n: number) => new Date(Math.floor(Date.now() / 1000) * 1000 + n * 86_400_000).toISOString();
    let n = 0;
    const visit = (user: string, phone: string, name: string, at: string, cancelled = false) =>
      exec(sql`INSERT INTO client_visits (user_id, event_id, client_phone, client_name, starts_at, cancelled) VALUES (${user}, ${`mock-${n++}`}, ${phone}, ${name}, ${at}, ${cancelled})`);
    const [d3, d2, d1, next] = [-3, -2, -1, 2].map(day);
    await visit(A, "+15550001001", "Older, Name", d3);
    await visit(A, "+15550001001", 'Latest "Name", {with} marks', d2);
    await visit(A, "+15550001001", "", d1);
    await visit(A, "+15550001001", "Cancelled", day(-0.5), true);
    await visit(A, "+15550001002", "", d2);
    await visit(A, "+15550001002", "", next);
    await visit(B, "+15550001001", "Another account", d1);
    setTestSession(A);
    const res = await visits(new NextRequest("http://localhost/api/dashboard/client-visits"));
    assert.equal(res.status, 200);
    assert.deepEqual(((await res.json()) as { clients: unknown[] }).clients, [
      { phone: "+15550001001", name: 'Latest "Name", {with} marks', visits: 3, lastVisitAt: d1, nextVisitAt: null, regular: true },
      { phone: "+15550001002", name: "", visits: 1, lastVisitAt: d2, nextVisitAt: next, regular: false },
    ]);
    console.log("ok: client visits, one row per phone with its latest name");
  }

  await exec(sql`DELETE FROM events`);
  await exec(sql`DELETE FROM users`);
  console.log("ALL CALLS-CONNECTOR-FILTER DB TESTS PASSED");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
