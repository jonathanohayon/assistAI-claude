// Alert grouping across accounts (PROBE of the current behaviour).
// Before any grouping: every due reminder, every read transition and every
// recovery is its own message, one per account.
// Mock data only: in-memory stores, a mock ledger, a simulated clock, no DB,
// no network.
// Run with:  TZ=UTC npx tsx scripts/tests/alert-grouping.test.ts
//            TZ=Asia/Jerusalem npx tsx scripts/tests/alert-grouping.test.ts

import assert from "node:assert/strict";

delete process.env.DATABASE_URL;
for (const k of Object.keys(process.env)) {
  if (/^(RESEND|TWILIO|WHATSAPP|ADMIN_ALERT)/.test(k)) delete process.env[k];
}
globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const HOUR = 3_600_000;
const MIN = 60_000;
const DAY = 24 * HOUR;
// 12:00 UTC = 14:00 in Jerusalem: outside quiet hours.
const T0 = Date.parse("2026-12-09T12:00:00Z");

type AlertArgs = Parameters<typeof import("../../lib/alerts").alertAdmins>[0];

async function main() {
  const m = await import("../../lib/agent/tool-outcome-alert");
  type Fam = import("../../lib/agent/tool-outcome-alert").ToolFamily;
  const sent: AlertArgs[] = [];
  const ledger = new Map<string, number>();
  let now = T0;
  const states = new Map<string, unknown>();
  const wstates = new Map<string, unknown>();
  const hours = new Map<string, unknown>();
  const kv = <T,>(map: Map<string, unknown>) => ({
    read: async (u: string, f: Fam) => structuredClone((map.get(`${u}:${f}`) as T) ?? null),
    write: async (u: string, f: Fam, st: T) => void map.set(`${u}:${f}`, structuredClone(st)),
    clear: async (u: string, f: Fam) => void map.delete(`${u}:${f}`),
  });
  const deps = {
    alert: async (a: AlertArgs) => {
      const last = ledger.get(a.key);
      if (last !== undefined && now - last < a.dedupMs) return false;
      ledger.set(a.key, now);
      sent.push(a);
      return true;
    },
    state: kv<import("../../lib/agent/tool-outcome-alert").ToolOutcomeState>(states),
    writeState: {
      ...kv<import("../../lib/agent/tool-outcome-alert").WriteState>(wstates),
      list: async () =>
        [...wstates.entries()].map(([k, st]) => ({ userId: k.split(":")[0], family: k.split(":")[1] as Fam, state: structuredClone(st) as import("../../lib/agent/tool-outcome-alert").WriteState })),
    },
    writeHour: {
      read: async (k: string) => structuredClone((hours.get(k) as import("../../lib/agent/tool-outcome-alert").WriteHourState) ?? null),
      write: async (k: string, st: unknown) => void hours.set(k, structuredClone(st)),
      prune: async () => {},
    },
    now: () => now,
  };
  const accounts = Array.from({ length: 10 }, (_, i) => `acc-${i + 1}`);
  const read = { family: "calendar", access: "read", outcome: "not_known", kind: "timeout" } as const;
  const done = { family: "calendar", access: "read", outcome: "done" } as const;
  const write = { family: "orders", access: "write", outcome: "not_known", kind: "5xx" } as const;

  // PROBE 1: 10 read transitions in one hour → 10 alerts.
  for (const u of accounts) for (let i = 0; i < 3; i++) await m.onToolOutcome({ userId: u, fields: read }, deps);
  assert.equal(sent.length, 10, "probe: 10 read transitions in an hour → 10 alerts");
  console.log("ok: probe: 10 read transitions in one hour → 10 alerts");

  // PROBE 2: 10 recoveries in one hour → 10 alerts.
  sent.length = 0;
  now = T0 + 2 * HOUR;
  for (const u of accounts) await m.onToolOutcome({ userId: u, fields: done }, deps);
  assert.equal(sent.length, 10, "probe: 10 recoveries in an hour → 10 alerts");
  console.log("ok: probe: 10 recoveries in one hour → 10 alerts");

  // PROBE 3: 10 due reminders → 10 alerts.
  sent.length = 0;
  now = T0 + 3 * HOUR;
  for (const u of accounts) await m.onToolOutcome({ userId: u, fields: write }, deps);
  sent.length = 0;
  now += DAY + 5 * MIN;
  assert.equal(await m.sweepToolOutcomeWriteStates(deps), 10);
  assert.equal(sent.length, 10, "probe: 10 due reminders → 10 alerts");
  console.log("ok: probe: 10 due reminders → 10 alerts");
  console.log("alert-grouping (probe): all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
