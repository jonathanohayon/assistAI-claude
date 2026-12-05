// Shared by scripts/tests/calls-outcome-lines.test.ts and the one-off capture
// of main's render (scripts/tests/fixtures/call-outcome/null-main.json): the
// SAME mock calls, rendered by the REAL reception and vox components.
// Mock data only (+33 1 00 00 00 0x), no DB, no network.
import "./site-render-harness";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider, useTranslations } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { CallDetailBody, CallRow } from "../../../app/[locale]/dashboard/logs/calls-view";
import { CallDetail, CallLog } from "../../../app/vox-site/[locale]/compte/_calls/CallViews";
import { voxCallsT } from "../../../app/vox-site/[locale]/compte/_calls/copy";
import { voxMessages } from "../../../components/vox/i18n";
import type { VoxLocale } from "../../../components/vox/locales";
import { VoxIntlProvider } from "../../../components/vox/VoxIntlProvider";
import type { CallDetailResponse, CallLine, CallListItem, CallListResponse } from "../../../lib/calls/contract";
import { SITE_DEFAULT_TIME_ZONE } from "../../../lib/display-timezone";

const ROOT = new URL("../../../", import.meta.url).pathname;
const messages = (l: string) => JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8"));
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

export const CREATED_AT = "2026-11-10T09:30:00.000Z";
/** 30 s after the call: a summary may still be on its way. */
export const NOW_RECENT = new Date("2026-11-10T09:30:30.000Z");

export const line = (over: Partial<CallLine> = {}): CallLine => ({
  id: "00000000-0000-4000-8000-000000000001",
  createdAt: CREATED_AT,
  fromNumber: "+33100000001",
  toNumber: "+33100000000",
  contactName: null,
  outcome: "conversation",
  durationSeconds: 42,
  hasTranscript: true,
  hasSummary: true,
  direction: "ltr",
  ...over,
});

export const TRANSCRIPT = [
  { role: "caller" as const, text: "Bonjour, je voudrais un rendez-vous." },
  { role: "agent" as const, text: "Bien sûr, pour quel jour ?" },
];

export const detail = (over: Partial<CallDetailResponse> = {}): CallDetailResponse => ({
  ...line(),
  summary: "Mock summary: the caller asked for an appointment.",
  transcript: TRANSCRIPT,
  transcriptRaw: null,
  actions: [],
  responseTimes: null,
  ...over,
});

export const item = (over: Partial<CallListItem> = {}): CallListItem => ({ ...line(), responseSummary: null, ...over });

export const listOf = (items: CallListItem[]): CallListResponse => ({
  items,
  nextCursor: null,
  period: { since: "2026-10-11T00:00:00.000Z", until: "2026-11-10T12:00:00.000Z" },
  figures: { callsReceived: items.length, booked: 0, transferred: 0 },
  accountLanguage: "fr",
});

type ProviderProps = ComponentProps<typeof NextIntlClientProvider>;
function reception(locale: string, make: (t: ReturnType<typeof useTranslations<"Calls">>) => ReactElement) {
  function Harness() {
    return make(useTranslations("Calls"));
  }
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale, messages: messages(locale), timeZone: "UTC" } as ProviderProps, createElement(Harness)),
  );
}

/** The reception list line (closed). */
export const receptionRow = (locale: string, l: CallLine, now = NOW_RECENT) =>
  reception(locale, (t) => h(CallRow, { line: l, open: false, onToggle: () => {}, onRetry: () => {}, t, locale, now }));

/** The reception detail body (ready). */
export const receptionDetail = (locale: string, d: CallDetailResponse, now = NOW_RECENT) =>
  reception(locale, (t) => h(CallDetailBody, { line: d, detail: { status: "ready", data: d }, onRetry: () => {}, t, locale, now }));

const vox = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node)));

/** The vox list. */
export const voxList = (locale: VoxLocale, items: CallListItem[]) =>
  vox(locale, h(CallLog, { data: listOf(items), locale, days: 30, paged: false, names: new Map(), timeZone: SITE_DEFAULT_TIME_ZONE.vox, t: voxCallsT(locale) }));

/** The vox detail. */
export const voxDetail = (locale: VoxLocale, d: CallDetailResponse, now = NOW_RECENT) =>
  vox(locale, h(CallDetail, { call: d, locale, names: new Map(), timeZone: SITE_DEFAULT_TIME_ZONE.vox, t: voxCallsT(locale), now }));

/**
 * The null-outcome cases that must render byte-identical to main's render of
 * the same mocks (captured from main into fixtures/call-outcome/null-main.json).
 */
export function nullCases(): Record<string, string> {
  const out: Record<string, string> = {};
  const pending = detail({ summary: "", hasSummary: false });
  for (const l of ["fr", "en", "he"]) {
    out[`reception.row.${l}`] = receptionRow(l, line());
    out[`reception.row.booked.${l}`] = receptionRow(l, line({ outcome: "booked" }));
    out[`reception.row.noTranscriptBooked.${l}`] = receptionRow(l, line({ outcome: "booked", hasTranscript: false }));
    out[`reception.detail.summary.${l}`] = receptionDetail(l, detail());
    out[`reception.detail.pending.${l}`] = receptionDetail(l, pending);
  }
  for (const l of ["fr", "en"] as const) {
    out[`vox.list.${l}`] = voxList(l, [item()]);
    out[`vox.detail.summary.${l}`] = voxDetail(l, detail());
  }
  return out;
}
