// A long signed-in email must wrap, never widen the page. At 390 px a long
// address on /fr/onboarding scrolled the page sideways (~530 px) because the
// header's email line was `truncate` (nowrap) inside flex parents without
// min-w-0, so it could neither shrink nor wrap.
//   1. Onboarding header, rendered (reception wizard header + door welcome, fr/en/he)
//      with an 80+ char mock email: the element holding the email carries
//      [overflow-wrap:anywhere] + min-w-0, its flex parent min-w-0, and no
//      nowrap (`truncate` / `whitespace-nowrap`).
//   2. Settings (profile row + delete-account confirmation), which print the
//      same email: the element around {me.email} / {email} carries the wrap
//      rule and no nowrap (source check: server page with DB / gated state).
// Run with:  npx tsx scripts/tests/email-wrap.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DoorWelcome } from "../../app/[locale]/onboarding/door-welcome";
import { OnboardingHeader } from "../../app/[locale]/onboarding/onboarding-header";
import { previewHref } from "../../lib/onboarding-route";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const LOCALES = ["fr", "en", "he"] as const;
const messages = (l: string) => JSON.parse(read(`messages/${l}.json`));
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const render = (locale: string, el: ReactNode) =>
  renderToStaticMarkup(
    createElement(
      AppRouterContext.Provider,
      { value: router as never },
      createElement(Intl, { locale, messages: messages(locale), timeZone: "UTC" }, el),
    ),
  );

const LONG_EMAIL = "a-very-long-mailbox-name-for-the-onboarding-wrap-check.mock@subdomain.example.test";
assert.ok(LONG_EMAIL.length >= 80);

const NOWRAP = /(^|\s)(truncate|whitespace-nowrap|text-nowrap)(\s|$)/;
const classesOf = (tag: string) => (tag.match(/class="([^"]*)"/)?.[1] ?? "").split(/\s+/);

// The opening tag of the element whose only text is the email, and its parent's.
function emailElement(html: string): { own: string; parent: string } {
  const at = html.indexOf(`>${LONG_EMAIL}<`);
  assert.ok(at > 0, "the email is rendered as an element's own text");
  const ownStart = html.lastIndexOf("<", at);
  const own = html.slice(ownStart, at + 1);
  // Walk back to the nearest still-open ancestor tag.
  let depth = 0;
  let i = ownStart;
  for (;;) {
    i = html.lastIndexOf("<", i - 1);
    assert.ok(i >= 0, "the email element has a parent");
    const tag = html.slice(i, html.indexOf(">", i) + 1);
    if (tag.startsWith("</")) depth++;
    else if (!tag.endsWith("/>")) {
      if (depth === 0) return { own, parent: tag };
      depth--;
    }
  }
}

function assertWraps(html: string, where: string) {
  const { own, parent } = emailElement(html);
  const c = classesOf(own);
  assert.ok(c.includes("[overflow-wrap:anywhere]"), `${where}: the email element wraps anywhere (${own})`);
  assert.ok(c.includes("min-w-0"), `${where}: the email element can shrink (${own})`);
  assert.ok(!NOWRAP.test(c.join(" ")), `${where}: the email element is not nowrap (${own})`);
  assert.ok(classesOf(parent).includes("min-w-0"), `${where}: its flex parent can shrink (${parent})`);
}

// ── 1. Onboarding, rendered ───────────────────────────────────────────────
for (const l of LOCALES) {
  assertWraps(render(l, createElement(OnboardingHeader, { email: LONG_EMAIL, trialLabel: "TRIAL-PILL-MOCK" })), `${l} reception header`);
  for (const door of ["connect", "sales"] as const) {
    assertWraps(
      render(
        l,
        createElement(DoorWelcome, {
          door,
          previewHref: previewHref(door),
          notifyRecorded: true,
          initialCompanyName: "Salon Mock",
          initialLanguage: l,
          defaultCountry: "FR",
          email: LONG_EMAIL,
          trialLabel: "TRIAL-PILL-MOCK",
        }),
      ),
      `${l} ${door} welcome header`,
    );
  }
}
// A normal address still renders on one line: same text, no extra markup.
assert.match(render("fr", createElement(OnboardingHeader, { email: "reception@example.test", trialLabel: null })), /<span class="min-w-0 \[overflow-wrap:anywhere\]">reception@example\.test<\/span>/);
console.log("ok: onboarding header wraps a long email (fr/en/he, reception + doors)");

// ── 2. Settings, source ───────────────────────────────────────────────────
// The opening tag right before `expr` in the file's JSX.
function tagBefore(src: string, expr: string): string {
  const at = src.indexOf(expr);
  assert.ok(at > 0, `${expr} is printed`);
  const start = src.lastIndexOf("<", at);
  return src.slice(start, src.indexOf(">", start) + 1);
}
const SITES: [string, string][] = [
  ["app/[locale]/dashboard/settings/page.tsx", "{me.email}"],
  ["app/[locale]/dashboard/settings/delete-account-section.tsx", "{email}"],
];
for (const [file, expr] of SITES) {
  const tag = tagBefore(read(file), expr);
  const cls = tag.match(/className="([^"]*)"/)?.[1] ?? "";
  assert.ok(cls.split(/\s+/).includes("[overflow-wrap:anywhere]"), `${file}: ${expr} wraps anywhere (${tag})`);
  assert.ok(!NOWRAP.test(cls), `${file}: ${expr} is not nowrap (${tag})`);
}
console.log("ok: settings profile row + delete confirmation wrap a long email");
