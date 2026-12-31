// For the DB suites of the call-centres app's campaigns: the real internal
// routes, two accounts of the app, and rows planted from the shared examples
// (scripts/tests/fixtures/call-centres-campaigns.json). Mock data only.
import assert from "node:assert/strict";

import type { AgentInput } from "../../../lib/call-centres-api/agent-input";
import type { Campaign } from "../../../lib/call-centres-api/campaign-row";
import { sale } from "./call-centres-agent-samples";

export type Row = Record<string, unknown>;
export type Answer = { status: number; json: Row };
type Ambient = { session: { user: { id: string } } | null; headers: Record<string, string>; reads: string[] };

export const SECRET = "mock-secret-0123456789-0123456789-abc";
const HASH = "mock-hash-never-compared";
const API = "https://app.example.com/api/internal/call-centres/v1/";
export const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
export const [ONE, TWO, RECEPTION, ADMIN] = [0xa01, 0xa02, 0xa03, 0xa04].map(id);

/** Checks the database is a local throwaway one and sets the mock environment. Call it before any app module is loaded. */
export function mockEnv(url: string): Ambient {
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
  if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
    throw new Error("refusing to run with provider env set");
  }
  const ambient = (globalThis as unknown as { __ccAmbient?: Ambient }).__ccAmbient;
  if (!ambient) throw new Error("module hooks missing: run through the suite's own .sh");
  globalThis.fetch = (async () => {
    throw new Error("network is disabled in this test");
  }) as typeof fetch;
  Object.assign(process.env, { DATABASE_URL: url, AUTH_SECRET: "db-test-secret-not-a-real-one", CALL_CENTRES_API_SECRET: SECRET, SITES_LIVE: "leads" });
  return ambient;
}

/** A row planted from what the app reads of it. `now`: beside what the row says. */
export type Planted = Pick<Campaign, "id" | "state" | "name" | "callingHours" | "tries" | "captureFields" | "progress"> &
  Partial<Pick<Campaign, "createdAt" | "successRule" | "startedAt" | "finishedAt" | "pausedBecause" | "endedBecause">>;

export async function campaignsKit() {
  const { NextRequest } = await import("next/server");
  const { sql } = await import("drizzle-orm");
  const { db } = await import("../../../lib/db");
  const { campaignContacts, campaigns, outboundAgents } = await import("../../../lib/db/schema");
  const { newSession } = await import("../../../lib/call-centres-api/session-token");
  const { passwordFingerprint } = await import("../../../lib/auth/password-fingerprint");
  const { saveAgent } = await import("../../../lib/call-centres-api/agent");
  const { checkAgentInput } = await import("../../../lib/call-centres-api/agent-input");
  const { newWindow } = await import("../../../lib/call-centres-api/campaign-window");
  const { columnFields } = await import("../../../lib/call-centres-api/campaign-row");
  const { mayPlaceRealCalls } = await import("../../../lib/call-centres-api/activation");
  assert.equal(mayPlaceRealCalls(ONE), false);

  // The values each query of the app carries: how many at most, and none undefined.
  type Dialect = { sqlToQuery: (...args: unknown[]) => { sql: string; params: unknown[] } };
  const dialect = Object.getPrototypeOf((db as unknown as { dialect: Dialect }).dialect) as Dialect;
  const values = { most: 0, queries: 0, watched: 0 };
  const toQuery = dialect.sqlToQuery;
  dialect.sqlToQuery = function (...args) {
    const query = toQuery.apply(this, args);
    if (values.watched > 0) {
      values.queries++;
      values.most = Math.max(values.most, query.params.length);
      assert.ok(!query.params.includes(undefined), `an undefined value: ${query.sql.slice(0, 200)}`);
    }
    return query;
  };
  const watch = async <T>(run: () => Promise<T>): Promise<T> => {
    values.watched++;
    try {
      return await run();
    } finally {
      values.watched--;
    }
  };

  type Handler = (req: InstanceType<typeof NextRequest>, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
  type Route = Partial<Record<"GET" | "POST", Handler>>;
  const list: Route = await import("../../../app/api/internal/call-centres/v1/campaigns/route");
  const one: Route = await import("../../../app/api/internal/call-centres/v1/campaigns/[id]/route");
  const shared: Route = await import("../../../app/api/internal/call-centres/v1/campaigns/[id]/shared-contacts/route");
  const state: Route = await import("../../../app/api/internal/call-centres/v1/campaigns/[id]/state/route");

  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site, locale) VALUES
    (${ONE}, 'one@example.com', ${HASH}, 'user', true, 'leads', 'fr'),
    (${TWO}, 'two@example.com', ${HASH}, 'user', true, 'leads', 'en'),
    (${RECEPTION}, 'one@example.com', ${HASH}, 'user', true, 'reception', 'he'),
    (${ADMIN}, 'admin@example.com', ${HASH}, 'admin', true, 'reception', 'fr')`);

  const token = (uid: string) => newSession(uid, passwordFingerprint(HASH)).session;

  /** `path`: under the API's own address, with its query. `account` null = no session. */
  async function call(method: "GET" | "POST", path: string, account: string | null, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
    const target = new URL(path, API);
    const [, campaignId = "", what] = target.pathname.slice(new URL(API).pathname.length).split("/");
    const route = !campaignId ? list : what === "shared-contacts" ? shared : what === "state" ? state : one;
    const handler = route[method];
    assert.ok(handler, `no route for ${method} ${path}`);
    const res = await watch(() => handler(
      new NextRequest(target, {
        method,
        headers: { "x-cc-secret": SECRET, ...(account ? { "x-cc-session": token(account) } : {}), ...headers },
        ...(body === undefined || method === "GET" ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
      }),
      { params: Promise.resolve({ id: decodeURIComponent(campaignId) }) },
    ));
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    return { status: res.status, json: text ? (JSON.parse(text) as Row) : {} };
  }

  async function setAgent(uid: string, over: Partial<Record<keyof AgentInput, unknown>> | null): Promise<string | null> {
    await db.execute(sql`DELETE FROM outbound_agents WHERE user_id = ${uid} AND mission ->> 'app' IS NOT NULL`);
    if (!over) return null;
    const check = checkAgentInput(sale(over));
    assert.ok(check.ok, "the sample agent is valid");
    return (await saveAgent(uid, check.value))!.id;
  }
  /** The agent's calls no longer begin with its first sentence. */
  const outdate = (uid: string) => db.execute(sql`UPDATE outbound_agents SET greeting = 'Bonjour.' WHERE user_id = ${uid} AND mission ->> 'app' IS NOT NULL`);

  let phone = 33_199_000_000;
  const newPhone = () => `+${++phone}`;

  const STATUS = { draft: "draft", running: "running", paused: "paused", finished: "completed" } as const;
  async function plant(uid: string, c: Planted, over: { window?: Row; phones?: string[] } = {}) {
    const [agent] = await db.select({ id: outboundAgents.id }).from(outboundAgents).where(sql`user_id = ${uid} AND mission ->> 'app' IS NOT NULL`);
    const { days, windows } = c.callingHours;
    await db.insert(campaigns).values({
      id: c.id,
      userId: uid,
      agentId: agent?.id ?? null,
      name: c.name,
      status: STATUS[c.state],
      successCriteria: c.successRule ?? "",
      extractionSchema: columnFields(c.captureFields),
      retryRules: { maxAttempts: c.tries, retryOn: ["no_answer", "busy", "voicemail"], backoffMinutes: 60 },
      callWindow: { ...newWindow({ days, windows }), ...(c.endedBecause ? { endedBecause: c.endedBecause } : {}), ...over.window } as (typeof campaigns.$inferInsert)["callWindow"],
      ...(c.createdAt ? { createdAt: new Date(c.createdAt) } : {}),
      startedAt: c.startedAt ? new Date(c.startedAt) : null,
      completedAt: c.finishedAt ? new Date(c.finishedAt) : null,
    });
    const { callableTotal, called, remaining, inCall } = c.progress;
    if (callableTotal === 0) return;
    // Those waiting last: the ones nobody called yet.
    await db.insert(campaignContacts).values(
      Array.from({ length: callableTotal }, (_, i) => ({
        campaignId: c.id,
        userId: uid,
        phoneNumber: over.phones?.[callableTotal - 1 - i] ?? newPhone(),
        attempts: i < called ? 1 : 0,
        status: i >= callableTotal - remaining ? "queued" : i < inCall ? "calling" : i < called ? "completed" : "skipped",
        ...(i < inCall && i < callableTotal - remaining ? { callState: "in_call", callStateAt: new Date() } : {}),
      })),
    );
  }

  const wipe = () => db.execute(sql`DELETE FROM campaigns`);
  const storedRow = async (cid: string) => JSON.stringify((await db.execute(sql`SELECT * FROM campaigns WHERE id = ${cid}`))[0] ?? null);

  return { db, sql, call, setAgent, outdate, plant, wipe, newPhone, storedRow, watch, values };
}
export type Kit = Awaited<ReturnType<typeof campaignsKit>>;
