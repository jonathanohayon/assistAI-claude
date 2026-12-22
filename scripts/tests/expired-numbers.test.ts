// The numbers of an expired paid account (lib/expired-numbers.ts): the dates, the switch and its blockers, one run
// over injected effects, the e-mail (fr / en / he), the admin's sentence. No database, no e-mail, no network.
// The real effects: scripts/expired-numbers-db.sh.
import assert from "node:assert/strict";

import en from "../../messages/en.json";
import fr from "../../messages/fr.json";
import he from "../../messages/he.json";
import { renderExpiredNumberEmail, type ExpiredNumberStrings } from "../../lib/expired-number-email";
import {
  expiredNumbersMode,
  freeAccessRemovalNotice,
  HEBREW_WARNING_REVIEWED,
  holderStep,
  LOST_PAYMENT_FIX_BUILT,
  promisedReleaseAt,
  releaseBlockers,
  runExpiredNumbers,
  type ExpiredHolder,
  type ExpiredNumbersDeps,
} from "../../lib/expired-numbers";

globalThis.fetch = (async () => {
  throw new Error("network attempt in a unit test");
}) as typeof fetch;

const DAY = 86_400_000;
const END = new Date("2026-11-01T10:00:00.000Z");
const at = (days: number) => new Date(END.getTime() + days * DAY);
const ok = (m: string) => console.log(`  ok - ${m}`);
const ALL_CLEAR = { ordersOpen: true, lostPaymentFixed: true, hebrewReviewed: true };

function world(over: Partial<ExpiredNumbersDeps> & { holders: ExpiredHolder[]; day: number }) {
  const { holders, day, ...rest } = over;
  const calls: string[] = [];
  const lines: string[] = [];
  const deps: ExpiredNumbersDeps = {
    mode: () => "on",
    gates: () => ALL_CLEAR,
    now: () => at(day),
    listHolders: async () => (calls.push("list"), holders),
    claimSend: async () => (calls.push("claim"), { firstTriedAt: at(day) }),
    mailFor: async ({ paidUntil }) => ({ email: "owner@example.com", locale: "fr", site: "vox", numbers: ["+33100000001"], paidUntil, freeAccess: false }),
    send: async (m) => (calls.push(`send ${m.releaseAt.toISOString()}`), { ok: true }),
    recordWarned: async (a) => void calls.push(`record ${a.releaseAt.toISOString()}`),
    release: async ({ userId }) => (calls.push(`release ${userId}`), { released: 1, failed: 0 }),
    alertSendFailing: async () => void calls.push("alert"),
    logWarned: async () => void calls.push("logged"),
    logWarnFailed: async ({ errorClass }) => void calls.push(`log failed ${errorClass}`),
    line: (s) => lines.push(s),
    ...rest,
  };
  return { deps, calls, lines };
}
const holder = (o: Partial<ExpiredHolder> = {}): ExpiredHolder => ({ id: "a", site: "vox", paidUntil: END, numbers: 1, warnedAt: null, releaseAt: null, ...o });
const writes = (calls: string[]) => calls.filter((c) => c !== "list");

async function main() {
  // 1. The dates.
  assert.equal(promisedReleaseAt(END, at(23)).getTime(), at(30).getTime(), "warned on day 23 → day 30");
  assert.equal(promisedReleaseAt(END, at(25)).getTime(), at(32).getTime(), "warned late → 7 full days");
  assert.equal(promisedReleaseAt(END, at(200)).getTime(), at(207).getTime(), "expired long ago → 7 full days after the warning");
  const step = (d: number, o: Partial<ExpiredHolder> = {}) => holderStep(holder(o), at(d));
  assert.deepEqual([step(0), step(22.9), step(23), step(400)], ["waiting", "waiting", "warn", "warn"], "never « release » without a warning");
  const warned = { warnedAt: at(23), releaseAt: at(30) };
  assert.deepEqual([step(29.9, warned), step(30, warned)], ["warned", "release"]);
  assert.equal(step(400, { paidUntil: null }), "no_end_date");
  ok("23 days → warning; 30 days and at least 7 after the warning → release; no warning or no end date → never");

  // 2. The switch and what blocks « on ».
  for (const [v, want] of [[undefined, "dry"], ["", "dry"], ["dry", "dry"], ["true", "dry"], ["off", "off"], [" OFF ", "off"], ["on", "on"], ["On", "on"]] as const) {
    assert.equal(expiredNumbersMode({ EXPIRED_NUMBERS_RELEASE: v }), want, JSON.stringify(v));
  }
  assert.deepEqual(releaseBlockers({ ordersOpen: false, lostPaymentFixed: false, hebrewReviewed: false }), ["payments_closed", "lost_payment_fix_missing", "hebrew_not_reviewed"]);
  assert.deepEqual(releaseBlockers(ALL_CLEAR), []);
  assert.deepEqual([LOST_PAYMENT_FIX_BUILT, HEBREW_WARNING_REVIEWED], [false, false], "both still stand: « on » runs dry today");
  ok("unset = dry; « on » needs open payments, the lost-payment fix and a reviewed Hebrew text");

  // 3. Dry (asked, or « on » while blocked): counts and one line, nothing written, nothing sent.
  const mix = [
    holder({ id: "waiting", paidUntil: at(30) }),
    holder({ id: "warn", numbers: 2 }),
    holder({ id: "release", ...warned }),
    holder({ id: "no-date", paidUntil: null }),
    holder({ id: "clinic", site: "reception", numbers: 3 }),
    holder({ id: "clinic-recent", site: "reception", paidUntil: at(30) }),
  ];
  for (const [name, over] of [
    ["dry", { mode: () => "dry" as const }],
    ...(["ordersOpen", "lostPaymentFixed", "hebrewReviewed"] as const).map((g) => [`on, ${g} missing`, { gates: () => ({ ...ALL_CLEAR, [g]: false }) }] as const),
  ] as const) {
    const w = world({ holders: mix, day: 40, ...over });
    const r = (await runExpiredNumbers(w.deps))!;
    assert.equal(r.mode, "dry", name);
    assert.deepEqual(w.calls, ["list"], `${name}: only the read`);
    assert.deepEqual(r.vox, { no_end_date: 1, waiting: 1, warn: 1, warned: 0, release: 1, numbers: 5 }, name);
    assert.deepEqual(r.others, { accounts: 1, numbers: 3 }, `${name}: reception is counted from day 30`);
    assert.equal(w.lines.length, 1, `${name}: one line`);
    assert.doesNotMatch(w.lines[0], /example\.com|\+33|no-date|clinic/, "no account, number or address in the line");
    if (name !== "dry") assert.match(w.lines[0], /asked on, blocked: /);
  }
  const off = world({ holders: mix, day: 40, mode: () => "off" });
  assert.equal(await runExpiredNumbers(off.deps), null);
  assert.deepEqual([off.calls, off.lines], [[], []], "off: nothing read, no line");
  ok("dry, or on while blocked: one read, one line of counts; off: nothing at all");

  // 4. On: the warning, then the release; reception never.
  {
    const w = world({ holders: mix, day: 40 });
    const r = (await runExpiredNumbers(w.deps))!;
    assert.deepEqual(writes(w.calls), ["claim", `send ${at(47).toISOString()}`, `record ${at(47).toISOString()}`, "logged", "release release"], "the date sent is the date recorded");
    assert.deepEqual([r.warned, r.warnFailed, r.released, r.releaseFailed], [1, 0, 1, 0]);
    ok("on: one warning, one release; reception, recent and dateless accounts untouched");
  }
  // 5. A warning not accepted is not a warning.
  for (const [name, send, code] of [
    ["no e-mail provider", async () => ({ ok: true, fallback: "console_log" }), "no_provider"],
    ["refused", async () => ({ ok: false }), "refused"],
    ["throws", async () => { throw new TypeError("mock address owner@example.com"); }, "TypeError"],
  ] as [string, ExpiredNumbersDeps["send"], string][]) {
    const w = world({ holders: [holder()], day: 40, send });
    const r = (await runExpiredNumbers(w.deps))!;
    assert.deepEqual(writes(w.calls), ["claim", `log failed ${code}`], `${name}: nothing recorded, no alert yet`);
    assert.deepEqual([r.warned, r.warnFailed], [0, 1]);
    const late = world({ holders: [holder()], day: 40, send, claimSend: async () => ({ firstTriedAt: at(39) }) });
    await runExpiredNumbers(late.deps);
    assert.ok(late.calls.includes("alert"), `${name}: failing for 24 h → the admins`);
  }
  {
    const taken = world({ holders: [holder()], day: 40, claimSend: async () => null });
    await runExpiredNumbers(taken.deps);
    const paid = world({ holders: [holder()], day: 40, mailFor: async () => null });
    await runExpiredNumbers(paid.deps);
    assert.deepEqual([writes(taken.calls), writes(paid.calls)], [[], ["claim"]], "another run has it / paid meanwhile: no e-mail");
  }
  ok("no provider, a refusal, an error: not warned, retried, alert after 24 h; another run or a payment: no e-mail");

  // 6. Fail-open.
  {
    const w = world({ holders: [holder({ id: "bad", ...warned }), holder({ id: "good", ...warned })], day: 40 });
    const real = w.deps.release;
    w.deps.release = async (a) => { if (a.userId === "bad") throw new RangeError("x"); return real(a); };
    const r = (await runExpiredNumbers(w.deps))!;
    assert.deepEqual([r.released, r.releaseFailed, r.error], [1, 1, "RangeError"], "one account's error never stops the others");
    const broken = world({ holders: [], day: 40, listHolders: async () => { throw new Error("db"); }, line: () => { throw new Error("log"); } });
    assert.equal((await runExpiredNumbers(broken.deps))!.error, "Error", "never throws");
    ok("an error is contained");
  }

  // 7. The e-mail.
  const strings = (m: typeof fr): ExpiredNumberStrings => (k, v) => (m.Email.expiredNumber as Record<string, string>)[k].replace(/\{(\w+)\}/g, (_, n: string) => v[n] ?? `{${n}}`);
  const LINK = "https://vox.example.com/fr/compte/facturation?a=1&b=2";
  const one = { locale: "fr" as const, numbers: ["+33100000001"], paidUntil: END, releaseAt: at(30), freeAccess: false, link: LINK };
  const f = renderExpiredNumberEmail(one, strings(fr));
  assert.equal(f.subject, "Votre numéro +33100000001 sera libéré le 1 décembre 2026");
  assert.equal(
    f.text,
    `Bonjour,\n\nVotre abonnement a pris fin le 1 novembre 2026. Nous gardons votre numéro +33100000001 jusqu'au 1 décembre 2026.\n\nPour le conserver, payez votre abonnement avant cette date : ${LINK}\n\nAprès le 1 décembre 2026, le numéro sera libéré et ne pourra pas être récupéré. Votre agent et ses réglages restent dans votre compte.`,
  );
  assert.ok(f.html.includes('<a href="https://vox.example.com/fr/compte/facturation?a=1&amp;b=2"'), "the link is a real, escaped link");
  assert.equal(f.html.match(/<p /g)?.length, 4);
  for (const [locale, m] of [["fr", fr], ["en", en], ["he", he]] as const) {
    for (const numbers of [["+33100000001"], ["+33100000001", "+33100000002"]]) {
      for (const freeAccess of [false, true]) {
        const r = renderExpiredNumberEmail({ ...one, locale, numbers, freeAccess }, strings(m as typeof fr));
        for (const n of numbers) assert.ok(r.text.includes(n), `${locale}: every number is listed`);
        assert.doesNotMatch(r.subject + r.text + r.html, /[{}]|undefined/, `${locale}: no hole in the text`);
        assert.ok(r.text.includes(LINK));
        if (locale === "he") assert.ok(r.html.includes('dir="rtl"') && r.text.includes(`\u2066${numbers[0]}\u2069`), "he: right to left, numbers in their own order");
      }
    }
  }
  assert.match(renderExpiredNumberEmail({ ...one, freeAccess: true }, strings(fr)).text, /Votre accès gratuit a pris fin le/);
  ok("the e-mail: fr as approved; one or several numbers, paid or free access, fr / en / he");

  // 8. The admin's sentence.
  assert.equal(freeAccessRemovalNotice({ numbers: 0, now: END, active: true }), null);
  assert.equal(freeAccessRemovalNotice({ numbers: 2, now: END, active: true }), "Ses 2 numéros seront libérés le 1 décembre 2026 au plus tôt, après un e-mail d'avertissement, sauf paiement ou accès rendu avant.");
  assert.match(freeAccessRemovalNotice({ numbers: 1, now: END, active: false })!, /^Son numéro sera libéré au plus tôt le 1 décembre 2026, si .* Aujourd'hui, elle ne l'est pas\.$/);
  ok("the admin reads the date before removing a free access, and that nothing is released while dry");
  console.log("expired-numbers: all ok");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
