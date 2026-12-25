// V8: the vox account settings page ("/compte/parametres").
//   1. auth: no vox session → /{locale}/connexion; a vanished account → the
//      same; off the vox site → 404; a locale vox lacks → 404;
//   2. profile: the e-mail read-only (no input), the name only when set, the
//      sign-in method;
//   3. password: an account with a password gets the form (current password
//      REQUIRED, by the form and in every request); a Google-only account
//      gets one sentence and no form at all;
//   4. the requests: what the change sends, every server answer as its
//      outcome (wrong current password → its own sentence on its field),
//      the form's own refusals, nothing sent when the form refuses;
//   5. sign out everywhere: no button (the server has no mechanism beyond a
//      password change); the page says the change signs out other devices;
//   6. delete: the « Supprimer le compte » action (its confirm and request:
//      scripts/tests/vox-delete-account.test.ts), no « écrivez-nous », no mailto;
//   7. language: the same page in fr / en, the current one aria-current;
//   8. no reception link, no env read in a client file, noindex, copy rules,
//      passwords never kept in state nor rendered back, no secret column read.
// Mock data only (example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-settings.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { renderSettingsPage } from "../../app/vox-site/[locale]/compte/settings-render";
import type { VoxProfile, VoxSettingsDeps } from "../../app/vox-site/[locale]/compte/settings-source";
import { voxMessages, VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { VOX_PATHS } from "../../components/vox/routes";
import {
  changePassword,
  checkPasswordForm,
  passwordChangeOutcome,
  passwordErrorField,
  SET_PASSWORD_PATH,
  type PasswordFormMessage,
} from "../../components/vox/settings-client";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { MIN_PASSWORD_LENGTH } from "../../lib/auth/password-rules";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";
import { copyFigureOffenders } from "./lib/vox-source-rules";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (p: string) => readFileSync(path.join(ROOT, p), "utf8");
const code = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
const flatValues = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(flatValues) : []);

const WITH_PASSWORD: VoxProfile = { email: "owner@example.test", displayName: "", hasPassword: true };
const GOOGLE_ONLY: VoxProfile = { email: "google-owner@example.test", displayName: "Studio Mock", hasPassword: false };

function deps(profile: VoxProfile | null, o: { userId?: string | null } = {}): VoxSettingsDeps {
  return {
    userId: async () => (o.userId === undefined ? "user-mock" : o.userId),
    loadProfile: async () => profile,
  };
}

const wrap = (locale: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(
    h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, h(ToastProvider, null, node))),
  );
// The page with the account TABS (the shell OFF): this test checks the page and its tab bar; the shell-ON page
// (no tabs; the rail marks the current item) is covered by vox-app-shell-pages / suite 95.
const page = async (locale: VoxLocale, d: VoxSettingsDeps) => wrap(locale, await renderSettingsPage(locale, d, false));
const settingsOf = (locale: VoxLocale) => VOX_MESSAGES[locale].Vox.account.settings;

async function thrown(fn: () => Promise<unknown>): Promise<string> {
  try {
    await fn();
    return "";
  } catch (e) {
    return String((e as { digest?: string })?.digest ?? e);
  }
}

/** One panel's HTML, by its title. */
function panel(html: string, title: string): string {
  const at = html.indexOf(`>${title}</span>`);
  assert.ok(at >= 0, `panel "${title}" is on the page`);
  const start = html.lastIndexOf('<section class="vx-panel"', at);
  const end = html.indexOf("</section>", at);
  return html.slice(start, end);
}

type Call = { url: string; method: string; credentials?: string; contentType?: string; body: Record<string, unknown> };
function recorder(status: number, body: unknown) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? "GET",
      credentials: init?.credentials,
      contentType: (init?.headers as Record<string, string> | undefined)?.["Content-Type"],
      body: JSON.parse(String(init?.body ?? "{}")),
    });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl };
}

async function main() {
  // ── 1. auth ───────────────────────────────────────────────────────────────
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  for (const l of VOX_LOCALES) {
    const none = await thrown(() => renderSettingsPage(l, deps(WITH_PASSWORD, { userId: null })));
    assert.match(none, new RegExp(`^NEXT_REDIRECT;[a-z]+;/${l}/connexion;30[37];`), `${l}: no session → /${l}/connexion (${none})`);
    const gone = await thrown(() => renderSettingsPage(l, deps(null)));
    assert.match(gone, new RegExp(`^NEXT_REDIRECT;[a-z]+;/${l}/connexion;30[37];`), `${l}: a vanished account → /${l}/connexion (${gone})`);
  }
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  assert.match(await thrown(() => renderSettingsPage("fr", deps(WITH_PASSWORD))), /NEXT_HTTP_ERROR_FALLBACK;404/, "reception site → 404");
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  assert.match(await thrown(() => renderSettingsPage("he", deps(WITH_PASSWORD))), /NEXT_HTTP_ERROR_FALLBACK;404/, "no Hebrew on vox → 404");
  assert.equal(VOX_PATHS.settings, "/compte/parametres");
  console.log("✓ auth: sign-in redirect (no session, vanished account), 404 off vox and for he");

  for (const l of VOX_LOCALES) {
    const s = settingsOf(l);
    const html = await page(l, deps(WITH_PASSWORD));
    const gHtml = await page(l, deps(GOOGLE_ONLY));

    // ── 2. profile ──────────────────────────────────────────────────────────
    const profile = panel(html, s.profile.title);
    assert.ok(profile.includes(WITH_PASSWORD.email), `${l}: the e-mail is shown`);
    assert.ok(!/<input[^>]*type="email"/.test(html) && !html.includes(`value="${WITH_PASSWORD.email}"`), `${l}: the e-mail is not editable`);
    assert.ok(text(profile).includes(s.profile.emailHint), `${l}: the e-mail says it is not changed here`);
    assert.ok(!text(profile).includes(s.profile.name), `${l}: no name row without a name`);
    assert.ok(text(profile).includes(s.profile.methodPassword), `${l}: password account → its method`);
    const gProfile = panel(gHtml, s.profile.title);
    assert.ok(text(gProfile).includes(s.profile.name) && gProfile.includes("Studio Mock"), `${l}: the name when set`);
    assert.ok(text(gProfile).includes(s.profile.methodGoogle), `${l}: Google account → its method`);

    // ── 3. password ─────────────────────────────────────────────────────────
    const pw = panel(html, s.password.title);
    assert.equal((pw.match(/<form/g) ?? []).length, 1, `${l}: one password form`);
    assert.equal((pw.match(/type="password"/g) ?? []).length, 3, `${l}: current + new + confirm`);
    const cur = /<input[^>]*name="current"[^>]*>/.exec(pw)?.[0] ?? "";
    for (const attr of ['type="password"', 'autoComplete="current-password"', "required"]) assert.ok(cur.includes(attr), `${l}: the current password field has ${attr}`);
    assert.ok(text(pw).includes(s.password.current) && text(pw).includes(s.password.new) && text(pw).includes(s.password.confirm), `${l}: the three labels`);
    assert.ok(!/<input[^>]*type="password"[^>]*value=/.test(pw), `${l}: no password value is ever rendered`);
    const gPw = panel(gHtml, s.password.title);
    assert.ok(!gPw.includes("<form") && !gPw.includes('type="password"') && !gPw.includes("<button"), `${l}: Google-only → no form, no field, no button`);
    assert.ok(text(gPw).includes(s.password.googleOnly), `${l}: Google-only → the plain sentence`);
    assert.ok(text(gPw).includes(s.password.rowNone) && !text(gPw).includes(s.password.row), `${l}: Google-only → the row reads « ${s.password.rowNone} », never "change the password"`);
    assert.ok(text(html).includes(s.password.row), `${l}: with a password → the row offers the change`);
    assert.ok(!gHtml.includes('type="password"'), `${l}: Google-only page has no password field anywhere`);

    // ── 5. sign out everywhere: no button, one honest sentence ────────────
    assert.ok(text(pw).includes(s.password.otherSessions), `${l}: the change says it signs out the other devices`);
    const buttons = [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]).trim());
    assert.deepEqual(buttons, [s.password.submit, s.timeZone.save, s.delete.button], `${l}: the buttons are the password change, (F4) the time-zone save and the deletion (${buttons.join(" | ")})`);
    assert.ok(!/partout|everywhere|tous les appareils|all devices/i.test(text(html)), `${l}: no "sign out everywhere" offered`);

    // ── 6. delete: one button (the confirm opens on click), no « écrivez-nous » ─
    for (const doc of [html, gHtml]) {
      const del = panel(doc, s.delete.title);
      const delButtons = [...del.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]).trim());
      assert.deepEqual(delButtons, [s.delete.button], `${l}: the delete panel has its one button`);
      assert.ok(!/<a\b|<form|mailto:/i.test(del), `${l}: delete has no link, form (until clicked) or mailto`);
      assert.ok(!/écrivez-nous|write to us/i.test(text(doc)), `${l}: no « écrivez-nous » line`);
    }
    assert.ok(!/mailto:/i.test(html) && !/mailto:/i.test(gHtml), `${l}: no mailto anywhere`);

    // ── 7. language ─────────────────────────────────────────────────────────
    const lang = panel(html, s.language.title);
    for (const o of VOX_LOCALES) {
      const a = new RegExp(`<a[^>]*href="/${o}/compte/parametres"[^>]*lang="${o}"[^>]*>`).exec(lang);
      assert.ok(a, `${l}: a link to the ${o} page`);
      assert.equal(/aria-current="true"/.test(a![0]), o === l, `${l}: ${o} is current only on its own locale`);
    }

    // ── 8. links: vox only ──────────────────────────────────────────────────
    for (const doc of [html, gHtml]) {
      const hrefs = [...doc.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
      // The account pages, plus the nav's « Documentation » → /<l>/aide (task A, VP 13/12: the doc is discoverable from the account).
      for (const href of hrefs) assert.match(href, /^\/(fr|en)\/(compte\/(agents|appels|facturation|parametres)|aide)$/, `${l}: vox account link only (${href})`);
      assert.match(doc, new RegExp(`<a(?=[^>]*aria-current="page")(?=[^>]*data-section="settings")[^>]*href="/${l}/compte/parametres"`), `${l}: nav tab, current = settings`);
      assert.equal((doc.match(/aria-current="page"/g) ?? []).length, 1, `${l}: one current tab`);
      assert.ok(!/\/(dashboard|login|signup|settings|onboarding)\b/.test(doc), `${l}: no reception path`);
    }

    // ── 9. VP 05/12: the subtitle names the zone; the zone row is « Fuseau actuel » ──
    const LEDE = { fr: "Votre profil, votre mot de passe, la langue du site et le fuseau horaire.", en: "Your profile, your password, the site's language and the time zone." }[l];
    const ROW = { fr: "Fuseau actuel", en: "Current time zone" }[l];
    assert.equal(VOX_MESSAGES[l].Vox.account.settings.lede, LEDE, `${l}: the subtitle names the zone`);
    assert.ok(text(html).includes(LEDE), `${l}: the subtitle on the page`);
    const zone = panel(html, s.timeZone.title);
    assert.ok(new RegExp(`>${ROW}<`).test(zone), `${l}: the zone row reads « ${ROW} »`);
    assert.notEqual(s.timeZone.row, s.timeZone.title, `${l}: the row no longer repeats the section title`);
  }
  console.log("✓ page: profile, password form vs Google-only sentence, no sign-out-everywhere, delete button, language, vox links only");

  // ── 4. requests and outcomes ─────────────────────────────────────────────
  {
    const r = recorder(200, { ok: true, sessionKept: true });
    assert.equal(await changePassword("old-mock-pass", "new-mock-pass", { fetch: r.fetchImpl }), "ok");
    assert.equal(r.calls.length, 1);
    const c = r.calls[0];
    assert.equal(c.url, SET_PASSWORD_PATH);
    assert.equal(SET_PASSWORD_PATH, "/api/dashboard/set-password");
    assert.equal(c.method, "POST");
    assert.equal(c.credentials, "same-origin");
    assert.equal(c.contentType, "application/json");
    assert.deepEqual(c.body, { password: "new-mock-pass", currentPassword: "old-mock-pass" }, "the current password is always sent");
    assert.ok(!c.url.includes("mock-pass"), "no password in the URL");
  }
  const outcome = async (status: number, body: unknown) => changePassword("a", "bbbbbbbb", { fetch: recorder(status, body).fetchImpl });
  assert.equal(await outcome(200, { ok: true, sessionKept: false }), "signed_out");
  assert.equal(await outcome(403, { error: "current_password_invalid" }), "current_invalid");
  assert.equal(await outcome(403, { error: "current_password_required" }), "current_invalid");
  assert.equal(await outcome(400, { error: "too_short" }), "too_short");
  assert.equal(await outcome(429, { error: "too_many_attempts" }), "rate_limited");
  assert.equal(await outcome(409, { error: "conflict" }), "conflict");
  assert.equal(await outcome(409, { error: "account_changed" }), "account_changed", "the other 409: another account is open");
  assert.equal(await outcome(401, { error: "unauthorized" }), "session", "an expired session says so, never « réessayez » alone");
  assert.equal(await outcome(500, "nope"), "generic");
  assert.equal(await outcome(200, { ok: false }), "generic");
  assert.equal(await changePassword("a", "bbbbbbbb", { fetch: async () => { throw new Error("offline"); } }), "generic");
  assert.equal(passwordChangeOutcome(403, {}), "generic", "a bare 403 is not read as a wrong password");

  const long = "x".repeat(MIN_PASSWORD_LENGTH);
  assert.equal(checkPasswordForm({ current: "", next: long, confirm: long }), "current_missing", "the current password is required by the form");
  assert.equal(checkPasswordForm({ current: "c", next: "x".repeat(MIN_PASSWORD_LENGTH - 1), confirm: "x".repeat(MIN_PASSWORD_LENGTH - 1) }), "too_short");
  assert.equal(checkPasswordForm({ current: "c", next: long, confirm: `${long}y` }), "mismatch");
  assert.equal(checkPasswordForm({ current: "c", next: long, confirm: long }), null);

  assert.equal(passwordErrorField("current_invalid"), "current", "a wrong current password shows on its field");
  assert.equal(passwordErrorField("current_missing"), "current");
  assert.equal(passwordErrorField("too_short"), "next");
  assert.equal(passwordErrorField("mismatch"), "confirm");
  for (const m of ["rate_limited", "conflict", "session", "account_changed", "generic"] as const) assert.equal(passwordErrorField(m), null);

  // Every message the form can show is a sentence in both locales.
  const ALL: PasswordFormMessage[] = ["current_missing", "current_invalid", "too_short", "mismatch", "rate_limited", "conflict", "session", "account_changed", "generic"];
  for (const l of VOX_LOCALES) {
    const errors = settingsOf(l).password.errors as Record<string, string>;
    assert.deepEqual(Object.keys(errors).sort(), [...ALL].sort(), `${l}: one sentence per message`);
    for (const m of ALL) assert.match(errors[m], /[.!?]$/, `${l}: ${m} is a sentence`);
    assert.notEqual(errors.current_invalid, errors.generic, `${l}: a wrong current password has its own sentence`);
  }
  // The form refuses before any request: the component checks first, then posts.
  const form = code("components/vox/PasswordChangeForm.tsx");
  assert.ok(form.indexOf("checkPasswordForm(") < form.indexOf("changePassword(current"), "the form checks before it posts");
  assert.match(form, /if \(refused\) \{\s*setError\(refused\);\s*return;/, "a refused form sends nothing");
  console.log("✓ requests: body, same-origin JSON, every answer → its outcome; form refusals; sentences on their field");

  // ── 8. sources ───────────────────────────────────────────────────────────
  // Passwords never live in React state (uncontrolled inputs, read at submit).
  assert.ok(!/useState[^;]*(?:current|password|confirm)/i.test(form.replace(/PasswordFormMessage/g, "")), "no password in state");
  assert.ok(!/console\.|localStorage|sessionStorage/.test(form + code("components/vox/settings-client.ts")), "no log, no storage");
  for (const f of ["components/vox/PasswordChangeForm.tsx", "components/vox/settings-client.ts", "components/vox/AccountSettings.tsx"]) {
    assert.ok(!/process\.env/.test(code(f)), `${f}: no env read`);
  }
  const src = code("app/vox-site/[locale]/compte/settings-source.ts");
  assert.ok(!/passwordHash\s*:/.test(src), "the hash column is never selected (a SQL boolean only)");
  assert.match(src, /\.where\(eq\(users\.id, userId\)\)/, "the profile read is the session's account only (already a vox account: session-jwt reads id AND site)");
  assert.match(src, /redirect\(SIGN_IN_PATH\.vox\(locale\)\)/);
  assert.match(code("app/vox-site/[locale]/compte/parametres/page.tsx"), /voxPageMetadata\(/, "noindex (voxPageMetadata)");
  // The settings page carries no support link (the deletion is self-serve, #566; the address lives on the server, lib/vox-support-email.ts).
  for (const f of ["components/vox/AccountSettings.tsx", "app/vox-site/[locale]/compte/settings-source.ts"]) assert.doesNotMatch(code(f), /mailto:|voxSupport|supportEmail/, `${f}: no support link on the settings page`);
  for (const l of VOX_LOCALES) {
    const vals = flatValues(settingsOf(l)).concat(VOX_MESSAGES[l].Vox.account.meta.settingsTitle, VOX_MESSAGES[l].Vox.account.meta.settingsDescription);
    assert.deepEqual(copyFigureOffenders(l, vals), [], `${l}: no figure in the copy`);
  }
  assert.deepEqual(Object.keys(settingsOf("fr")), Object.keys(settingsOf("en")), "fr and en have the same sections");
  // 25/12: two language switches on this page (the menu's and this one): the same mark, on the site's language.
  const css = readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8");
  assert.match(css, /\.vx-acct-settings__langs \.vx-lnk:not\(\[aria-current\][^)]*\) \{\s*text-decoration: none;/, "the other language is not underlined");
  assert.match(css, /\.vx-acct-settings__langs \.vx-lnk\[aria-current\] \{\s*color: var\(--vx-accent\);\s*\}/, "the site's language keeps the underline, in the accent");
  console.log("✓ sources: no password in state/log/storage, no env, no hash column, session's account only, noindex, copy rules");

  // ── 9. No class shared with a public section (V8 shipped `.vx-settings`, the
  // class /fonctionnement's SettingsSection already used: its grid got the
  // account page's gap + 56rem max-width in prod). The account page's classes
  // are its own, and every class it styles is used by no public component.
  {
    const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
    const accountClasses = (src: string) => new Set([...src.matchAll(/className="([^"]+)"/g)].flatMap((m) => m[1].split(/\s+/)).filter((c) => c.startsWith("vx-acct-settings")));
    const mine = accountClasses(read("components/vox/AccountSettings.tsx"));
    assert.ok(mine.has("vx-acct-settings"), "the settings page's root class is its own");
    const publicSrc = read("components/vox/sections.tsx");
    const collide = (pub: string, own: Set<string>) => [...own].filter((c) => new RegExp(`["\\s]${c}["\\s]`).test(pub));
    assert.deepEqual(collide(publicSrc, mine), [], "no account-settings class in a public section");
    const css = read("app/vox-site/vox.css");
    assert.doesNotMatch(css, /\.vx-settings\s*\{/, "no bare .vx-settings rule (the public section's class)");
    // Mutants: the old shared root class is caught both ways.
    assert.ok(/\.vx-settings\s*\{/.test(css.replace(".vx-acct-settings {", ".vx-settings {")), "mutant: a bare .vx-settings rule is seen");
    assert.deepEqual(collide('<div className="vx-grid vx-acct-settings">', mine), ["vx-acct-settings"], "mutant: a shared class is seen");
    console.log("✓ classes: the account settings page shares no class with a public section");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
