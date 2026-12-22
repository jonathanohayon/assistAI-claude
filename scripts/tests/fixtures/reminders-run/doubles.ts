// Doubles for scripts/tests/appointment-reminders-run-db.test.ts: a calendar in
// memory, and a WhatsApp that only records. The rest of lib/whatsapp is real.
export * from "../../../../lib/whatsapp";

export type RunState = {
  /** Per account: tomorrow's events, "down" (the calendar can't be read) or "revoked" (Google access gone). */
  calendars: Record<string, { id: string; phone: string }[] | "down" | "revoked">;
  sent: string[];
  /** Called at each send. */
  onSend: (to: string) => Promise<{ ok: boolean }>;
};
const s = () => (globalThis as unknown as { __remindersRun: RunState }).__remindersRun;

export const getTenantGoogleClients = async (userId: string) => ({
  calendarId: "primary",
  calendar: {
    events: {
      list: async (o: { timeMin: string }, opts?: { timeout?: number }) => {
        // The limit the route asks for; the real client keeps it (reminders-calendar-limit.test.ts).
        if (opts?.timeout !== 30_000) throw new Error("mock: a calendar read without its limit");
        const c = s().calendars[userId];
        if (c === "revoked") throw Object.assign(new Error("mock: invalid_grant"), { status: 400, response: { status: 400, data: { error: "invalid_grant" } } });
        if (!c || c === "down") throw Object.assign(new Error("mock: calendar down"), { status: 503 });
        const start = new Date(Date.parse(o.timeMin) + 10 * 3600_000).toISOString();
        return { data: { items: c.map((e) => ({ id: e.id, summary: "RDV A — Dana", description: `Tel : ${e.phone}`, start: { dateTime: start } })) } };
      },
    },
  },
});
export const sendWhatsApp = async (o: { to: string }) => {
  s().sent.push(o.to);
  return s().onSend(o.to);
};
