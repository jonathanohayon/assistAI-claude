// The AUDIT events' owner sentences (VP 18/12, closed catalogue):
//   1. registry: EVERY audit name (lib/events/audit-events.ts AUDIT_EVENTS) is
//      either tenant-class WITH a label in fr / en / he, or admin-class with
//      none; a new name with neither → RED (presence: planted names);
//   2. the admin-only audit names never reach an owner;
//   3. the owner allow-list for them = the sentence's keys ∩ AUDIT_EVENTS.keep,
//      never an id / txnId / orderId / sid / provider / reason / by / target;
//   4. each of the labelled events renders with EVERY parameter present AND
//      with EACH parameter missing, in fr / en / he: a final full stop, no
//      empty slot, no double space, no raw key / code, 0 supplier hits, never
//      the generic line. Presence: a planted broken template is caught;
//   5. the VP's « true when read later » forms, verbatim;
//   6. dates in the ACCOUNT's time zone.
// Mock values only.
// Run with:  npx tsx scripts/tests/audit-owner-labels.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createTranslator } from "use-intl/core";

import { AUDIT_LABELS, auditSentence, DETAILS_SEPARATOR, formatOwnerAmount, formatOwnerDate, type AuditLabelEvent, type OwnerFormat } from "../../lib/console-coded-events";
import { CONSOLE_EVENTS_FR, CONSOLE_EVENTS_NAMESPACE, type ConsoleText } from "../../lib/console-theirs-events";
import { eventsForViewer } from "../../lib/engine-visibility";
import { EVENT_CLASSES, eventClass, type EventClass } from "../../lib/event-classes";
import { OWNER_AUDIT_SENTENCE_KEYS, OWNER_EVENT_METADATA, OWNER_PLAN_KEYS, ownerEventMetadata } from "../../lib/event-owner-metadata";
import { AUDIT_EVENT_NAMES, AUDIT_EVENTS } from "../../lib/events/audit-events";
import { PLANS } from "../../lib/plans";
import { isSnakeCaseCode } from "../../lib/supplier-words";
import { hits } from "../tenant-bundle-match.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const LOCALES = ["fr", "en", "he"] as const;
type Locale = (typeof LOCALES)[number];
type Msgs = Record<string, Record<string, unknown>>;
const messages = (l: Locale) => JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8")) as Msgs;
const catalogue = (l: Locale) => messages(l)[CONSOLE_EVENTS_NAMESPACE] as Record<string, string>;
const supplierHits = (text: string): string[] => [...hits(text).keys()].map(String);
const textFor = (l: Locale): ConsoleText => {
  const t = createTranslator({ locale: l, messages: messages(l) as never, namespace: CONSOLE_EVENTS_NAMESPACE as never }) as unknown as (k: string, v?: Record<string, string>) => string;
  return (k, v) => t(k, v as Record<string, string>);
};
/** The route's OwnerFormat, from the same catalogues (Plans.<key>.name, ConsoleEvents.period_monthly / _annual: lower case, mid-sentence). */
const formatFor = (l: Locale, timeZone = "Asia/Jerusalem"): OwnerFormat => {
  const m = messages(l);
  return {
    locale: l,
    timeZone,
    planName: (k) => ((m.Plans[k] as { name?: string } | undefined)?.name),
    periodWord: (p) => (p === "monthly" || p === "annual" ? (m.ConsoleEvents[`period_${p}`] as string) : undefined),
  };
};
const LABELLED = Object.keys(AUDIT_LABELS) as AuditLabelEvent[];
// The period word is lower case mid-sentence (« Paiement reçu : Réceptionniste, annuel, … »); presence: the
// billing page's capitalized label would fail this.
for (const l of ["fr", "en"] as const) {
  for (const p of ["monthly", "annual"] as const) {
    const w = formatFor(l).periodWord!(p)!;
    assert.equal(w, w.toLowerCase(), `${l} ${p}: the period word is lower case (${w})`);
  }
  assert.notEqual(String(messages(l).DashboardBilling.annual), String(messages(l).DashboardBilling.annual).toLowerCase(), `presence ${l}: the billing label IS capitalized`);
}

// ── 1. Registry: every audit name is labelled (tenant) or label-less (admin) ──
function registryProblems(names: readonly string[], classes: Record<string, EventClass>, labels: Record<string, unknown>, cats: Record<Locale, Record<string, string>>): string[] {
  const out: string[] = [];
  for (const n of names) {
    const tenant = eventClass(n, classes) === "tenant";
    const labelled = Object.prototype.hasOwnProperty.call(labels, n);
    if (tenant && !labelled) out.push(`${n}: owner-visible without a label`);
    if (!tenant && labelled) out.push(`${n}: admin-class with an owner label`);
    if (tenant && labelled) {
      for (const l of LOCALES) if (!cats[l][n]) out.push(`${n}: no ${l} sentence`);
    }
  }
  return out;
}
const CATS = { fr: catalogue("fr"), en: catalogue("en"), he: catalogue("he") };
{
  assert.equal(AUDIT_EVENT_NAMES.length, 35, "the audit spec's 35 names are read");
  assert.deepEqual(registryProblems(AUDIT_EVENT_NAMES, EVENT_CLASSES, AUDIT_LABELS, CATS), [], "every audit name is labelled or admin-class");
  // Presence: a planted unlabelled tenant-class name, and an admin name with a label → RED.
  const planted = { ...EVENT_CLASSES, audit_mock_new: "tenant" as const };
  assert.deepEqual(registryProblems([...AUDIT_EVENT_NAMES, "audit_mock_new"], planted, AUDIT_LABELS, CATS), ["audit_mock_new: owner-visible without a label"]);
  assert.deepEqual(registryProblems(["tenant_deleted"], EVENT_CLASSES, { tenant_deleted: {} }, CATS), ["tenant_deleted: admin-class with an owner label"]);
  // Every label names an audit event; every non-plain one has its parameter-free form.
  for (const e of LABELLED) {
    assert.ok(AUDIT_EVENT_NAMES.includes(e as never), `${e}: an audit event`);
    if (AUDIT_LABELS[e].kind !== "plain") for (const l of LOCALES) assert.ok(CATS[l][`${e}_bare`], `${e}: ${l} parameter-free form`);
  }
  assert.deepEqual(Object.keys(CONSOLE_EVENTS_FR).sort(), Object.keys(CATS.fr).sort(), "the server's fr fallback has every key");
  console.log(`1. registry: ${LABELLED.length} owner-visible audit names labelled, ${AUDIT_EVENT_NAMES.length - LABELLED.length} admin-class without`);
}

// ── 2. The admin-only audit names never reach an owner ──
const ADMIN_AUDIT = [
  "admin_subscription_set",
  "internal_subscription_set",
  "trial_reused",
  "subscription_payment_duplicate",
  "twilio_number_released",
  "twilio_number_release_failed",
  "livekit_trunk_remove_failed",
  "connector_number_rollback",
  "connector_number_release_queued",
  "connector_number_release_failed",
  // Not in the brief's 10: admin-class on main (W2: an admin deletion audit, on the admin's row).
  "tenant_deleted",
];
{
  for (const n of ADMIN_AUDIT) {
    assert.equal(eventClass(n), "admin", `${n}: admin-class`);
    assert.ok(!(n in AUDIT_LABELS), `${n}: no owner sentence`);
    const row = { id: n, event: n, level: "info", message: n, metadata: { plan: "global" } };
    assert.deepEqual(eventsForViewer([row], false), [], `${n}: never returned to an owner`);
    assert.equal(eventsForViewer([row], true).length, 1, `${n}: presence, the admin reads it`);
  }
  assert.equal(ADMIN_AUDIT.length + LABELLED.length, AUDIT_EVENT_NAMES.length, "the two lists cover the spec");
}

// ── 3. The owner allow-list: sentence keys ∩ AUDIT_EVENTS.keep, nothing else ──
const NEVER = ["orderId", "txnId", "sid", "twilioSid", "provider", "reason", "by", "targetUserId", "claimId", "connectorId", "accountId", "deletedUserId", "ccode", "cause", "lines", "from"];
{
  assert.deepEqual([...OWNER_PLAN_KEYS].sort(), PLANS.map((p) => p.key).sort(), "the owner's plan keys = lib/plans.ts PLANS");
  for (const n of AUDIT_EVENT_NAMES) {
    const listed = Object.keys(OWNER_EVENT_METADATA[n] ?? {});
    const kept = AUDIT_EVENTS[n].keep as readonly string[];
    const used = OWNER_AUDIT_SENTENCE_KEYS[n] ?? [];
    assert.deepEqual(listed.sort(), used.filter((k) => kept.includes(k)).sort(), `${n}: owner keys = its sentence's keys ∩ the spec's kept keys`);
    for (const k of NEVER) assert.ok(!listed.includes(k), `${n}: ${k} is never an owner key`);
    // A full stored row: only the listed keys survive, with planted values dropped.
    const full = Object.fromEntries(kept.map((k) => [k, k === "amount" ? 120 : "twilio-mock"]));
    const owner = ownerEventMetadata(n, full);
    for (const k of Object.keys(owner)) assert.ok(listed.includes(k), `${n}: ${k} listed`);
    assert.deepEqual(supplierHits(JSON.stringify(owner)), [], `${n}: planted values dropped`);
  }
  // Every sentence key is one the spec keeps (else the sentence could never get it).
  for (const [e, keys] of Object.entries(OWNER_AUDIT_SENTENCE_KEYS)) {
    for (const k of keys) assert.ok((AUDIT_EVENTS[e as keyof typeof AUDIT_EVENTS].keep as readonly string[]).includes(k), `${e}: ${k} is kept by the audit spec`);
  }
}

// ── 4. Every labelled event, every parameter present and each one missing ──
const PARAMS = {
  plan: "global",
  to: "premium",
  period: "annual",
  amount: 2990,
  currency: "ILS",
  periodEnd: "2026-12-31T21:30:00.000Z",
  trialEndsAt: "2026-12-31T21:30:00.000Z",
  paidUntil: "2026-12-31T21:30:00.000Z",
  effectiveAt: "2026-12-31T21:30:00.000Z",
  releaseAt: "2026-12-31T21:30:00.000Z",
};
/** The sentence's slots (the money line's three parts, amount = amount + currency). */
const SLOTS: Record<string, string[][]> = {
  subscription_checkout_started: [["plan"], ["period"], ["amount", "currency"]],
  subscription_paid: [["plan"], ["period"], ["amount", "currency"]],
};
const RAW = [...OWNER_PLAN_KEYS, "monthly", "annual", "ILS", "2026-12-31", "T21:30"];
// A raw value is flagged unless it IS the locale's own word for it (English's period words equal their codes).
function problems(s: string, generic: string, ownWords: readonly string[] = []): string[] {
  const out: string[] = [];
  if (!s.endsWith(".")) out.push("no final full stop");
  if (/,\s*,|,\s*\.|:\s*[.,]|\s\.$|\s,|\{|\}/.test(s)) out.push("an empty slot");
  if (/ {2}/.test(s)) out.push("a double space");
  if (/\b(?:le|on|until|for|to|jusqu'au|à|ב-|עד|ל-)\s*\.$/.test(s) || /(?:ב-|ל-)\.$/.test(s)) out.push("a dangling word before the full stop");
  if (isSnakeCaseCode(s) || /[a-z]+_[a-z_]+/.test(s)) out.push("a raw code");
  for (const r of RAW) if (s.includes(r) && !ownWords.includes(r)) out.push(`raw value ${r}`);
  if (supplierHits(s).length) out.push(`supplier ${supplierHits(s).join(",")}`);
  if (s === generic) out.push("the generic line");
  return out;
}
{
  // Presence: broken templates are caught.
  const g = "Un événement a été enregistré.";
  assert.ok(problems("Paiement reçu : , , .", g).length > 0, "presence: « , , . » caught");
  assert.ok(problems("Votre abonnement a expiré le .", g).length > 0, "presence: « le . » caught");
  assert.ok(problems("Paiement reçu : Réceptionniste, Annuel", g).length > 0, "presence: no full stop caught");
  assert.ok(problems("Passage à  prévu.", g).length > 0, "presence: a double space caught");
  assert.ok(problems("Passage à {plan} prévu.", g).length > 0, "presence: a placeholder caught");
  assert.ok(problems("subscription_paid", g).length > 0, "presence: a code caught");
  assert.ok(problems("Passage à premium prévu le 1 janvier 2027.", g).length > 0, "presence: a raw plan key caught");
  const brokenText: ConsoleText = (k, v) => (CONSOLE_EVENTS_FR[k] as string).replace("{details}", "").replace(".", "");
  assert.ok(problems(auditSentence("subscription_paid", PARAMS, brokenText, formatFor("fr")), g).length > 0, "presence: a broken template rendered → caught");

  let rendered = 0;
  for (const l of LOCALES) {
    const text = textFor(l);
    const f = formatFor(l);
    const generic = CATS[l].generic;
    for (const e of LABELLED) {
      const keys = OWNER_AUDIT_SENTENCE_KEYS[e] ?? [];
      const all = Object.fromEntries(keys.map((k) => [k, PARAMS[k as keyof typeof PARAMS]]));
      const slots = SLOTS[e] ?? keys.map((k) => [k]);
      const variants: Array<[string, Record<string, unknown>]> = [["all present", all]];
      for (const slot of slots) variants.push([`${slot.join("+")} missing`, Object.fromEntries(Object.entries(all).filter(([k]) => !slot.includes(k)))]);
      for (const k of keys) variants.push([`${k} invalid`, { ...all, [k]: k === "amount" ? -1 : "twilio" }]);
      if (keys.length) variants.push(["none", {}]);
      for (const [label, meta] of variants) {
        // Through the real owner read: stored message = the code, plus forbidden keys.
        const row = { id: e, event: e, level: "info", message: e, metadata: { ...meta, orderId: "o-1", txnId: "t-1", provider: "twilio", by: "admin-1" } };
        const [v] = eventsForViewer([row], false, { consoleText: text, ownerFormat: f });
        assert.deepEqual(problems(v.message, generic, [f.periodWord!("monthly")!, f.periodWord!("annual")!]), [], `${e} (${l}, ${label}): « ${v.message} »`);
        assert.deepEqual(supplierHits(JSON.stringify(v)), [], `${e} (${l}, ${label}): the row is supplier-free`);
        rendered++;
      }
      // Exact forms: all present = the file's sentence; a single parameter missing = the parameter-free form.
      const [full] = eventsForViewer([{ id: e, event: e, level: "info", message: e, metadata: all }], false, { consoleText: text, ownerFormat: f });
      const date = formatOwnerDate(PARAMS.periodEnd, f)!;
      const planName = (k: string) => f.planName!(k)!;
      const expected = CATS[l][e]
        .replace("{details}", [planName("global"), f.periodWord!("annual"), formatOwnerAmount(2990, "ILS", f)].join(DETAILS_SEPARATOR))
        .replace("{plan}", planName("premium"))
        .replace("{date}", date);
      assert.equal(full.message, expected, `${e} (${l}): all parameters`);
      if (keys.length) {
        const [none] = eventsForViewer([{ id: e, event: e, level: "info", message: e, metadata: {} }], false, { consoleText: text, ownerFormat: f });
        assert.equal(none.message, CATS[l][`${e}_bare`], `${e} (${l}): the parameter-free form`);
      }
    }
    // The money lines keep whichever parts are present, comma-joined.
    const [onlyAmount] = eventsForViewer([{ id: "m", event: "subscription_paid", level: "info", message: "x", metadata: { amount: 2990, currency: "ILS" } }], false, { consoleText: text, ownerFormat: f });
    assert.equal(onlyAmount.message, CATS[l].subscription_paid.replace("{details}", formatOwnerAmount(2990, "ILS", f)!), `${l}: amount only`);
    const [noAmount] = eventsForViewer([{ id: "m", event: "subscription_checkout_started", level: "info", message: "x", metadata: { plan: "global", period: "monthly", amount: 10 } }], false, { consoleText: text, ownerFormat: f });
    assert.equal(noAmount.message, CATS[l].subscription_checkout_started.replace("{details}", [planName0(f, "global"), f.periodWord!("monthly")].join(DETAILS_SEPARATOR)), `${l}: an amount without its currency is missing`);
  }
  // Without the route's format (no plan / period words): missing, still grammatical.
  const [noFormat] = eventsForViewer([{ id: "x", event: "subscription_downgrade_applied", level: "info", message: "x", metadata: { to: "premium" } }], false);
  assert.equal(noFormat.message, CATS.fr.subscription_downgrade_applied_bare);
  console.log(`4. ${rendered} rendered owner lines (${LABELLED.length} events × fr / en / he × all present / each missing / each invalid / none): full stop, no empty slot, no code, 0 hits`);
}
function planName0(f: OwnerFormat, k: string) {
  return f.planName!(k)!;
}

// ── 5. The VP's « true when read later » forms, verbatim ──
{
  assert.equal(CATS.fr.trial_override_granted, "Votre essai a été activé jusqu'au {date}.");
  assert.equal(CATS.fr.trial_override_granted_bare, "Votre essai a été activé.");
  assert.equal(CATS.fr.subscription_resumed, "Résiliation annulée.");
  assert.equal(CATS.fr.subscription_downgrade_applied, "Votre formule est passée à {plan}.");
  assert.equal(CATS.fr.trial_paused, "Votre essai a pris fin.");
  // The money lines: the file's sentence once the three parts are in.
  const fileFr = { subscription_checkout_started: "Paiement lancé : {plan}, {period}, {amount}.", subscription_paid: "Paiement reçu : {plan}, {period}, {amount}." };
  for (const [e, s] of Object.entries(fileFr)) assert.equal(CATS.fr[e].replace("{details}", "{plan}, {period}, {amount}"), s, `${e}: the file's sentence`);
  const fileEn = { subscription_checkout_started: "Payment started: {plan}, {period}, {amount}.", subscription_paid: "Payment received: {plan}, {period}, {amount}." };
  for (const [e, s] of Object.entries(fileEn)) assert.equal(CATS.en[e].replace("{details}", "{plan}, {period}, {amount}"), s);
  const fileHe = { subscription_checkout_started: "התשלום התחיל: {plan}, {period}, {amount}.", subscription_paid: "התשלום התקבל: {plan}, {period}, {amount}." };
  for (const [e, s] of Object.entries(fileHe)) assert.equal(CATS.he[e].replace("{details}", "{plan}, {period}, {amount}"), s);
}

// ── 6. Dates in the ACCOUNT's time zone ──
{
  // 2026-12-31T22:30Z is 31 December in UTC and 1 January 2027 (00:30) in Jerusalem.
  const jer = formatOwnerDate("2026-12-31T22:30:00.000Z", formatFor("en", "Asia/Jerusalem"));
  const utc = formatOwnerDate("2026-12-31T22:30:00.000Z", formatFor("en", "UTC"));
  assert.equal(jer, "January 1, 2027");
  assert.equal(utc, "December 31, 2026", "presence: another zone gives another day");
  assert.equal(formatOwnerDate("not-a-date", formatFor("fr")), undefined);
  assert.equal(formatOwnerAmount(10, "XX", formatFor("fr")), undefined, "an invalid currency is missing");
}

console.log("audit-owner-labels: OK");
