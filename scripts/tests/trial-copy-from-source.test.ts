// The trial figures in the copy come from lib/trial.ts, never from the
// messages: no fr/en/he message that talks about the trial hard-codes a
// figure, and the three trial messages render the lib/trial.ts values through
// their {days}/{minutes} arguments, and the end-of-trial messages render the
// warning lead time and the number retention through {warningDays}/{retentionDays}. Run with: npx tsx scripts/tests/trial-copy-from-source.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { IntlMessageFormat } from "intl-messageformat";

import {
  TRIAL_DURATION_MS,
  TRIAL_MINUTES_INCLUDED,
  TRIAL_NUMBER_RELEASE_AFTER_MS,
  TRIAL_WARNING_BEFORE_END_MS,
} from "@/lib/trial";
import { TRIAL_COPY_VALUES, TRIAL_END_COPY_VALUES } from "@/lib/trial-copy";
import { PRODUCT_TRIAL_DAYS, PRODUCT_TRIAL_MINUTES } from "@/lib/product-trials";
import { PRODUCT_TRIAL_TERMS } from "@/lib/product-gates";

const ROOT = new URL("../../", import.meta.url).pathname;
const LOCALES = ["fr", "en", "he"] as const;
const load = (l: string) => JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8"));

function flatten(obj: unknown, prefix = "", out: Record<string, string> = {}): Record<string, string> {
  if (typeof obj === "string") out[prefix] = obj;
  else if (obj && typeof obj === "object")
    for (const [k, v] of Object.entries(obj)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  return out;
}

/** Literal text of an ICU message: every top-level {…} block removed. */
function literalText(msg: string): string {
  let out = "";
  let depth = 0;
  for (const ch of msg) {
    if (ch === "{") depth++;
    else if (ch === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0) out += ch;
  }
  return out;
}

// A message "talks about the trial" when its key says so or its text does.
const TRIAL_KEY = /trial/i;
const TRIAL_TEXT = /essai gratuit|free trial|ניסיון חינם|תקופת (ה)?ניסיון|הניסיון החינמי/i;
// Figures written as words (a day, two days, 24h…).
const NUMBER_WORDS = /\b(un jour|une journée|one day|two days|deux jours)\b|יום אחד|יומיים|יממה/i;


// 1. The arguments are the lib/trial.ts values: 14 days, 100 minutes.
assert.equal(TRIAL_COPY_VALUES.days, TRIAL_DURATION_MS / (24 * 60 * 60 * 1000));
assert.equal(TRIAL_COPY_VALUES.minutes, TRIAL_MINUTES_INCLUDED);
assert.deepEqual(TRIAL_COPY_VALUES, { days: 14, minutes: 100 });

// 2. No trial message hard-codes a figure.
let scanned = 0;
for (const l of LOCALES) {
  for (const [key, msg] of Object.entries(flatten(load(l)))) {
    if (!TRIAL_KEY.test(key) && !TRIAL_TEXT.test(msg)) continue;
    scanned++;
    const literal = literalText(msg);
    assert.doesNotMatch(literal, /\d/, `${l} ${key}: hard-coded trial figure in "${msg}"`);
    assert.doesNotMatch(literal, NUMBER_WORDS, `${l} ${key}: trial figure written as a word in "${msg}"`);
  }
}
assert.ok(scanned >= 30, `expected to scan the trial messages, scanned ${scanned}`);

// 3. The three trial messages render 14 / 100 from the arguments.
const KEYS = ["Signup.freeTrialNoticeStart", "Onboarding.trialLabel", "Pricing.trial"];
for (const l of LOCALES) {
  const flat = flatten(load(l));
  for (const key of KEYS) {
    const msg = flat[key];
    assert.ok(msg, `${l} ${key} exists`);
    assert.match(msg, /\{days\b/, `${l} ${key} takes {days}`);
    assert.match(msg, /\{minutes\b/, `${l} ${key} takes {minutes}`);
    const out = String(new IntlMessageFormat(msg, l).format(TRIAL_COPY_VALUES));
    assert.match(out, /(^|\D)14(\D|$)/, `${l} ${key} renders 14: ${out}`);
    assert.match(out, /(^|\D)100(\D|$)/, `${l} ${key} renders 100: ${out}`);
  }
}

// 4. The components pass the arguments.
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
assert.match(src("app/[locale]/signup/signup-content.tsx"), /t\("freeTrialNoticeStart", TRIAL_COPY_VALUES\)/);
assert.match(src("app/[locale]/onboarding/page.tsx"), /t\("trialLabel", TRIAL_COPY_VALUES\)/);
assert.match(src("components/marketing/Pricing.tsx"), /t\("trial", TRIAL_COPY_VALUES\)/);

// 5. The end-of-trial figures: the 2-day warning lead time and the 30-day
// number retention come from lib/trial.ts through {warningDays}/{retentionDays}.
const DAY = 24 * 60 * 60 * 1000;
assert.equal(TRIAL_END_COPY_VALUES.warningDays, TRIAL_WARNING_BEFORE_END_MS / DAY);
assert.equal(TRIAL_END_COPY_VALUES.retentionDays, TRIAL_NUMBER_RELEASE_AFTER_MS / DAY);
assert.deepEqual(TRIAL_END_COPY_VALUES, { warningDays: 2, retentionDays: 30 });

const END_KEYS: Record<string, "warningDays" | "retentionDays"> = {
  "Email.trialWarning.subjectHours": "warningDays",
  "Email.trialWarning.introHtml": "warningDays",
  "Email.trialWarning.introText": "warningDays",
  "Email.trialWarning.textBullet": "warningDays",
  "Email.trialWarning.warningBoxHtml": "retentionDays",
  "Email.trialWarning.phoneLineWithPhone": "retentionDays",
  "Email.trialWarning.phoneLineGeneric": "retentionDays",
  "Email.trialDeleted.phoneLineWithPhone": "retentionDays",
  "Email.trialDeleted.phoneLineGeneric": "retentionDays",
  "Dashboard.trialExpired": "retentionDays",
  "Dashboard.trialExpiredClosed": "retentionDays",
  "Dashboard.trialExpiredClosedNoContact": "retentionDays",
};
// Hebrew says two days with the dual form, not the digit.
const rendered = (l: string, arg: string, n: number) =>
  l === "he" && arg === "warningDays" && n === 2 ? /יומיים/ : new RegExp(`(^|\\D)${n}(\\D|$)`);
const fmtArgs = (extra: Record<string, number>) => ({
  ...TRIAL_END_COPY_VALUES,
  ...extra,
  phone: "+972500000000",
  phoneLine: "PHONE",
  brand: "Tamara", // SITE4: lib/email.ts emailT adds the site's {brand}
  strong: (c: unknown) => c,
  em: (c: unknown) => c,
});
const fmt = (msg: string, l: string, values: Record<string, unknown>) => {
  const out = new IntlMessageFormat(msg, l).format(values as never);
  return Array.isArray(out) ? out.join("") : String(out);
};
for (const l of LOCALES) {
  const flat = flatten(load(l));
  for (const [key, arg] of Object.entries(END_KEYS)) {
    const msg = flat[key];
    assert.ok(msg, `${l} ${key} exists`);
    assert.match(msg, new RegExp(`\\{${arg}\\b`), `${l} ${key} takes {${arg}}`);
    const n = TRIAL_END_COPY_VALUES[arg];
    const out = fmt(msg, l, fmtArgs({}));
    assert.match(out, rendered(l, arg, n), `${l} ${key} renders the source value ${n}: ${out}`);
    // Another value renders another figure: the figure is the argument.
    const out7 = fmt(msg, l, fmtArgs({ [arg]: 7 }));
    assert.match(out7, rendered(l, arg, 7), `${l} ${key} follows {${arg}}: ${out7}`);
    assert.doesNotMatch(out7, rendered(l, arg, n), `${l} ${key} keeps no literal ${n}: ${out7}`);
  }
}

// 5b. The warning goes out with the real whole days left: 2, 1 or 0 (ends
// today). Each {warningDays} message reads naturally for all three.
const TODAY: Record<string, RegExp> = { fr: /aujourd'hui/i, en: /today/i, he: /היום/ };
const TOMORROW: Record<string, RegExp> = { fr: /demain/i, en: /tomorrow/i, he: /מחר/ };
const AWKWARD = /(^|\D)0\s*(jours?|days?|ימים|יום)|(^|\D)1\s*(jours|days|ימים)/i;
for (const l of LOCALES) {
  const flat = flatten(load(l));
  for (const [key, arg] of Object.entries(END_KEYS)) {
    if (arg !== "warningDays") continue;
    for (const n of [0, 1, 2]) {
      const out = fmt(flat[key], l, fmtArgs({ warningDays: n }));
      assert.doesNotMatch(out, AWKWARD, `${l} ${key} with ${n}: "${out}"`);
      if (n === 0) assert.match(out, TODAY[l], `${l} ${key} with 0 says today: "${out}"`);
      if (n === 1) assert.match(out, TOMORROW[l], `${l} ${key} with 1 says tomorrow: "${out}"`);
      if (n === 2) assert.match(out, rendered(l, arg, 2), `${l} ${key} with 2: "${out}"`);
    }
  }
}

// 6. The callers pass the arguments. The warning e-mail passes `copy`: the
// source values with the REAL days left (opts.warningDays, from the cron's
// trialWarningDays), defaulting to the configured lead. The paused e-mail
// passes the source values as they are.
const email = src("lib/email.ts");
const fnBody = (name: string) => {
  const a = email.indexOf(`export async function ${name}(`);
  const b = email.indexOf("export async function", a + 10);
  assert.ok(a >= 0 && b > a, `${name} found`);
  return email.slice(a, b);
};
const warning = fnBody("sendTrialWarningEmail");
// The paused e-mail's content lives in trialPausedEmailContent (its sender only sends it).
const paused = fnBody("trialPausedEmailContent");
assert.match(
  warning,
  /const copy = \{ \.\.\.TRIAL_END_COPY_VALUES, warningDays: opts\.warningDays \?\? TRIAL_END_COPY_VALUES\.warningDays \};/,
  "the warning e-mail builds its values from the source",
);
for (const k of ["subjectHours", "introText", "textBullet", "phoneLineGeneric"])
  assert.match(warning, new RegExp(`t\\("${k}", copy\\)`), `the warning e-mail passes the values to ${k}`);
assert.match(warning, /t\.markup\("introHtml", \{ \.\.\.tags, \.\.\.copy \}\)/);
assert.match(warning, /t\.markup\("warningBoxHtml", \{ \.\.\.tags, \.\.\.copy, phoneLine: phoneSpecificHtml \}\)/);
assert.match(warning, /t\("phoneLineWithPhone", \{ \.\.\.copy, phone: ltrIsolate\(opts\.phoneNumber\) \}\)/);
assert.match(paused, /t\("phoneLineWithPhone", \{ \.\.\.TRIAL_END_COPY_VALUES, phone: ltrIsolate\(opts\.phoneNumber\) \}\)/);
assert.match(paused, /t\("phoneLineGeneric", TRIAL_END_COPY_VALUES\)/);
assert.match(src("app/[locale]/dashboard/layout.tsx"), /t\(planCheckoutOpen \? "trialExpired" : supportPhone \? "trialExpiredClosed" : "trialExpiredClosedNoContact", TRIAL_END_COPY_VALUES\)/);

// 7. The per-product trial copy (F4, "Essayer gratuitement"): its figures
// come from lib/product-trials.ts through {days}/{minutes}; the other trial
// lines carry no figure at all.
assert.deepEqual(PRODUCT_TRIAL_TERMS, { days: PRODUCT_TRIAL_DAYS, minutes: PRODUCT_TRIAL_MINUTES });
const PRODUCT_TRIAL_KEYS = [
  "DashboardNav.previewTrialTerms",
  "DashboardNav.previewTrialActive",
  "DashboardNav.previewTrialUsed",
  "DashboardNav.previewTrialErrorUsed",
  "DashboardNav.previewTrialErrorUnavailable",
  "DashboardNav.previewTrialError",
];
for (const l of LOCALES) {
  const flat = flatten(load(l));
  for (const key of [...PRODUCT_TRIAL_KEYS, "DashboardNav.previewOffer", "DashboardNav.previewTry"]) {
    const msg = flat[key];
    assert.ok(typeof msg === "string" && msg.trim() !== "", `${l} ${key} exists`);
    assert.doesNotMatch(literalText(msg), /\d/, `${l} ${key}: hard-coded figure in "${msg}"`);
    assert.doesNotMatch(literalText(msg), NUMBER_WORDS, `${l} ${key}: figure written as a word in "${msg}"`);
  }
  const terms = flat["DashboardNav.previewTrialTerms"];
  assert.match(terms, /\{days\b/, `${l} previewTrialTerms takes {days}`);
  assert.match(terms, /\{minutes\b/, `${l} previewTrialTerms takes {minutes}`);
  const out = String(new IntlMessageFormat(terms, l).format(PRODUCT_TRIAL_TERMS));
  assert.match(out, new RegExp(`(^|\\D)${PRODUCT_TRIAL_DAYS}(\\D|$)`), `${l} renders the source days: ${out}`);
  assert.match(out, new RegExp(`(^|\\D)${PRODUCT_TRIAL_MINUTES}(\\D|$)`), `${l} renders the source minutes: ${out}`);
  // Another value renders another figure: the figure is the argument.
  const other = String(new IntlMessageFormat(terms, l).format({ days: 9, minutes: 45 }));
  assert.match(other, /(^|\D)9(\D|$)/, `${l} follows {days}: ${other}`);
  assert.match(other, /(^|\D)45(\D|$)/, `${l} follows {minutes}: ${other}`);
  assert.doesNotMatch(other, new RegExp(`(^|\\D)(${PRODUCT_TRIAL_DAYS}|${PRODUCT_TRIAL_MINUTES})(\\D|$)`), `${l} keeps no literal figure: ${other}`);
  assert.match(flat["DashboardNav.previewTrialActive"], /\{date\}/, `${l} previewTrialActive takes {date}`);
}
// The header renders the terms from what the server page passes (lib/product-gates.ts).
assert.match(src("components/dashboard/ProductPreviewHeader.tsx"), /t\("previewTrialTerms", terms\)/);
assert.match(src("lib/product-gates.ts"), /trialTerms: PRODUCT_TRIAL_TERMS,/);
assert.match(src("lib/product-gates.ts"), /days: PRODUCT_TRIAL_DAYS,\s*minutes: PRODUCT_TRIAL_MINUTES,/, "the terms are the lib/product-trials.ts constants, not copies");

console.log(`trial-copy-from-source: ok (${scanned} trial messages scanned)`);
