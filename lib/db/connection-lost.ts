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
  const { renewed } = driver as { renewed?: string };
  if (renewed) console.log(`[db] driver changes: ${renewed}`);
  else console.error("[db] driver changes: MISSING");
}

/** One line for all the losses of this long. */
const LINE_MS = 5_000;
/** The e-mail leaves a little later: the list of admins is in the database. */
const MAIL_MS = 60_000;
export const MAIL_EVERY_MS = 60 * 60 * 1000;

const MAILER = Symbol.for("aitamara.db.connections-lost-mailer");
type Mailer = (count: number) => Promise<void>;

/** instrumentation.ts gives the mailer at start: this file must not reach lib/alerts.ts itself. */
export function setConnectionLostMailer(mailer: Mailer): void {
  (globalThis as { [MAILER]?: Mailer })[MAILER] = mailer;
}

export const connectionLostDeps = {
  line: (text: string): void => console.error(text),
  mail: async (count: number): Promise<void> => (globalThis as { [MAILER]?: Mailer })[MAILER]?.(count),
  lineMs: LINE_MS,
  mailMs: MAIL_MS,
};

let sinceLine = 0;
let sinceMail = 0;
let mailedAt = -Infinity;

function later(ms: number, run: () => void): void {
  setTimeout(run, ms).unref?.();
}

/** The driver's `onclose`: `unexpected` is true for a connection that was open and that the site did not close. */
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
