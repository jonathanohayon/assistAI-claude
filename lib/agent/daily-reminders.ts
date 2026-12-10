// THE DAILY COMBINED MESSAGE of the per-account incidents (SERVER-ONLY): every
// daily reminder and every 3-day close, of every kind, in ONE message a day.
// The principle it serves: lib/agent/alert-grouping.ts.
//
// WHO DECIDES: each kind's state machine, per account, unchanged in its
// timing (collectToolOutcomeDue: the tool-outcome read reminders, write
// reminders and write closes; collectCallEndDue: the call-end reminders and
// closes). WHO SENDS: this pass only, from the monitor tick
// (lib/monitoring.ts runMonitorTick, every 5 min).
//
// THE MESSAGE: sections in order (tool-outcome reads / tool-outcome writes /
// call-end / closed after 3 quiet days); one line per account (its id, its
// families, since, counts, unconfirmed writes where relevant); a section
// longer than LIST_MAX lines ends with « …and N more » (never a silent cut).
// Severity = the highest of its parts. A reminder due within the next hour
// (DIGEST_EARLY_MS) rides a message that goes out, never triggers one. The ledger key is one per UTC day
// (`daily_reminders:<YYYY-MM-DD>`): one combined message a day; a part that
// becomes due after it went out waits for the next day's message.
//
// A part's state moves (lastAlertAt, or the close's clear) ONLY when the
// combined message went out; otherwise nothing moves and the next tick
// retries (quiet hours: the first tick after 07:00).
// FAIL-OPEN: one kind's list throwing → that kind skipped (logged), the
// others sent; one unreadable row → skipped (logged) by its kind; building or
// sending throwing → nothing sent, no state moved. Never throws.

import { type AlertArgs, DIGEST_SECTIONS, type DigestSection, type DueItem, errorClass, truncateLines } from "@/lib/agent/alert-grouping";

const DAY_MS = 24 * 3_600_000;

const SECTION_TITLES: Record<DigestSection, string> = {
  tool_outcome_read: "Agent tool reads still failing",
  tool_outcome_write: "Agent tool writes still unconfirmed",
  call_end: "Call records still not delivered",
  closed: "Closed after 3 quiet days",
};

const SEVERITY_RANK = { info: 0, warning: 1, critical: 2 } as const;

/** The ledger key of the combined message: one per UTC day. */
export function dailyRemindersKey(now: number): string {
  return `daily_reminders:${new Date(now).toISOString().slice(0, 10)}`;
}

/** The combined message of `items` (pure). */
export function buildDailyReminders(items: DueItem[], now: number): AlertArgs {
  const sections: string[] = [];
  const accounts = new Set<string>();
  let severity: DueItem["severity"] = "info";
  for (const it of items) {
    accounts.add(it.account);
    if (SEVERITY_RANK[it.severity] > SEVERITY_RANK[severity]) severity = it.severity;
  }
  for (const section of DIGEST_SECTIONS) {
    const byAccount = new Map<string, string[]>();
    for (const it of items) {
      if (it.section !== section) continue;
      const parts = byAccount.get(it.account) ?? [];
      parts.push(it.text);
      byAccount.set(it.account, parts);
    }
    if (!byAccount.size) continue;
    const lines = [...byAccount.keys()].sort().map((a) => `${a}: ${byAccount.get(a)!.join("; ")}`);
    sections.push(`${SECTION_TITLES[section]} (${byAccount.size} account${byAccount.size === 1 ? "" : "s"}):\n${truncateLines(lines).map((l) => `- ${l}`).join("\n")}`);
  }
  return {
    key: dailyRemindersKey(now),
    subject: `Daily reminder: ${items.length} open incident${items.length === 1 ? "" : "s"} on ${accounts.size} account${accounts.size === 1 ? "" : "s"}`,
    body: `Daily reminder, not a new event.\n\n${sections.join("\n\n")}`,
    dedupMs: DAY_MS,
    severity,
  };
}

export type DailyRemindersDeps = {
  /** Each kind's due parts (collectToolOutcomeDue, collectCallEndDue). */
  sources: Array<(now: number) => Promise<DueItem[]>>;
  send: (a: AlertArgs) => Promise<unknown>;
};

/** One pass: collect, send ONE combined message, then move the states. Returns the parts sent. Never throws. */
export async function sendDailyReminders(d: DailyRemindersDeps, now: number): Promise<number> {
  try {
    const items: DueItem[] = [];
    for (const source of d.sources) {
      try {
        items.push(...(await source(now)));
      } catch (e) {
        console.warn(`[daily-reminders] a source failed (${errorClass(e)})`);
      }
    }
    // Only a part that is really due triggers the message; the early ones ride along.
    if (!items.some((it) => !it.early)) return 0;
    let sent = false;
    try {
      sent = (await d.send(buildDailyReminders(items, now))) === true;
    } catch (e) {
      console.warn(`[daily-reminders] send failed (${errorClass(e)})`);
    }
    // Not sent (quiet hours, no channel, the day's ledger slot taken): nothing moves.
    if (!sent) return 0;
    for (const it of items) {
      try {
        await it.commit();
      } catch (e) {
        console.warn(`[daily-reminders] state update failed (${errorClass(e)})`);
      }
    }
    return items.length;
  } catch (e) {
    console.warn(`[daily-reminders] pass failed (${errorClass(e)})`);
    return 0;
  }
}
