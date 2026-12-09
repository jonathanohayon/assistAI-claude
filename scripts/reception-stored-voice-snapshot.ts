// Payload snapshot for scripts/reception-stored-voice-db.sh: calls the REAL
// worker config route (/api/agent/session-config, web + phone origins) for the
// mock accounts of scripts/fixtures/reception-stored-voice-seed.sql and writes
// each response's status + body text ("updatedAt" masked). Runs unchanged on
// the PINNED main tree (the .sh copies it into a throwaway worktree) and on
// the branch (RECEPTION_STORED_VOICE unset or "on", set by the .sh).
//   SNAP_OUT=<file> DATABASE_URL=<throwaway db> INTERNAL_SECRET=mock npx tsx scripts/reception-stored-voice-snapshot.ts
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
  const H = { "x-internal-secret": process.env.INTERNAL_SECRET! };
  const { GET } = await import("../app/api/agent/session-config/route");
  const cases: Array<[string, string]> = [
    ["web null", `origin=web&userId=${id("5a1")}`],
    ["web warm", `origin=web&userId=${id("5a2")}`],
    ["web dynamic", `origin=web&userId=${id("5a3")}`],
    ["phone dynamic", "origin=phone&phone=%2B15550000513&caller=%2B15550000999"],
    ["web calm", `origin=web&userId=${id("5a4")}`],
    ["web professional", `origin=web&userId=${id("5a5")}`],
    ["web drift", `origin=web&userId=${id("5a6")}`],
    ["phone drift", "origin=phone&phone=%2B15550000516&caller=%2B15550000999"],
    ["web unreadable", `origin=web&userId=${id("5a7")}`],
    ["web grok-fr-calm", `origin=web&userId=${id("5a8")}`],
    ["web grok-he-fallback", `origin=web&userId=${id("5a9")}`],
    ["call_me warm", `origin=call_me&userId=${id("5a2")}`],
  ];
  const out: Record<string, { status: number; text: string }> = {};
  for (const [name, q] of cases) {
    const res = await GET(new NextRequest(`http://localhost/x?${q}`, { headers: H }));
    out[name] = { status: res.status, text: mask(await res.text()) };
  }
  writeFileSync(process.env.SNAP_OUT!, JSON.stringify(out, null, 1));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
