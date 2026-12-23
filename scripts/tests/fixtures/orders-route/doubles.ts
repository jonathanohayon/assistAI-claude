// Doubles of what app/api/dashboard/orders/route.ts imports, for
// scripts/tests/local-number-rule.test.ts: no session, Google or database.
import { localNumberRule } from "../../../../lib/local-number-rule";

export type OrdersState = { timeZone: string | null; numbers: string[]; events: unknown[]; sheetId: string; written: { valueInputOption: string; values: string[][] }[] };
const s = () => (globalThis as unknown as { __orders: OrdersState }).__orders;

export const resolveTargetUserId = async () => ({ userId: "u" });
export const unverifiedRefusal = () => new Response(null, { status: 403 });
export const receptionOnlyRefusal = async () => null;
export const ensureSheet = async () => {};
export const getOrdersSheetId = async () => s().sheetId;
export const loadLocalNumberRule = async (_id: string, zone: string) => localNumberRule(zone, s().numbers);
export const getTenantGoogleClients = async () => ({
  calendarId: "primary",
  timeZone: s().timeZone,
  calendar: { events: { list: async () => ({ data: { items: s().events } }) } },
  sheets: {
    spreadsheets: {
      values: {
        clear: async () => ({}),
        update: async (o: { valueInputOption: string; requestBody: { values: string[][] } }) => {
          s().written.push({ valueInputOption: o.valueInputOption, values: o.requestBody.values });
        },
      },
    },
  },
});
