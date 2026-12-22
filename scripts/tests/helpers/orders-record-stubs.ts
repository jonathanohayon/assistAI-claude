// Test-only stand-in for the I/O modules of app/api/orders/record/route.ts
// ("@/lib/tenant", "@/lib/tile-toggles", "@/lib/google", "@/lib/tenant-sheets",
// "@/lib/sheets-helpers", "@/lib/logger"), mapped in by the test tsconfig of
// scripts/tests/orders-record-wire.test.ts, never imported by the app.
// Mock data only: one tenant, its toggle on, fake Google clients; the sheet
// write is programmable (succeed, or throw a googleapis-shaped error).

export type StubEvent = { event: string; message: string; level?: string; userId?: string | null; metadata?: Record<string, unknown> };

export const ordersStub: {
  sheetFailure: (() => Error) | null;
  events: StubEvent[];
  /** users.time_zone of the account. */
  timeZone: string | null;
  rows: unknown[][];
} = { sheetFailure: null, events: [], timeZone: null, rows: [] };

const TENANT = { user: { id: "00000000-0000-4000-8000-0000000c0de1" }, config: {} };

// "@/lib/tenant"
export async function resolveTenantByPhone() {
  return TENANT;
}
export async function resolveTenantByUserId() {
  return TENANT;
}

// "@/lib/tile-toggles"
export async function getTileToggles() {
  return { orders: true };
}

// "@/lib/google"
export async function getTenantGoogleClients() {
  return { sheets: {}, timeZone: ordersStub.timeZone };
}

// "@/lib/tenant-sheets"
export async function getOrdersSheetId() {
  return "mock-sheet-id";
}

// "@/lib/sheets-helpers"
export const forceTextPhone = (phone: string): string => phone;
export async function ensureSheet(): Promise<number> {
  if (ordersStub.sheetFailure) throw ordersStub.sheetFailure();
  return 1;
}
export async function prependRow(args: { newRow: unknown[] }): Promise<void> {
  ordersStub.rows.push(args.newRow);
}

// "@/lib/logger"
export async function logEvent(ev: StubEvent): Promise<void> {
  ordersStub.events.push(ev);
}
