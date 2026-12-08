// Payload snapshot for scripts/openai-latest-model-db.sh: calls the REAL
// worker config routes (/api/agent/session-config for every inbound origin,
// the campaign and outbound-test routes) for the mock accounts of
// scripts/fixtures/openai-latest-model-seed.sql and writes each response's
// status + body text ("updatedAt" masked). Runs unchanged on origin/main (the
// .sh copies it into a throwaway main worktree) and on the branch.
//   SNAP_OUT=<file> DATABASE_URL=<throwaway db> INTERNAL_SECRET=mock npx tsx scripts/openai-latest-model-snapshot.ts
// Branch only: OPENAI21_MOCK_LATEST=<id> serves that id as the catalogue's
// latest OpenAI model (the test seam of lib/openai-latest-model.ts).
import { writeFileSync } from "node:fs";
import { NextRequest } from "next/server";

const id = (s: string) => `00000000-0000-4000-8000-${s.padStart(12, "0")}`;
const mask = (t: string) => t.replace(/"updatedAt":"[^"]+"/g, '"updatedAt":"*"');

async function main() {
  const host = new URL(process.env.DATABASE_URL!).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") throw new Error(`refusing non-local database host ${host}`);
  // Nothing leaves the process.
  globalThis.fetch = (async () => {
    throw new Error("snapshot: no network");
  }) as typeof fetch;
  const mock = process.env.OPENAI21_MOCK_LATEST;
  if (mock) {
    const m = await import("../lib/openai-latest-model");
    m.setOpenaiCatalogueForTests({ resolve: m.mockLatestResolver(mock), alert: async () => undefined });
  }
  const H = { "x-internal-secret": process.env.INTERNAL_SECRET! };
  const routes = {
    session: (await import("../app/api/agent/session-config/route")).GET,
    campaign: (await import("../app/api/agent/campaign-config/route")).GET,
    otest: (await import("../app/api/agent/outbound-test-config/route")).GET,
  };
  const cases: Array<[string, keyof typeof routes, string]> = [
    ["web default", "session", `origin=web&userId=${id("1a1")}`],
    ["phone default", "session", "origin=phone&phone=%2B15550000101&caller=%2B15550000999"],
    ["call_me default", "session", `origin=call_me&userId=${id("1a1")}`],
    ["web explicit-mini", "session", `origin=web&userId=${id("1a2")}`],
    ["web grok-he", "session", `origin=web&userId=${id("1a3")}`],
    ["phone grok-he", "session", "origin=phone&phone=%2B15550000103&caller=%2B15550000999"],
    ["web grok-fr", "session", `origin=web&userId=${id("1a4")}`],
    ["web pinned-2.1", "session", `origin=web&userId=${id("1a5")}`],
    ["web empty-model", "session", `origin=web&userId=${id("1a6")}`],
    ["campaign default", "campaign", `campaignId=${id("1d1")}&contactId=${id("1e1")}`],
    ["session campaign default", "session", `origin=campaign&campaignId=${id("1d1")}&contactId=${id("1e1")}`],
    ["otest default", "otest", `agentId=${id("1c1")}`],
    ["otest grok-he account", "otest", `agentId=${id("1c2")}`],
  ];
  const out: Record<string, { status: number; text: string }> = {};
  for (const [name, route, q] of cases) {
    const res = await routes[route](new NextRequest(`http://localhost/x?${q}`, { headers: H }));
    out[name] = { status: res.status, text: mask(await res.text()) };
  }
  writeFileSync(process.env.SNAP_OUT!, JSON.stringify(out, null, 1));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
