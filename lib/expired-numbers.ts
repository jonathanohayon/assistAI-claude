// The numbers of an EXPIRED paid account: one warning e-mail, then the release.
// PURE rules + the runner with every effect INJECTED (the real ones:
// lib/expired-numbers-deps.ts), run by the hourly billing cron.
//
//   paid_until ──23 days──► warning e-mail ──at least 7 days──► release
//              ───────────── at least 30 days ─────────────────►
//
//   - VOX accounts only, not an admin, not the voice-try account, holding a
//     number bought through our number picker (an ACTIVE connector claim). A
//     number an admin attached has no claim: never touched. Reception and
//     leads are counted, nothing else. An expired account WITHOUT a paid_until
//     is counted too (an admin looks at it), never released.
//   - NO WARNING, NO RELEASE: the row (user, paid_until) of
//     expired_number_releases says when the e-mail provider ACCEPTED the
//     warning and the release date it promised. The console fallback (no
//     e-mail key) is not a send. A failed send is retried by the next runs and
//     the promised date moves with it; one admin alert after 24 h.
//   - A PAYMENT WINS: the release re-reads everything under the account lock
//     (the one the order activation takes): lib/expired-numbers-deps.ts.
//   - paid_until is part of the key: paid again then expired again, or a free
//     access given and removed again = a new period, a new warning.
//
// EXPIRED_NUMBERS_RELEASE = off | on; anything else, unset included = DRY:
// counts and one log line per run, no e-mail, no release, no write.
// "on" is refused (it runs dry, the line says why) while a blocker stands:
// releaseBlockers.

import { JERUSALEM_TZ } from "./tz";

export const RELEASE_AFTER_DAYS = 30;
export const WARN_AFTER_DAYS = 23;
export const MIN_NOTICE_DAYS = 7;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** A send that did not end (a crashed run) is taken over after this; also the pace of the retries (hourly cron). */
export const SEND_RETRY_AFTER_MS = 30 * 60_000;
/** Warnings failing for this long → one admin alert per account and period. */
export const SEND_ALERT_AFTER_MS = 24 * HOUR_MS;

/** The payment taken but not recorded is fixed (its own PR flips it): until then a payer could lose their number. */
export const LOST_PAYMENT_FIX_BUILT: boolean = false;
/** A native reader approved the Hebrew e-mail (messages/he.json Email.expiredNumber). */
export const HEBREW_WARNING_REVIEWED: boolean = false;

export type ExpiredNumbersMode = "off" | "dry" | "on";
export function expiredNumbersMode(env: Record<string, string | undefined> = process.env): ExpiredNumbersMode {
  const v = (env.EXPIRED_NUMBERS_RELEASE ?? "").trim().toLowerCase();
  return v === "off" || v === "on" ? v : "dry";
}

export type ReleaseBlocker = "payments_closed" | "lost_payment_fix_missing" | "hebrew_not_reviewed";
export type ReleaseGates = { ordersOpen: boolean; lostPaymentFixed: boolean; hebrewReviewed: boolean };

/** What still forbids the real release, whatever the switch says. */
export function releaseBlockers(g: ReleaseGates): ReleaseBlocker[] {
  return [
    ...(g.ordersOpen ? [] : (["payments_closed"] as const)),
    ...(g.lostPaymentFixed ? [] : (["lost_payment_fix_missing"] as const)),
    ...(g.hebrewReviewed ? [] : (["hebrew_not_reviewed"] as const)),
  ];
}

/** When the warning is due. */
export const warningDueAt = (paidUntil: Date): Date => new Date(paidUntil.getTime() + WARN_AFTER_DAYS * DAY_MS);

/** The release date a warning sent at `warnedAt` promises: 30 days after the period, never less than 7 after the warning. */
export function promisedReleaseAt(paidUntil: Date, warnedAt: Date): Date {
  return new Date(Math.max(paidUntil.getTime() + RELEASE_AFTER_DAYS * DAY_MS, warnedAt.getTime() + MIN_NOTICE_DAYS * DAY_MS));
}

/**
 * What an admin reads BEFORE removing a free access: the end of the period is
 * that day (app/api/admin/users/[userId]/route.ts), so the 30 days start then.
 * Says plainly when nothing is released yet. null = nothing to say (no number).
 */
export function freeAccessRemovalNotice(a: { numbers: number; now: Date; active: boolean }): string | null {
  if (a.numbers <= 0) return null;
  const date = new Intl.DateTimeFormat("fr-FR", { timeZone: JERUSALEM_TZ, day: "numeric", month: "long", year: "numeric" }).format(
    new Date(a.now.getTime() + RELEASE_AFTER_DAYS * DAY_MS),
  );
  const what = a.numbers > 1 ? `Ses ${a.numbers} numéros` : "Son numéro";
  const will = a.numbers > 1 ? "seront libérés" : "sera libéré";
  return a.active
    ? `${what} ${will} le ${date} au plus tôt, après un e-mail d'avertissement, sauf paiement ou accès rendu avant.`
    : `${what} ${will} au plus tôt le ${date}, si la libération automatique est active d'ici là. Aujourd'hui, elle ne l'est pas.`;
}

/** One expired account that holds numbers. */
export type ExpiredHolder = {
  id: string;
  site: string;
  paidUntil: Date | null;
  numbers: number;
  /** The period's row, when there is one. */
  warnedAt: Date | null;
  releaseAt: Date | null;
};

export type HolderStep = "no_end_date" | "waiting" | "warn" | "warned" | "release";

/** What this account is due for, now. PURE. */
export function holderStep(h: Pick<ExpiredHolder, "paidUntil" | "warnedAt" | "releaseAt">, now: Date): HolderStep {
  if (!h.paidUntil) return "no_end_date";
  if (h.warnedAt && h.releaseAt) return now.getTime() >= h.releaseAt.getTime() ? "release" : "warned";
  return now.getTime() >= warningDueAt(h.paidUntil).getTime() ? "warn" : "waiting";
}

export type WarningMail = {
  email: string;
  locale: string | null;
  site: string;
  numbers: string[];
  paidUntil: Date;
  releaseAt: Date;
  /** The period ended because an admin removed a free access. */
  freeAccess: boolean;
};

export type ExpiredNumbersDeps = {
  mode: () => ExpiredNumbersMode;
  gates: () => ReleaseGates;
  now: () => Date;
  /** Every expired account (no admin, no try account) with an active claim or, off vox, any number. */
  listHolders: () => Promise<ExpiredHolder[]>;
  /** Takes the send of this period (one run at a time; hourly retry). null = another run has it, or already warned. */
  claimSend: (a: { userId: string; paidUntil: Date; now: Date }) => Promise<{ firstTriedAt: Date } | null>;
  /** A fresh read right before the send; null = no longer due (paid, gone, no number, no address). */
  mailFor: (a: { userId: string; paidUntil: Date; now: Date }) => Promise<Omit<WarningMail, "releaseAt"> | null>;
  send: (m: WarningMail) => Promise<{ ok: boolean; fallback?: string }>;
  /** Records an ACCEPTED warning and its promised date. */
  recordWarned: (a: { userId: string; paidUntil: Date; warnedAt: Date; releaseAt: Date }) => Promise<void>;
  /** The release under the account lock, everything re-checked. */
  release: (a: { userId: string; paidUntil: Date; now: Date }) => Promise<{ released: number; failed: number }>;
  alertSendFailing: (a: { userId: string; paidUntil: Date }) => Promise<unknown>;
  logWarned: (a: { userId: string; paidUntil: Date; releaseAt: Date }) => Promise<unknown>;
  logWarnFailed: (a: { userId: string; errorClass: string }) => Promise<unknown>;
  line: (s: string) => void;
};

export type ExpiredNumbersResult = {
  mode: ExpiredNumbersMode;
  blockers: ReleaseBlocker[];
  /** Vox accounts per step, before anything was done. */
  vox: Record<HolderStep, number> & { numbers: number };
  /** The other sites: accounts expired for 30 days or more, and their numbers (counted only). */
  others: { accounts: number; numbers: number };
  warned: number;
  warnFailed: number;
  released: number;
  releaseFailed: number;
  error?: string;
};

const errorClass = (e: unknown): string => (e instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(e.name) ? e.name : "unknown");

/** The run's one line: counts and codes only, no account, no number, no address. */
export function runLine(r: ExpiredNumbersResult, asked: ExpiredNumbersMode): string {
  const v = r.vox;
  return (
    `[expired-numbers] ${r.mode}${asked !== r.mode ? ` (asked ${asked}, blocked: ${r.blockers.join(",")})` : ""}` +
    ` vox: waiting ${v.waiting}, to warn ${v.warn}, warned ${v.warned}, to release ${v.release}, no end date ${v.no_end_date}, numbers ${v.numbers};` +
    ` other sites past ${RELEASE_AFTER_DAYS} days: accounts ${r.others.accounts}, numbers ${r.others.numbers};` +
    ` done: warned ${r.warned}, warnings failed ${r.warnFailed}, released ${r.released}, releases failed ${r.releaseFailed}` +
    (r.error ? `; error ${r.error}` : "")
  );
}

async function warn(deps: ExpiredNumbersDeps, h: ExpiredHolder & { paidUntil: Date }, out: ExpiredNumbersResult): Promise<void> {
  const key = { userId: h.id, paidUntil: h.paidUntil };
  const claimed = await deps.claimSend({ ...key, now: deps.now() });
  if (!claimed) return;
  const mail = await deps.mailFor({ ...key, now: deps.now() });
  if (!mail) return;
  const at = deps.now();
  const releaseAt = promisedReleaseAt(h.paidUntil, at);
  let ok = false;
  let code = "unknown";
  try {
    const r = await deps.send({ ...mail, releaseAt });
    // No provider configured answers ok + fallback: nobody was told.
    ok = r.ok && !r.fallback;
    code = r.fallback ? "no_provider" : "refused";
  } catch (e) {
    code = errorClass(e);
  }
  if (ok) {
    await deps.recordWarned({ ...key, warnedAt: at, releaseAt });
    out.warned++;
    await deps.logWarned({ ...key, releaseAt });
    return;
  }
  out.warnFailed++;
  await deps.logWarnFailed({ userId: h.id, errorClass: code });
  if (at.getTime() - claimed.firstTriedAt.getTime() >= SEND_ALERT_AFTER_MS) await deps.alertSendFailing(key);
}

/** One hourly run. Never throws (the billing cron's other phases never depend on it). Off = nothing read, null. */
export async function runExpiredNumbers(deps: ExpiredNumbersDeps): Promise<ExpiredNumbersResult | null> {
  let asked: ExpiredNumbersMode = "off";
  const out: ExpiredNumbersResult = {
    mode: "off",
    blockers: [],
    vox: { no_end_date: 0, waiting: 0, warn: 0, warned: 0, release: 0, numbers: 0 },
    others: { accounts: 0, numbers: 0 },
    warned: 0,
    warnFailed: 0,
    released: 0,
    releaseFailed: 0,
  };
  try {
    asked = deps.mode();
    if (asked === "off") return null;
    out.blockers = releaseBlockers(deps.gates());
    out.mode = asked === "on" && out.blockers.length === 0 ? "on" : "dry";
    const now = deps.now();
    for (const h of await deps.listHolders()) {
      if (h.site !== "vox") {
        if (h.paidUntil && now.getTime() >= h.paidUntil.getTime() + RELEASE_AFTER_DAYS * DAY_MS) {
          out.others.accounts++;
          out.others.numbers += h.numbers;
        }
        continue;
      }
      const step = holderStep(h, now);
      out.vox[step]++;
      out.vox.numbers += h.numbers;
      if (out.mode !== "on" || !h.paidUntil) continue;
      try {
        if (step === "warn") await warn(deps, { ...h, paidUntil: h.paidUntil }, out);
        else if (step === "release") {
          const r = await deps.release({ userId: h.id, paidUntil: h.paidUntil, now });
          out.released += r.released;
          out.releaseFailed += r.failed;
        }
      } catch (e) {
        // One account's error never stops the others; the next run retries it.
        if (step === "warn") out.warnFailed++;
        else out.releaseFailed++;
        out.error = errorClass(e);
      }
    }
  } catch (e) {
    out.error = errorClass(e);
  }
  try {
    deps.line(runLine(out, asked));
  } catch {
    // A line never changes the run.
  }
  return out;
}
