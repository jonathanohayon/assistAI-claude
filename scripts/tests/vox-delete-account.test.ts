// « Supprimer le compte » on the vox "/compte/parametres" page (VP decision),
// over the EXISTING POST /api/dashboard/delete-account { confirmEmail }.
//   1. the page: the « écrivez-nous » row is gone, one « Supprimer le compte »
//      button in its place (the confirm opens on click);
//   2. the confirm (fr + en): what is deleted, final, the trial sentence, the
//      labelled field, « Supprimer définitivement » disabled while the field
//      is empty, « Annuler »; each refusal as an alert;
//   3. the request: exactly { confirmEmail } (trimmed), same-origin JSON POST
//      to the route;
//   4. each answer → its outcome and sentence; 200 → a full navigation to
//      /{locale}; a refusal never navigates;
//   5. mutants (each must be caught): the trial sentence missing, a 400 read
//      as success, the wrong body key.
// Mock data only (example.test), no DB, no network.
// Run with:  npx tsx scripts/tests/vox-delete-account.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { renderSettingsPage } from "../../app/vox-site/[locale]/compte/settings-render";
import type { VoxProfile, VoxSettingsDeps } from "../../app/vox-site/[locale]/compte/settings-source";
import * as realClient from "../../components/vox/delete-account-client";
import { DELETE_FIELD_ID, DeleteAccountConfirm } from "../../components/vox/DeleteAccountSection";
import { voxMessages, VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { ToastProvider } from "../../components/vox/Toast";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { setRequestHeaders } from "./lib/site-render-harness";

type Client = typeof realClient;
type Outcome = realClient.DeleteAccountOutcome;
type Errors = realClient.DeleteAccountError;

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

const PROFILE: VoxProfile = { email: "owner@example.test", displayName: "", hasPassword: true };
const deps: VoxSettingsDeps = { userId: async () => "user-mock", loadProfile: async () => PROFILE };
const del = (l: VoxLocale) => VOX_MESSAGES[l].Vox.account.settings.delete;

type Messages = ReturnType<typeof voxMessages>;
const wrap = (locale: VoxLocale, node: ReactNode, messages: Messages = voxMessages(locale)) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, messages }, h(ToastProvider, null, node))));

const noop = () => {};
const confirmHtml = (l: VoxLocale, o: { typed?: string; error?: Errors | null; pending?: boolean; messages?: Messages; paidUntilDay?: string } = {}) =>
  wrap(
    l,
    h(DeleteAccountConfirm, { locale: l, typed: o.typed ?? "", error: o.error ?? null, pending: o.pending ?? false, paidUntilDay: o.paidUntilDay ?? null, onTyped: noop, onSubmit: noop, onCancel: noop }),
    o.messages,
  );

/** The confirm's submit button tag. */
const submitTag = (html: string) => {
  const m = /<button[^>]*type="submit"[^>]*>/.exec(html);
  assert.ok(m, "the confirm has its submit button");
  return m![0];
};

// ── Rules (each is also run on a mutant below) ──────────────────────────────
/** The confirm states the trial sentence. */
const confirmHasTrial = (html: string, l: VoxLocale) => text(html).includes(del(l).trial);

type Call = { url: string; method: string; credentials?: string; contentType?: string; raw: string };
function recorder(status: number, body: unknown, calls: Call[] = []) {
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      method: init?.method ?? "GET",
      credentials: init?.credentials,
      contentType: (init?.headers as Record<string, string> | undefined)?.["Content-Type"],
      raw: String(init?.body ?? ""),
    });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  };
  return { calls, fetchImpl };
}

/** The body is exactly { confirmEmail: <typed, trimmed> }. */
async function bodyIsExact(client: Client): Promise<boolean> {
  const r = recorder(200, { ok: true });
  await client.deleteAccount("  Owner@Example.test \n", { fetch: r.fetchImpl });
  if (r.calls.length !== 1) return false;
  try {
    assert.deepEqual(JSON.parse(r.calls[0].raw), { confirmEmail: "Owner@Example.test" });
    return true;
  } catch {
    return false;
  }
}

/** Every answer maps to its outcome; only 200 { ok: true } navigates, to /{locale}. */
async function answersAreRight(client: Client, l: VoxLocale): Promise<boolean> {
  const cases: [number, unknown, Outcome][] = [
    [200, { ok: true, twilio: { releasedCount: 1 } }, "ok"],
    [400, { error: "L'email saisi ne correspond pas. Annulé." }, "mismatch"],
    [403, { error: "admin" }, "forbidden"],
    [401, { error: "unauthorized" }, "session"],
    [404, { error: "user not found" }, "generic"],
    [429, { error: "too many" }, "generic"],
    [500, { error: "deletion_undone" }, "generic"],
    [500, "nope", "unconfirmed"],
    [502, {}, "unconfirmed"],
    [200, { ok: false }, "unconfirmed"],
  ];
  for (const [status, body, want] of cases) {
    const went: string[] = [];
    const got = await client.runDeleteAccount("owner@example.test", l, { fetch: recorder(status, body).fetchImpl, navigate: (u) => went.push(u) });
    if (got !== want) return false;
    if (want === "ok" ? went.join() !== `/${l}` : went.length !== 0) return false;
  }
  const offline: string[] = [];
  const net = await client.runDeleteAccount("owner@example.test", l, {
    fetch: async () => {
      throw new Error("offline");
    },
    navigate: (u) => offline.push(u),
  });
  const aborted = await client.runDeleteAccount("owner@example.test", l, {
    fetch: async () => {
      throw new DOMException("timeout", "AbortError");
    },
    navigate: (u) => offline.push(u),
  });
  return net === "unconfirmed" && aborted === "unconfirmed" && offline.length === 0;
}

/** The sentence an answer (or a rejected fetch) shows. */
async function sentenceFor(client: Client, l: VoxLocale, fetchImpl: realClient.DeleteAccountFetch): Promise<string> {
  const outcome = await client.runDeleteAccount("owner@example.test", l, { fetch: fetchImpl, navigate: () => {} });
  if (outcome === "ok") return "";
  const alert = /<p[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/.exec(confirmHtml(l, { typed: "owner@example.test", error: outcome }));
  return alert ? text(alert[1]).trim() : "";
}

/** 404 / 429 / a deletion undone → « Rien n'a été supprimé »; another 500 / a rejected fetch → the unconfirmed sentence, NEVER « Rien ». */
async function nothingClaimOnlyOn4xx(client: Client, l: VoxLocale): Promise<boolean> {
  const nothing = l === "fr" ? "Rien n'a été supprimé" : "Nothing was deleted";
  const e = del(l).errors as Record<string, string>;
  if ((await sentenceFor(client, l, recorder(500, { error: "deletion_undone" }).fetchImpl)) !== e.generic) return false;
  for (const status of [404, 429]) if ((await sentenceFor(client, l, recorder(status, {}).fetchImpl)) !== e.generic) return false;
  const lost: realClient.DeleteAccountFetch[] = [
    recorder(500, { error: "boom" }).fetchImpl,
    recorder(503, "down").fetchImpl,
    async () => {
      throw new TypeError("Failed to fetch");
    },
    async () => {
      throw new DOMException("timeout", "AbortError");
    },
  ];
  for (const f of lost) {
    const said = await sentenceFor(client, l, f);
    if (said !== e.unconfirmed || said.includes(nothing)) return false;
  }
  return true;
}

/** Load a mutated copy of the (import-free) client module. */
function mutatedClient(from: string, to: string): Client {
  const src = readFileSync(path.join(ROOT, "components/vox/delete-account-client.ts"), "utf8");
  assert.ok(src.includes(from), `mutant anchor present: ${from}`);
  const js = ts.transpileModule(src.replace(from, to), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} as Record<string, unknown> };
  new Function("module", "exports", js)(mod, mod.exports);
  return mod.exports as unknown as Client;
}

async function main() {
  setRequestHeaders({ [SITE_HEADER]: "vox" });

  // ── 0. the module is import-free (the mutants load its source alone) ──────
  const clientSrc = readFileSync(path.join(ROOT, "components/vox/delete-account-client.ts"), "utf8");
  assert.doesNotMatch(clientSrc, /^\s*import\b/m, "delete-account-client.ts imports nothing");
  assert.doesNotMatch(clientSrc, /process\.env|console\.|localStorage|sessionStorage/, "no env, log or storage in the client module");
  assert.equal(realClient.DELETE_ACCOUNT_PATH, "/api/dashboard/delete-account");

  for (const l of VOX_LOCALES) {
    const s = del(l);

    // ── 1. the page ───────────────────────────────────────────────────────
    const page = wrap(l, await renderSettingsPage(l, deps));
    assert.ok(!/écrivez-nous|write to us/i.test(text(page)), `${l}: the « écrivez-nous » line is gone from Paramètres`);
    assert.ok(!("line" in s), `${l}: the old delete line is gone from the messages`);
    const opener = /<button[^>]*data-delete-open[^>]*>([\s\S]*?)<\/button>/.exec(page);
    assert.ok(opener && text(opener[1]).trim() === s.button, `${l}: the « ${s.button} » button`);
    assert.match(opener![0], /type="button"/, `${l}: the opener is a plain button`);
    assert.match(opener![0], /vx-acct-textaction--danger/, `${l}: the opener is the kit's destructive (red, 44 px) action`);
    assert.ok(!page.includes("data-delete-confirm"), `${l}: the confirm is closed until clicked`);
    // VP 06/12: the route refuses admins (403), so an ADMIN sees no delete block at all; a tenant sees it.
    const adminPage = wrap(l, await renderSettingsPage(l, { ...deps, loadProfile: async () => ({ ...PROFILE, isAdmin: true }) }));
    assert.ok(!adminPage.includes("data-delete-open") && !text(adminPage).includes(s.title), `${l}: an admin sees no « ${s.title} » block`);
    assert.ok(page.includes("data-delete-open") && text(page).includes(s.title), `${l}: a tenant sees the « ${s.title} » block`);
    const tenantFalse = wrap(l, await renderSettingsPage(l, { ...deps, loadProfile: async () => ({ ...PROFILE, isAdmin: false }) }));
    assert.ok(tenantFalse.includes("data-delete-open"), `${l}: isAdmin false → the block stays`);

    // ── 2. the confirm ────────────────────────────────────────────────────
    const empty = confirmHtml(l);
    assert.ok(confirmHasTrial(empty, l), `${l}: the confirm states the trial sentence`);
    assert.ok(text(empty).includes(s.what), `${l}: the confirm says what is deleted and that it is final`);
    assert.match(s.what, l === "fr" ? /agents.*numéros.*définitive/ : /agents.*numbers.*can't be undone/, `${l}: account, agents, numbers, final`);
    assert.equal(s.trial, l === "fr" ? "Votre essai ne pourra pas être recommencé avec cette adresse." : "Your trial can't be started again with this address.");
    assert.equal(s.field, l === "fr" ? "Retapez votre adresse e-mail pour confirmer" : "Retype your e-mail address to confirm");
    assert.match(empty, new RegExp(`<label[^>]*for="${DELETE_FIELD_ID}"[^>]*>${s.field.replace(/'/g, "&#x27;")}</label>`), `${l}: the field is labelled`);
    assert.match(empty, new RegExp(`<input[^>]*id="${DELETE_FIELD_ID}"[^>]*>`), `${l}: the labelled input`);
    assert.ok(/\sdisabled=""/.test(submitTag(empty)), `${l}: « ${s.confirm} » is disabled while the field is empty`);
    assert.ok(/\sdisabled=""/.test(submitTag(confirmHtml(l, { typed: "   " }))), `${l}: blanks count as empty`);
    const filled = confirmHtml(l, { typed: "owner@example.test" });
    assert.ok(!/\sdisabled=""/.test(submitTag(filled)), `${l}: enabled once an address is typed`);
    assert.match(submitTag(filled), /vx-btn--danger/, `${l}: the confirm is the kit's red button`);
    assert.match(submitTag(filled), /vx-btn--sm/, `${l}: 44 px`);
    const buttons = [...filled.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map((m) => text(m[1]).trim());
    assert.deepEqual(buttons, [s.confirm, s.cancel], `${l}: « ${s.confirm} » and « ${s.cancel} »`);
    assert.ok(!/role="alert"/.test(filled), `${l}: no alert before an answer`);
    assert.doesNotMatch(readFileSync(path.join(ROOT, "components/vox/DeleteAccountSection.tsx"), "utf8"), /window\.(confirm|alert|prompt)|\b(confirm|alert|prompt)\(/, "no browser dialog");

    // The paid time still ahead: said in the confirm and read with the field; without it, nothing.
    assert.ok(!empty.includes("data-delete-paid-time") && !/<input[^>]*aria-describedby/.test(empty), `${l}: no paid time, no sentence`);
    const paid = confirmHtml(l, { paidUntilDay: "14 X 2027" });
    assert.ok(text(paid).includes(s.paidTime.replace("{date}", "14 X 2027")), `${l}: the paid time`);
    const described = /<input[^>]*aria-describedby="([^"]+)"/.exec(paid)?.[1];
    assert.ok(described && paid.includes(`id="${described}" data-delete-paid-time`), `${l}: the field is described by it`);
    // The page hands it over in the account's zone: the 13th at 23:30 UTC is the 14th in Paris.
    const props = (await renderSettingsPage(l, { ...deps, loadProfile: async () => ({ ...PROFILE, paidUntil: "2027-03-13T23:30:00.000Z" }) })) as unknown;
    assert.match(JSON.stringify(props, (k, v) => (k === "_owner" || k === "_store" ? undefined : v)), l === "fr" ? /"paidUntilDay":"14 mars 2027"/ : /"paidUntilDay":"14 March 2027"/, `${l}: the day`);

    // ── 4. each answer → its sentence (an alert; the confirm stays) ────────
    const SENTENCES: Record<Errors, string> =
      l === "fr"
        ? {
            mismatch: "L'adresse ne correspond pas à celle du compte.",
            forbidden: "Ce compte ne peut pas être supprimé ici.",
            session: "Votre session a expiré. Reconnectez-vous.",
            account_changed: "Un autre compte est ouvert dans ce navigateur. Reconnectez-vous avec le premier, puis réessayez.",
            generic: "La suppression n'a pas abouti. Rien n'a été supprimé. Réessayez.",
            unconfirmed: "La suppression n'a pas pu être confirmée. Rechargez la page : si vous êtes déconnecté, votre compte a été supprimé.",
          }
        : {
            mismatch: "The address doesn't match the account's.",
            forbidden: "This account can't be deleted here.",
            session: "Your session has expired. Sign in again.",
            account_changed: "Another account is open in this browser. Sign in again with the first one, then retry.",
            generic: "The deletion didn't go through. Nothing was deleted. Try again.",
            unconfirmed: "The deletion couldn't be confirmed. Reload the page: if you're signed out, your account was deleted.",
          };
    assert.deepEqual(s.errors, SENTENCES, `${l}: one sentence per answer`);
    const STATUS: Record<Errors, number> = { mismatch: 400, forbidden: 403, session: 401, account_changed: 409, generic: 404, unconfirmed: 500 };
    for (const e of Object.keys(SENTENCES) as Errors[]) {
      const outcome = await realClient.runDeleteAccount("owner@example.test", l, { fetch: recorder(STATUS[e], { error: e === "account_changed" ? e : "x" }).fetchImpl, navigate: () => assert.fail("a refusal never navigates") });
      assert.equal(outcome, e, `${l}: ${STATUS[e]} → ${e}`);
      const html = confirmHtml(l, { typed: "owner@example.test", error: outcome as Errors });
      const alert = /<p[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/.exec(html);
      // The two a new sign-in clears carry its link after the sentence (vox-settings-sign-in.test.ts opens it).
      const link = e === "session" || e === "account_changed" ? ` ${voxMessages(l).Vox.account.agent.signInAgain}` : "";
      assert.ok(alert && text(alert[1]).replace(/\s+/g, " ").trim() === `${SENTENCES[e]}${link}`, `${l}: ${e} → « ${SENTENCES[e]} » as an alert`);
      assert.ok(html.includes("data-delete-confirm") && html.includes(`id="${DELETE_FIELD_ID}"`), `${l}: ${e} keeps the confirm and its field`);
    }
    assert.ok(await answersAreRight(realClient, l), `${l}: every answer → its outcome; 200 → /${l}`);
    // « Rien n'a été supprimé » only after a 4xx: a 429 says it, a 500 / a rejected fetch never does.
    assert.ok(await nothingClaimOnlyOn4xx(realClient, l), `${l}: « ${s.errors.generic} » only after a 4xx`);
  }
  console.log("✓ page: « écrivez-nous » gone, one red « Supprimer le compte »; confirm: trial sentence, labelled field, disabled while empty, alerts (fr + en)");

  // ── 3. the request ─────────────────────────────────────────────────────────
  {
    const r = recorder(200, { ok: true });
    await realClient.deleteAccount(" owner@example.test ", { fetch: r.fetchImpl });
    const c = r.calls[0];
    assert.equal(c.url, "/api/dashboard/delete-account");
    assert.equal(c.method, "POST");
    assert.equal(c.credentials, "same-origin");
    assert.equal(c.contentType, "application/json");
    assert.deepEqual(JSON.parse(c.raw), { confirmEmail: "owner@example.test" });
    assert.ok(await bodyIsExact(realClient), "the body is exactly { confirmEmail } (trimmed)");
    const went: string[] = [];
    assert.equal(await realClient.runDeleteAccount("owner@example.test", "en", { fetch: recorder(200, { ok: true }).fetchImpl, navigate: (u) => went.push(u) }), "ok");
    assert.deepEqual(went, ["/en"], "200 → a navigation to /en");
    // The component navigates with a FULL load (the session is gone).
    const comp = readFileSync(path.join(ROOT, "components/vox/DeleteAccountSection.tsx"), "utf8");
    assert.match(comp, /navigate: \(href\) => window\.location\.assign\(href\)/, "a full navigation (window.location.assign)");
  }
  console.log("✓ request: same-origin JSON POST, body exactly { confirmEmail } trimmed; 200 → /{locale} by window.location.assign");

  // ── 5. mutants ─────────────────────────────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const base = voxMessages(l);
    const noTrial = structuredClone(base) as Messages;
    (noTrial.Vox.account.settings.delete as { trial: string }).trial = "";
    assert.equal(confirmHasTrial(confirmHtml(l, { messages: noTrial }), l), false, `${l}: mutant (trial sentence missing) is caught`);
  }
  const okOn400 = mutatedClient('if (status === 400) return "mismatch";', 'if (status === 400) return "ok";');
  assert.equal(await answersAreRight(okOn400, "fr"), false, "mutant (400 treated as success) is caught");
  const okWhenever = mutatedClient("if (status === 200 && body.ok === true)", "if (status < 500)");
  assert.equal(await answersAreRight(okWhenever, "fr"), false, "mutant (any 4xx treated as success) is caught");
  for (const l of VOX_LOCALES) {
    const netAsNothing = mutatedClient('  } catch {\n    return "unconfirmed";', '  } catch {\n    return "generic";');
    assert.equal(await nothingClaimOnlyOn4xx(netAsNothing, l), false, `${l}: mutant (network error → « Rien n'a été supprimé ») is caught`);
    const fiveAsNothing = mutatedClient('if (status >= 400 && status < 500) return "generic";', 'if (status >= 400) return "generic";');
    assert.equal(await nothingClaimOnlyOn4xx(fiveAsNothing, l), false, `${l}: mutant (500 → « Rien n'a été supprimé ») is caught`);
  }
  const wrongKey = mutatedClient("return { confirmEmail: typed.trim() };", "return { email: typed.trim() } as unknown as { confirmEmail: string };");
  assert.equal(await bodyIsExact(wrongKey), false, "mutant (wrong body key) is caught");
  const untrimmed = mutatedClient("return { confirmEmail: typed.trim() };", "return { confirmEmail: typed };");
  assert.equal(await bodyIsExact(untrimmed), false, "mutant (untrimmed address) is caught");
  // The unmutated module passes the same rules.
  assert.ok(await bodyIsExact(mutatedClient("export const", "export const")));
  console.log("✓ mutants: trial sentence missing, 400 as success, any 4xx as success, wrong body key, untrimmed body, network error or 500 as « Rien n'a été supprimé »: all caught");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
