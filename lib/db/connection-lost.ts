// What the site does when a database connection closes by itself. The driver
// opens it again (scripts/patch-postgres.mjs); here: how soon, one log line
// with a count, one e-mail to the admins an hour. SERVER-ONLY.

/** Seconds before a connection opens again after `failures` in a row: 1 at most. */
export function reopenAfter(failures: number): number {
  return Math.min(1, (0.5 + Math.random() / 2) * Math.min(3 ** failures / 100, 1));
}

/** One line at start, in production: the driver as the build changes it, or not. */
export function driverLine(driver: unknown): void {
  if (process.env.NODE_ENV !== "production") return;
  if ((driver as { renewed?: boolean }).renewed) console.log("[db] driver changes: in place");
  else console.error("[db] driver changes: MISSING");
}

/** One line for all the losses of this long. */
const LINE_MS = 5_000;
/** The e-mail leaves a little later: the list of admins is in the database. */
const MAIL_MS = 60_000;
const MAIL_EVERY_MS = 60 * 60 * 1000;

export const connectionLostDeps = {
  line: (text: string): void => console.error(text),
  mail: async (count: number): Promise<void> => {
    // Imported late: lib/alerts.ts uses the database, which uses this file.
    const { alertAdmins } = await import("@/lib/alerts");
    await alertAdmins({
      key: "db_connections_lost",
      subject: "Database connections lost",
      body: `The site lost ${count} database connection(s) in about a minute and opens them again by itself. If this comes back, look at the database's restarts.`,
      dedupMs: MAIL_EVERY_MS,
      withoutDatabase: true,
    });
  },
  lineMs: LINE_MS,
  mailMs: MAIL_MS,
};

let sinceLine = 0;
let sinceMail = 0;
let mailedAt = -Infinity;

function later(ms: number, run: () => void): void {
  setTimeout(run, ms).unref?.();
}

/** The driver's `onclose`: `unexpected` is false when the site closed it. */
export function connectionLost(_id: number, unexpected?: boolean): void {
  if (!unexpected) return;
  if (sinceLine++ === 0)
    later(connectionLostDeps.lineMs, () => {
      connectionLostDeps.line(`[db] connections lost: ${sinceLine}`);
      sinceLine = 0;
    });
  if (sinceMail++ === 0)
    later(connectionLostDeps.mailMs, () => {
      const count = sinceMail;
      sinceMail = 0;
      if (Date.now() - mailedAt < MAIL_EVERY_MS) return;
      mailedAt = Date.now();
      void connectionLostDeps.mail(count).catch(() => connectionLostDeps.line("[db] e-mail about lost connections not sent"));
    });
}
