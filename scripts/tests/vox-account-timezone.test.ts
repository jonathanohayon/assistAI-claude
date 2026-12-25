// F4 (FE): every vox date and time is shown in the ACCOUNT's display zone.
//   1. pages: a NON-Paris account (Asia/Jerusalem, America/New_York) sees the
//      call list, a call, the agents list, an agent and billing in ITS zone,
//      and each section names the zone once (« Heures affichées : <id> »);
//      no loader (a NULL zone) → the vox default, Europe/Paris;
//   2. the root layout: signed out → the provider gets the vox default from
//      the reader (display-zone.ts → lib/display-timezone.ts);
//   3. settings: the effective zone, « (par défaut) » for a NULL / unreadable
//      stored one; the search filters; the PATCH body is exactly
//      { timeZone } (null for « Par défaut du site »); each answer → its
//      calm sentence (403 time_zone_not_editable included);
//   4. sign-up: set-password sends the browser's zone (Intl mocked), and
//      nothing when it cannot be read;
//   5. source: no IANA literal in vox code (lib/display-timezone.ts holds the
//      default); the DB loader reaches no client file;
//   6. mutants: a literal re-added, a formatter ignoring the zone, the zone
//      line missing, a 403 read as "generic", a body without the key: each caught.
// The instants sit at 23:30 UTC so each zone lands on a different day / hour.
// Run in the local zone AND under TZ=UTC. Mock data only, no DB, no network.
// Run with:  npx tsx scripts/tests/vox-account-timezone.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { VoxAccountDeps } from "../../app/vox-site/[locale]/compte/account-source";
import { renderBillingPage } from "../../app/vox-site/[locale]/compte/billing-render";
import type { VoxBillingDeps } from "../../app/vox-site/[locale]/compte/billing-source";
import { renderCallPage, renderCallsPage } from "../../app/vox-site/[locale]/compte/_calls/render";
import type { VoxCallsDeps } from "../../app/vox-site/[locale]/compte/_calls/source";
import { renderAgentPage, renderAgentsPage } from "../../app/vox-site/[locale]/compte/render";
import { renderSettingsPage } from "../../app/vox-site/[locale]/compte/settings-render";
import type { VoxProfile, VoxSettingsDeps } from "../../app/vox-site/[locale]/compte/settings-source";
import { loadVoxDisplayZone, VOX_DEFAULT_TIME_ZONE } from "../../app/vox-site/[locale]/display-zone";
import VoxRootLayout from "../../app/vox-site/[locale]/layout";
import { VOX_MESSAGES, voxMessages } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import {
  filterTimeZones,
  saveTimeZone,
  TIME_ZONE_PATH,
  timeZoneOutcome,
  type TimeZoneSaveOutcome,
} from "../../components/vox/time-zone-client";
import { TimeZonePicker } from "../../components/vox/TimeZonePicker";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { browserTimeZone, setSignupPassword, SET_PASSWORD_PATH } from "../../lib/auth/signup-code-client";
import type { CallDetailResponse, CallListItem, CallListResponse } from "../../lib/calls/contract";
import type { ConnectorsPageView, ConnectorView } from "../../lib/connectors/types";
import { SITE_DEFAULT_TIME_ZONE } from "../../lib/display-timezone";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");

const PARIS = "Europe/Paris";
const JERUSALEM = "Asia/Jerusalem";
const NEW_YORK = "America/New_York";

// ── Fixtures (mock data only) ───────────────────────────────────────────────
const AT = "2026-11-30T23:30:00.000Z"; // Paris 1 Dec 00:30 · Jerusalem 1 Dec 01:30 · New York 30 Nov 18:30
const UNTIL = "2026-12-31T23:30:00.000Z"; // Paris / Jerusalem 1 Jan 2027 · New York 31 Dec 2026
const CALL_ID = "00000000-0000-4000-8000-0000000000c1";

/** What the EN pages must show for AT / UNTIL in each zone (hard-coded: no formatter as its own oracle). */
const EXPECT: Record<string, { time: string; day: string; longDay: string; until: string; wrongTimes: string[] }> = {
  [PARIS]: { time: "00:30", day: "1 Dec 2026", longDay: "1 December 2026", until: "1 January 2027", wrongTimes: ["01:30", "18:30", "23:30"] },
  [JERUSALEM]: { time: "01:30", day: "1 Dec 2026", longDay: "1 December 2026", until: "1 January 2027", wrongTimes: ["00:30", "18:30", "23:30"] },
  [NEW_YORK]: { time: "18:30", day: "30 Nov 2026", longDay: "30 November 2026", until: "31 December 2026", wrongTimes: ["00:30", "01:30", "23:30"] },
};

function conn(over: Partial<ConnectorView> = {}): ConnectorView {
  return {
    id: "00000000-0000-4000-8000-0000000000a1",
    name: "agent-commandes",
    numberE164: "+33100000000",
    numberLabel: null,
    mode: "lead",
    enabled: true,
    derived: false,
    state: "online",
    lastCallAt: AT,
    lastTestAt: AT,
    lastTestOk: true,
    secretSet: true,
    deletable: true,
    ...over,
  } as ConnectorView;
}
const PAGE = {
  connectors: [conn()],
  limits: { max: 5, used: 1, inTrial: false },
  canAdd: { ok: false, reason: "max_reached" },
  legacyConversion: { willConvert: false, numberE164: null },
} as unknown as ConnectorsPageView;

const item: CallListItem = {
  id: CALL_ID,
  createdAt: AT,
  fromNumber: "+33100000009",
  toNumber: "+33100000000",
  contactName: null,
  outcome: "conversation",
  durationSeconds: 61,
  hasTranscript: false,
  hasSummary: false,
  direction: "ltr",
  responseSummary: null,
} as CallListItem;
const LIST: CallListResponse = {
  items: [item],
  nextCursor: null,
  period: { since: "2026-10-31T00:00:00.000Z", until: "2026-12-01T00:00:00.000Z" },
  figures: { callsReceived: 1, booked: 0, transferred: 0 },
  accountLanguage: "fr",
} as CallListResponse;
const DETAIL = {
  ...item,
  summary: "Mock summary.",
  transcript: [],
  transcriptRaw: null,
  actions: [],
  responseTimes: null,
} as unknown as CallDetailResponse;

/** zone undefined = no loader (the deps of an account with a NULL zone fall back to the vox default). */
function accountDeps(zone: string | undefined): VoxAccountDeps {
  return {
    userId: async () => "user-mock",
    isAdmin: async () => false,
    loadPage: async () => PAGE,
    env: { CLIENT_AGENT: "all" },
    ...(zone === undefined ? {} : { loadTimeZone: async () => zone }),
  };
}
const callsDeps = (zone: string | undefined): VoxCallsDeps => ({
  ...accountDeps(zone),
  listCalls: async () => LIST,
  getCall: async () => DETAIL,
});
const billingDeps = (zone: string | undefined): VoxBillingDeps => ({
  ...accountDeps(zone),
  loadAccount: async () => ({ subscriptionStatus: "active", trialEndsAt: null, paidUntil: UNTIL, role: null, site: "vox" }),
  trialSecondsUsed: async () => 0,
  loadPayments: async () => [{ id: "pay-mock-1", paidAt: AT, createdAt: AT, amount: 29, currency: "EUR", period: "monthly" }],
  loadConnectorRows: async () => [],
  loadPricing: async () => null,
  loadConnectorLimits: async () => null,
  loadUsage: async () => null,
  supportEmail: null,
  now: () => new Date("2026-12-02T10:00:00.000Z"),
});

const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale), timeZone: "UTC" }, h(ToastProvider, null, node))),
  );

type Page = { name: string; sections: number; render: (zone: string | undefined) => Promise<string> };
const PAGES = (l: VoxLocale): Page[] => [
  { name: "calls list", sections: 1, render: async (z) => wrap(l, await renderCallsPage(l, {}, callsDeps(z))) },
  { name: "call detail", sections: 1, render: async (z) => wrap(l, await renderCallPage(l, CALL_ID, callsDeps(z))) },
  { name: "agents list", sections: 1, render: async (z) => wrap(l, await renderAgentsPage(l, accountDeps(z))) },
  { name: "agent page", sections: 1, render: async (z) => wrap(l, await renderAgentPage(l, PAGE.connectors[0].id, accountDeps(z))) },
  // billing: the plan panel (active until) and the payments: one line each.
  { name: "billing", sections: 2, render: async (z) => wrap(l, await renderBillingPage(l, billingDeps(z))) },
];

/** The zone lines of a page: their zone ids and their visible text. */
const zoneLines = (html: string) => [...html.matchAll(/<p[^>]*data-zone-line="([^"]*)"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => ({ zone: m[1], text: text(m[2]).trim() }));

/** Rule 1 for one EN page in one zone. Returns the problems. */
function pageProblems(p: Page, html: string, zone: string): string[] {
  const out: string[] = [];
  const e = EXPECT[zone];
  const t = text(html);
  // VP 05/12: billing shows only dates (« Dates shown in: »); the pages with times keep « Times shown in: ».
  const shown = p.name === "billing" ? VOX_MESSAGES.en.Vox.account.zone.datesShown : VOX_MESSAGES.en.Vox.account.zone.shown;
  if (p.name === "billing") {
    if (!t.includes(e.until)) out.push(`${p.name}: "active until" not ${e.until} (${zone})`);
    if (!t.includes(e.longDay)) out.push(`${p.name}: payment day not ${e.longDay} (${zone})`);
  } else {
    if (!t.includes(e.time) || !t.includes(e.day)) out.push(`${p.name}: no ${e.day} ${e.time} (${zone})`);
    for (const w of e.wrongTimes) if (t.includes(w)) out.push(`${p.name}: shows ${w}, another zone's time (${zone})`);
  }
  const lines = zoneLines(html);
  if (lines.length !== p.sections) out.push(`${p.name}: ${lines.length} zone lines, want ${p.sections}`);
  for (const z of lines) if (z.zone !== zone || z.text !== `${shown} ${zone}`) out.push(`${p.name}: zone line « ${z.text} » (${z.zone}), want « ${shown} ${zone} »`);
  return out;
}

async function pagesProblems(zone: string, loaderZone: string | undefined = zone): Promise<string[]> {
  const out: string[] = [];
  for (const p of PAGES("en")) out.push(...pageProblems(p, await p.render(loaderZone), zone));
  return out;
}

/** A formatter that ignores the zone: every Intl.DateTimeFormat built without its timeZone option. */
async function withZoneIgnored<T>(fn: () => Promise<T>): Promise<T> {
  const Real = Intl.DateTimeFormat;
  const Fake = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
    const rest = { ...(options ?? {}) };
    delete rest.timeZone;
    return new Real(locales, rest);
  } as unknown as typeof Intl.DateTimeFormat;
  Object.assign(Fake, { supportedLocalesOf: Real.supportedLocalesOf });
  (Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = Fake;
  try {
    return await fn();
  } finally {
    (Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = Real;
  }
}

/** Every vox source file (code + copy), comments stripped. */
function voxCode(): { file: string; src: string }[] {
  const out: { file: string; src: string }[] = [];
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const f = path.join(d, name);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(ts|tsx|json|css)$/.test(name)) out.push({ file: path.relative(ROOT, f), src: strip(readFileSync(f, "utf8")) });
    }
  };
  // Whole trees, so a NEW vox file is scanned with no list to update; plus the
  // client modules vox pages run (the connector wizard / editor) and every
  // lib/vox-*.ts, found by name.
  for (const d of ["components/vox", "app/vox-site", "messages/vox", "lib/connectors/client"]) walk(path.join(ROOT, d));
  const voxLib = readdirSync(path.join(ROOT, "lib")).filter((n) => /^vox-.*\.tsx?$/.test(n)).map((n) => `lib/${n}`);
  for (const f of ["lib/auth/signup-code-client.ts", ...voxLib]) out.push({ file: f, src: strip(readFileSync(path.join(ROOT, f), "utf8")) });
  return out;
}
const IANA = /\b(?:Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific|Etc)\/[A-Za-z][A-Za-z0-9_+-]*/;
const literalOffenders = (files: { file: string; src: string }[]) => files.filter((f) => IANA.test(f.src)).map((f) => `${f.file}: ${f.src.match(IANA)?.[0]}`);
const clientLoaderOffenders = (files: { file: string; src: string }[]) =>
  files.filter((f) => /^\s*["']use client["']/.test(f.src) && /display-timezone-load|display-zone["']/.test(f.src)).map((f) => f.file);

/** The provider elements of a tree (props walked, components not called). */
function providerZones(node: unknown, out: (string | undefined)[] = []): (string | undefined)[] {
  if (Array.isArray(node)) node.forEach((n) => providerZones(n, out));
  else if (isValidElement(node)) {
    const props = node.props as { timeZone?: string; children?: unknown };
    if (node.type === VoxIntlProvider) out.push(props.timeZone);
    providerZones(props.children, out);
  }
  return out;
}

// ── Settings helpers ────────────────────────────────────────────────────────
const settingsDeps = (timeZone: string | null): VoxSettingsDeps => ({
  userId: async () => "user-mock",
  loadProfile: async (): Promise<VoxProfile> => ({ email: "owner@example.test", displayName: "", hasPassword: true, timeZone }),
});
const tzCopy = (l: VoxLocale) => VOX_MESSAGES[l].Vox.account.settings.timeZone;
const current = (html: string) => {
  const m = html.match(/<p[^>]*data-tz-current="([^"]*)"[^>]*data-tz-default="(true|false)"[^>]*>([\s\S]*?)<\/p>/);
  return m ? { zone: m[1], isDefault: m[2] === "true", text: text(m[3]).trim() } : null;
};

type Sent = { url: string; init: RequestInit | undefined };
const answering = (status: number, body: unknown, sent: Sent[]) => async (url: string, init?: RequestInit) => {
  sent.push({ url, init });
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
};

/** Every answer → the sentence it must show (the copy key), distinct and present in fr and en. */
const ANSWERS: { status: number; body: unknown; kind: TimeZoneSaveOutcome["kind"] }[] = [
  { status: 200, body: { timeZone: JERUSALEM, effective: JERUSALEM }, kind: "ok" },
  { status: 200, body: { timeZone: null, effective: PARIS }, kind: "ok" },
  { status: 400, body: { error: "invalid_time_zone" }, kind: "invalid" },
  { status: 401, body: { error: "unauthorized" }, kind: "signed_out" },
  { status: 403, body: { error: "email_unverified" }, kind: "forbidden" },
  { status: 403, body: { error: "time_zone_not_editable" }, kind: "forbidden" },
  { status: 500, body: {}, kind: "generic" },
  { status: 200, body: { ok: true }, kind: "generic" },
];
function outcomeProblems(map: (status: number, body: Record<string, unknown>) => TimeZoneSaveOutcome): string[] {
  return ANSWERS.filter((a) => map(a.status, a.body as Record<string, unknown>).kind !== a.kind).map((a) => `${a.status} ${JSON.stringify(a.body)} → ${map(a.status, a.body as Record<string, unknown>).kind}, want ${a.kind}`);
}
async function bodyProblems(save: typeof saveTimeZone): Promise<string[]> {
  const out: string[] = [];
  for (const value of [JERUSALEM, null]) {
    const sent: Sent[] = [];
    await save(value, { fetch: answering(200, { timeZone: value, effective: value ?? PARIS }, sent) });
    if (sent.length !== 1 || sent[0].url !== TIME_ZONE_PATH || sent[0].init?.method !== "PATCH") out.push(`request ${JSON.stringify(sent.map((s) => [s.url, s.init?.method]))}`);
    else if (sent[0].init?.body !== JSON.stringify({ timeZone: value })) out.push(`body ${String(sent[0].init?.body)}, want ${JSON.stringify({ timeZone: value })}`);
  }
  return out;
}

/** Runs fn with Intl.DateTimeFormat().resolvedOptions().timeZone answering `zone` (or throwing). */
async function withBrowserZone<T>(zone: string | Error, fn: () => Promise<T>): Promise<T> {
  const Real = Intl.DateTimeFormat;
  const Fake = function (locales?: string | string[], options?: Intl.DateTimeFormatOptions) {
    const real = new Real(locales, options);
    return Object.assign(Object.create(real), {
      resolvedOptions: () => {
        if (zone instanceof Error) throw zone;
        return { ...real.resolvedOptions(), timeZone: zone };
      },
    });
  } as unknown as typeof Intl.DateTimeFormat;
  (Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = Fake;
  try {
    return await fn();
  } finally {
    (Intl as { DateTimeFormat: typeof Intl.DateTimeFormat }).DateTimeFormat = Real;
  }
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  console.log(`(process zone: ${process.env.TZ ?? "local"} → ${new Intl.DateTimeFormat().resolvedOptions().timeZone})`);

  // ── 1. pages in the account's zone ────────────────────────────────────────
  for (const zone of [JERUSALEM, NEW_YORK]) assert.deepEqual(await pagesProblems(zone), [], `a ${zone} account: every page in its zone, the zone named`);
  // A NULL zone: no loader → the vox default, from the reader (never a literal of the pages').
  assert.equal(VOX_DEFAULT_TIME_ZONE, SITE_DEFAULT_TIME_ZONE.vox);
  assert.equal(VOX_DEFAULT_TIME_ZONE, PARIS, "the vox default is Europe/Paris");
  assert.deepEqual(await pagesProblems(PARIS, undefined), [], "a NULL zone: every page in Europe/Paris");
  // A loader that throws: the default, never an error page.
  {
    const d = { ...accountDeps(undefined), loadTimeZone: async () => Promise.reject(new Error("db down")) };
    assert.ok(text(wrap("en", await renderAgentsPage("en", d))).includes(EXPECT[PARIS].time), "a failed zone read → the vox default");
  }
  // French: the line reads « Heures affichées : <id> », once per section.
  {
    const html = wrap("fr", await renderCallsPage("fr", {}, callsDeps(JERUSALEM)));
    assert.deepEqual(zoneLines(html).map((z) => z.text), [`Heures affichées : ${JERUSALEM}`], "fr: the zone line, once");
    assert.equal(VOX_MESSAGES.en.Vox.account.zone.shown, "Times shown in:");
  }
  // VP 05/12: billing shows only DATES: « Dates affichées : <id> » (FR) / "Dates shown in: <id>" (EN), never « Heures affichées ».
  for (const [l, want] of [["fr", `Dates affichées : ${JERUSALEM}`], ["en", `Dates shown in: ${JERUSALEM}`]] as const) {
    const html = wrap(l, await renderBillingPage(l, billingDeps(JERUSALEM)));
    const lines = zoneLines(html).map((z) => z.text);
    assert.ok(lines.length === 2 && lines.every((x) => x === want), `${l}: billing's zone lines name dates: ${JSON.stringify(lines)}`);
    assert.doesNotMatch(html, /Heures affichées|Times shown in/, `${l}: billing never says « Heures affichées »`);
  }
  // No time on the page → no zone line (an empty call list).
  {
    const d = { ...callsDeps(JERUSALEM), listCalls: async () => ({ ...LIST, items: [], figures: { ...LIST.figures, callsReceived: 0 } }) };
    assert.deepEqual(zoneLines(wrap("en", await renderCallsPage("en", {}, d))), [], "an empty list names no zone");
  }
  console.log("  ✓ 1. calls list / call / agents / agent / billing in the account's zone (Jerusalem, New York), the zone named once; NULL → Europe/Paris");

  // ── 2. the root layout: signed out → the reader's vox default on the provider ─
  assert.equal(await loadVoxDisplayZone(null), SITE_DEFAULT_TIME_ZONE.vox, "signed out → the vox site default");
  {
    const tree = await VoxRootLayout({ children: h("p", null, "x"), params: Promise.resolve({ locale: "fr" }) });
    assert.deepEqual(providerZones(tree), [SITE_DEFAULT_TIME_ZONE.vox], "the root provider carries the zone");
  }
  console.log("  ✓ 2. root layout: the provider gets the zone (signed out: the vox default, via the reader)");

  // ── 3. settings ───────────────────────────────────────────────────────────
  for (const l of ["fr", "en"] as const) {
    const c = tzCopy(l);
    const none = current(wrap(l, await renderSettingsPage(l, settingsDeps(null))));
    assert.deepEqual(none, { zone: PARIS, isDefault: true, text: `${PARIS} ${c.default}` }, `${l}: NULL → Europe/Paris ${c.default}`);
    const bad = current(wrap(l, await renderSettingsPage(l, settingsDeps("Mars/Olympus"))));
    assert.equal(bad?.isDefault, true, `${l}: an unreadable stored zone reads as the default`);
    const ny = current(wrap(l, await renderSettingsPage(l, settingsDeps(NEW_YORK))));
    assert.deepEqual(ny, { zone: NEW_YORK, isDefault: false, text: NEW_YORK }, `${l}: a stored zone, no « default »`);
    const html = wrap(l, await renderSettingsPage(l, settingsDeps(null)));
    assert.ok(text(html).includes(c.title), `${l}: the « ${c.title} » row`);
    // The combobox: labelled, list autocomplete, its listbox.
    const input = html.match(/<input[^>]*role="combobox"[^>]*>/)?.[0] ?? "";
    const id = input.match(/id="([^"]+)"/)?.[1];
    assert.ok(id && html.includes(`for="${id}"`), `${l}: the combobox has its label`);
    assert.match(input, /aria-autocomplete="list"/);
    assert.match(input, /aria-controls="[^"]+"/);
  }
  // The search: words, case, "_" and "/" ignored; the open list offers the default first.
  const ZONES = [PARIS, JERUSALEM, NEW_YORK, "America/Los_Angeles", "Europe/London"];
  assert.deepEqual(filterTimeZones(ZONES, "new york"), [NEW_YORK]);
  assert.deepEqual(filterTimeZones(ZONES, "NEW_YORK"), [NEW_YORK]);
  assert.deepEqual(filterTimeZones(ZONES, "america"), [NEW_YORK, "America/Los_Angeles"]);
  assert.deepEqual(filterTimeZones(ZONES, "europe/lon"), ["Europe/London"]);
  assert.deepEqual(filterTimeZones(ZONES, "  "), ZONES);
  assert.deepEqual(filterTimeZones(ZONES, "tokyo"), []);
  {
    const html = wrap("fr", h(TimeZonePicker, { locale: "fr", stored: null, effective: PARIS, siteDefault: SITE_DEFAULT_TIME_ZONE.vox, zones: ZONES, initialQuery: "york" }));
    const opts = [...html.matchAll(/data-tz-option="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(opts, ["default", NEW_YORK], "the open list: « Par défaut du site » then the matches");
    assert.ok(text(html).includes(tzCopy("fr").siteDefault.replace("{zone}", PARIS)), "the default option names the site default");
    assert.match(html, /role="listbox"/);
    assert.equal((html.match(/role="option"/g) ?? []).length, 2);
    const none = wrap("fr", h(TimeZonePicker, { locale: "fr", stored: null, effective: PARIS, siteDefault: PARIS, zones: ZONES, initialQuery: "tokyo" }));
    assert.ok(text(none).includes(tzCopy("fr").noMatch), "no match → the sentence");
  }
  // The PATCH: exactly { timeZone }, null for the default.
  assert.deepEqual(await bodyProblems(saveTimeZone), [], "PATCH body exactly { timeZone }");
  // Every answer → its outcome; the network → generic.
  assert.deepEqual(outcomeProblems(timeZoneOutcome), []);
  {
    const sent: Sent[] = [];
    for (const a of ANSWERS) assert.equal((await saveTimeZone(JERUSALEM, { fetch: answering(a.status, a.body, sent) })).kind, a.kind, `${a.status} → ${a.kind}`);
    assert.equal((await saveTimeZone(JERUSALEM, { fetch: async () => Promise.reject(new Error("offline")) })).kind, "generic", "the network → generic");
  }
  // Each refusal → its own calm sentence, in both locales.
  for (const l of ["fr", "en"] as const) {
    const e = tzCopy(l).errors;
    const sentences = (["invalid", "signed_out", "forbidden", "generic", "pick"] as const).map((k) => e[k]);
    assert.ok(sentences.every((s) => typeof s === "string" && s.length > 0), `${l}: every refusal has a sentence`);
    assert.equal(new Set(sentences).size, sentences.length, `${l}: one sentence per refusal`);
    assert.ok(!sentences.some((s) => /!|erreur|error/i.test(s)), `${l}: calm sentences`);
  }
  console.log("  ✓ 3. settings: effective zone, « (par défaut) » for NULL / unreadable, labelled combobox, search, PATCH { timeZone } (null = default), 400/401/403/network → their sentences");

  // ── 4. sign-up: the browser's zone on set-password ───────────────────────
  {
    const run = async (zone: string | Error) =>
      withBrowserZone(zone, async () => {
        const sent: Sent[] = [];
        const r = await setSignupPassword("mock-setup", "mock-password-1", { fetch: answering(200, { ok: true, next: "/x" }, sent) });
        return { r, sent };
      });
    const tel = await run("Asia/Tel_Aviv");
    assert.equal(tel.r.kind, "ok");
    assert.equal(tel.sent[0].url, SET_PASSWORD_PATH);
    assert.equal(tel.sent[0].init?.body, JSON.stringify({ setup: "mock-setup", password: "mock-password-1", timeZone: "Asia/Tel_Aviv" }), "the browser's zone, as Intl reports it");
    const broken = await run(new Error("no Intl"));
    assert.equal(broken.r.kind, "ok", "an unreadable zone never fails the sign-up");
    assert.equal(broken.sent[0].init?.body, JSON.stringify({ setup: "mock-setup", password: "mock-password-1" }), "no zone readable → no key");
    const empty = await run("");
    assert.equal(empty.sent[0].init?.body, JSON.stringify({ setup: "mock-setup", password: "mock-password-1" }), "an empty zone → no key");
    assert.equal(await withBrowserZone(NEW_YORK, async () => browserTimeZone()), NEW_YORK);
  }
  console.log("  ✓ 4. set-password sends the browser's zone (Intl mocked); none when unreadable, never a failure");

  // ── 5. source ────────────────────────────────────────────────────────────
  const files = voxCode();
  assert.ok(files.some((f) => f.file === "components/vox/AgentList.tsx") && files.some((f) => f.file.startsWith("messages/vox/")), "the scan sees vox code and copy");
  assert.ok(files.some((f) => f.file === "components/vox/vox-date.ts"), "the scan sees the shared vox date formatter");
  assert.ok(files.some((f) => f.file.startsWith("lib/connectors/client/")) && files.some((f) => f.file === "lib/vox-headers.ts"), "the scan sees the vox client modules and lib/vox-*.ts");
  // A literal in a file the scan has never seen (a NEW vox file) is an offender too.
  assert.deepEqual(literalOffenders([...files, { file: "components/vox/new-file.ts", src: 'export const Z = "Asia/Tokyo";' }]), ["components/vox/new-file.ts: Asia/Tokyo"], "a new vox file's literal is caught");
  assert.deepEqual(literalOffenders(files), [], "no IANA zone literal in vox code (lib/display-timezone.ts holds the default)");
  assert.deepEqual(clientLoaderOffenders(files), [], "no client file reaches the DB loader");
  console.log("  ✓ 5. source: no IANA literal in vox code; the loader in server files only");

  // ── 6. mutants ───────────────────────────────────────────────────────────
  {
    const mutated = files.map((f) => (f.file === "components/vox/billing.ts" ? { ...f, src: f.src.replace("{ dateStyle: \"long\", timeZone }", `{ dateStyle: "long", timeZone: "${PARIS}" }`) } : f));
    assert.notEqual(mutated.find((f) => f.file === "components/vox/billing.ts")?.src, files.find((f) => f.file === "components/vox/billing.ts")?.src, "the literal mutant applies");
    assert.notDeepEqual(literalOffenders(mutated), [], "mutant: a Europe/Paris literal re-added is caught");
    const client = [...files, { file: "components/vox/Mutant.tsx", src: '"use client";\nimport { loadDisplayTimeZone } from "@/lib/display-timezone-load";' }];
    assert.notDeepEqual(clientLoaderOffenders(client), [], "mutant: the loader in a client file is caught");
  }
  {
    // A formatter ignoring the zone: whatever the process zone, it cannot match BOTH accounts.
    const jerusalem = await withZoneIgnored(() => pagesProblems(JERUSALEM));
    const newYork = await withZoneIgnored(() => pagesProblems(NEW_YORK));
    assert.ok(jerusalem.length > 0 || newYork.length > 0, "mutant: a formatter ignoring the zone is caught");
    // Under TZ=UTC (no account's zone), both accounts catch it.
    if (new Intl.DateTimeFormat().resolvedOptions().timeZone === "UTC") assert.ok(jerusalem.length > 0 && newYork.length > 0, "mutant caught for both accounts under UTC");
  }
  {
    // The zone line missing / naming another zone.
    for (const p of PAGES("en")) {
      const html = await p.render(JERUSALEM);
      assert.notDeepEqual(pageProblems(p, html.replace(/data-zone-line="[^"]*"/g, ""), JERUSALEM), [], `mutant: ${p.name} without its zone line is caught`);
      assert.notDeepEqual(pageProblems(p, html.replaceAll(`>${JERUSALEM}<`, `>${PARIS}<`), JERUSALEM), [], `mutant: ${p.name} naming another zone is caught`);
    }
  }
  {
    // Settings: a 403 time_zone_not_editable read as "generic"; a body without the key for the default.
    const lax = (s: number, b: Record<string, unknown>) => (s === 403 && b.error === "time_zone_not_editable" ? ({ kind: "generic" } as const) : timeZoneOutcome(s, b));
    assert.notDeepEqual(outcomeProblems(lax), [], "mutant: time_zone_not_editable not mapped to the 403 sentence is caught");
    const dropsNull: typeof saveTimeZone = (tz, deps) =>
      saveTimeZone(tz, { fetch: (u, i) => deps.fetch(u, tz === null ? { ...i, body: "{}" } : i) });
    assert.notDeepEqual(await bodyProblems(dropsNull), [], "mutant: the default sent without the key is caught");
    const extra: typeof saveTimeZone = (tz, deps) => saveTimeZone(tz, { fetch: (u, i) => deps.fetch(u, { ...i, body: String(i?.body).replace(/^\{/, '{"site":"vox",') }) });
    assert.notDeepEqual(await bodyProblems(extra), [], "mutant: an extra body key is caught");
  }
  console.log("  ✓ 6. mutants: literal re-added, loader in a client file, formatter ignoring the zone, zone line missing / wrong, 403 misread, key dropped, extra key — each caught");

  console.log("vox-account-timezone: all assertions passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
