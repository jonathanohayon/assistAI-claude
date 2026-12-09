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
  // Branch only (main has no such module): any opener cache miss renders through a FAKE that throws,
  // never the real render. Every opener case is pre-seeded (scripts/reception-stored-voice-opener-seed.ts).
  try {
    const m = await import("../lib/greeting-opener" as string);
    m.openerDeps.render = async () => {
      throw new Error("snapshot: no render");
    };
  } catch {
    // main: the route renders nothing on a cache hit.
  }
  const H = { "x-internal-secret": process.env.INTERNAL_SECRET! };
  const { GET } = await import("../app/api/agent/session-config/route");
  const opener = (await import("../app/api/agent/greeting-audio/route")).GET;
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
    ["web grok-he-calm", `origin=web&userId=${id("5ac")}`],
    ["call_me warm", `origin=call_me&userId=${id("5a2")}`],
    // M5 Q1: a connector on the dialed number WITHOUT its own voice follows the account's voice.
    ["phone connector-no-voice dynamic", "origin=phone&phone=%2B15550000520&caller=%2B15550000999"],
  ];
  // The opener audio (/api/agent/greeting-audio) per number: status, voice, text, the cached bytes.
  const openers: Array<[string, string]> = [
    ["opener null", "+15550000511"],
    ["opener warm", "+15550000512"],
    ["opener dynamic", "+15550000513"],
    ["opener calm", "+15550000514"],
    ["opener professional", "+15550000515"],
    ["opener drift", "+15550000516"],
    ["opener unreadable", "+15550000517"],
    ["opener grok-fr-calm", "+15550000518"],
    ["opener grok-he-fallback", "+15550000519"],
    ["opener connector-no-voice dynamic", "+15550000520"],
    ["opener grok-he-calm", "+15550000521"],
  ];
  const out: Record<string, { status: number; text: string }> = {};
  for (const [name, q] of cases) {
    const res = await GET(new NextRequest(`http://localhost/x?${q}`, { headers: H }));
    out[name] = { status: res.status, text: mask(await res.text()) };
  }
  for (const [name, phone] of openers) {
    const res = await opener(new NextRequest(`http://localhost/api/agent/greeting-audio?phone=${encodeURIComponent(phone)}`, { headers: H }));
    const body = Buffer.from(await res.arrayBuffer());
    out[name] = {
      status: res.status,
      text: JSON.stringify({
        voice: res.headers.get("x-voice"),
        sampleRate: res.headers.get("x-sample-rate"),
        openerText: res.headers.get("x-opener-text"),
        audio: body.toString("utf8"),
      }),
    };
  }
  writeFileSync(process.env.SNAP_OUT!, JSON.stringify(out, null, 1));
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
