// Double of @/lib/google for lib/upcoming-bookings.ts ONLY
// (scripts/tests/display-timezone-db.test.ts). No request leaves the machine.
type Item = { id?: string; start?: { dateTime?: string; date?: string } };
export type CalendarDouble = { answer: () => Promise<{ items?: Item[]; nextPageToken?: string }>; calls: { query: Record<string, unknown>; timeout?: number }[]; connected: boolean };
const c = () => (globalThis as unknown as { __tzCalendar: CalendarDouble }).__tzCalendar;

export const getTenantGoogleClients = async () =>
  c().connected
    ? { calendarId: "primary", calendar: { events: { list: async (query: Record<string, unknown>, o?: { timeout?: number }) => (c().calls.push({ query, timeout: o?.timeout }), { data: await c().answer() }) } } }
    : null;
