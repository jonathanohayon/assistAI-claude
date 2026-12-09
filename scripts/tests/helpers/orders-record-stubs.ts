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
} = { sheetFailure: null, events: [] };

const TENANT = { user: { id: "00000000-0000-4000-8000-0000000c0de1" }, config: {} };

// "@/lib/tenant"
export async function resolveTenantByPhone(_phone: string) {
  return TENANT;
}
export async function resolveTenantByUserId(_userId: string) {
  return TENANT;
}

// "@/lib/tile-toggles"
export async function getTileToggles(_userId: string) {
  return { orders: true };
}

// "@/lib/google"
export async function getTenantGoogleClients(_userId: string) {
  return { sheets: {} };
}

// "@/lib/tenant-sheets"
export async function getOrdersSheetId(_userId: string) {
  return "mock-sheet-id";
}

// "@/lib/sheets-helpers"
export const forceTextPhone = (phone: string): string => phone;
export async function ensureSheet(_args: unknown): Promise<number> {
  if (ordersStub.sheetFailure) throw ordersStub.sheetFailure();
  return 1;
}
export async function prependRow(_args: unknown): Promise<void> {}

// "@/lib/logger"
export async function logEvent(ev: StubEvent): Promise<void> {
  ordersStub.events.push(ev);
}
