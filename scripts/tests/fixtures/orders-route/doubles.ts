// Doubles of what app/api/dashboard/orders/route.ts imports, for
// scripts/tests/local-number-rule.test.ts: no session, Google or database.
import { localNumberRule } from "../../../../lib/local-number-rule";

export type OrdersState = { timeZone: string | null; numbers: string[]; events: unknown[]; sheetId: string; written: { valueInputOption: string; insertDataOption?: string; values: string[][] }[]; rows?: string[][]; unreadable?: boolean };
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
        // No clear, no update: the export may only read and append.
        get: async () => {
          if (s().unreadable) throw new Error("mock: no access");
          return { data: { values: s().rows } };
        },
        append: async (o: { valueInputOption: string; insertDataOption?: string; requestBody: { values: string[][] } }) => {
          s().written.push({ valueInputOption: o.valueInputOption, insertDataOption: o.insertDataOption, values: o.requestBody.values });
        },
      },
    },
  },
});
