// A payment completed at HYP for an order whose account no longer exists (tamaraVlad's PR 2): the
// callback sends the payer, signed out, to their site's sign-in page with ?payment=account_gone.
// VP 18/12: each sign-in page shows the catalogue sentence + its support link ONLY for that exact
// token; any other ?payment= value renders nothing, and no URL text is ever shown.
//   1. reception /<fr|en|he>/login: the REAL page inside the REAL [locale] layout;
//   2. vox /<fr|en>/connexion: the real renderSignInPage.
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { join } from "node:path";

import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ACCOUNT_GONE_PAYMENT, PAYMENT_FAILED, showsAccountGone, showsPaymentFailed } from "../../lib/payment-account-gone";
import { setRequestHeaders } from "./lib/site-render-harness";

// "@/auth" is replaced by a fake: nobody signed in.
const FAKE_AUTH = join(__dirname, "lib", "login-fake-auth.ts");
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveNext = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  if (req === "@/auth") return FAKE_AUTH;
  return resolveNext.call(this, req, ...rest);
};
// Mock support number (public repo: +33 1 99 00 …), so the link renders.
process.env.SUPPORT_WHATSAPP = "+33199000123";
process.env.VOX_SUPPORT_EMAIL = "support@example.com";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// VP's wording, verbatim (fr hers, en / he approved; he singular like the page).
const SENTENCE = {
  fr: "Ce compte n'existe plus : ce paiement ne peut pas activer d'abonnement. Contactez-nous pour être remboursé.",
  en: "This account no longer exists: this payment can't activate a subscription. Contact us to get a refund.",
  he: "החשבון הזה כבר לא קיים: התשלום הזה לא יכול להפעיל מנוי. צור איתנו קשר כדי לקבל החזר.",
} as const;
// VP 18/12: an orphan order whose HYP code isn't a success → the plain failed line (no retry, no refund claim).
const FAILED = { fr: "Le paiement n'a pas abouti.", en: "The payment didn't go through.", he: "התשלום לא הושלם." } as const;
// Values that must render NOTHING: near misses, arbitrary text, an injected sentence, an array.
const PLANTED = "Votre compte a été piraté";
const OTHERS: (string | string[])[] = ["failure", "Failed", "account_gone ", "ACCOUNT_GONE", "account-gone", PLANTED, [ACCOUNT_GONE_PAYMENT]];

async function main() {
  // ── 0. The token rule ──────────────────────────────────────────────────
  assert.equal(ACCOUNT_GONE_PAYMENT, "account_gone");
  assert.equal(showsAccountGone("account_gone"), true);
  assert.equal(PAYMENT_FAILED, "failed");
  assert.equal(showsPaymentFailed("failed"), true);
  assert.equal(showsAccountGone("failed"), false, "the two tokens never overlap");
  assert.equal(showsPaymentFailed("account_gone"), false);
  for (const v of [...OTHERS, undefined, null, ""]) {
    assert.equal(showsAccountGone(v), false, `token: ${JSON.stringify(v)} → nothing`);
    assert.equal(showsPaymentFailed(v), false, `failed token: ${JSON.stringify(v)} → nothing`);
  }

  // ── 1. reception /login ────────────────────────────────────────────────
  const LocaleLayout = (await import("../../app/[locale]/layout")).default;
  const LoginPage = (await import("../../app/[locale]/login/page")).default;
  const { supportContact } = await import("../../lib/support-contact");
  setRequestHeaders({});
  const renderLogin = async (l: string, search: Record<string, string | string[]>) => {
    const page = (await LoginPage({ params: Promise.resolve({ locale: l }), searchParams: Promise.resolve(search) } as never)) as ReactElement;
    return renderToStaticMarkup((await LocaleLayout({ children: page, params: Promise.resolve({ locale: l }) })) as ReactElement);
  };
  for (const l of ["fr", "en", "he"] as const) {
    const c = supportContact("reception", l)!;
    assert.ok(c, "the mock support number gives a link");
    const html = await renderLogin(l, { payment: ACCOUNT_GONE_PAYMENT });
    assert.equal(html.split(esc(SENTENCE[l])).length - 1, 1, `reception ${l}: the sentence once`);
    assert.ok(html.includes("data-login-account-gone-contact") && html.includes(esc(c.whatsappUrl)) && html.includes(esc(c.label)), `reception ${l}: the support link`);
    {
      // SUPPORT_WHATSAPP unset → the sentence WITHOUT its contact clause, no link.
      const NO_CONTACT = { fr: "Ce compte n'existe plus : ce paiement ne peut pas activer d'abonnement.", en: "This account no longer exists: this payment can't activate a subscription.", he: "החשבון הזה כבר לא קיים: התשלום הזה לא יכול להפעיל מנוי." } as const;
      const saved = process.env.SUPPORT_WHATSAPP;
      delete process.env.SUPPORT_WHATSAPP;
      const bare = await renderLogin(l, { payment: ACCOUNT_GONE_PAYMENT });
      process.env.SUPPORT_WHATSAPP = saved;
      assert.ok(bare.includes(esc(NO_CONTACT[l])) && !bare.includes("data-login-account-gone-contact"), `reception ${l}: unset → the no-contact sentence, no link`);
      assert.ok(!bare.includes(esc(SENTENCE[l])), `reception ${l}: unset → never « Contactez-nous »`);
    }
    // Presence: the same page without the token has neither.
    assert.ok(!html.includes(esc(FAILED[l])), `reception ${l}: account_gone shows no failed line`);
    const failed = await renderLogin(l, { payment: PAYMENT_FAILED });
    assert.equal(failed.split(esc(FAILED[l])).length - 1, 1, `reception ${l}: « failed » → the plain failed line once`);
    assert.ok(!failed.includes(esc(SENTENCE[l])) && !failed.includes("data-login-account-gone"), `reception ${l}: « failed » → no refund sentence`);
    const plain = await renderLogin(l, {});
    assert.ok(!plain.includes(esc(SENTENCE[l])) && !plain.includes("data-login-account-gone") && !plain.includes("data-login-payment-failed"), `reception ${l}: no token → nothing`);
    for (const v of OTHERS) {
      const other = await renderLogin(l, { payment: v });
      assert.ok(!other.includes(esc(SENTENCE[l])) && !other.includes("data-login-account-gone") && !other.includes("data-login-payment-failed"), `reception ${l}: ?payment=${JSON.stringify(v)} → nothing`);
      assert.ok(!other.includes(esc(PLANTED)), `reception ${l}: no URL text shown`);
    }
  }
  console.log("ok: reception /login: the sentence + link only for ?payment=account_gone (fr / en / he); 6 other values → nothing");

  // ── 2. vox /connexion ──────────────────────────────────────────────────
  const { renderSignInPage } = await import("../../app/vox-site/[locale]/auth-render");
  const { VOX_MESSAGES, voxMessages } = await import("../../components/vox/i18n");
  const { VoxIntlProvider } = await import("../../components/vox/VoxIntlProvider");
  const { SITE_HEADER } = await import("../../lib/site-from-headers");
  type VoxDeps = Parameters<typeof renderSignInPage>[2];
  const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
  const deps: VoxDeps = { userId: async () => null, signInAction: () => async (s) => s, signUpAction: () => async (s) => s, resetLinkMinutes: 60, googleOnThisSite: false };
  setRequestHeaders({ [SITE_HEADER]: "vox" });
  const renderVox = async (l: "fr" | "en", search: Record<string, string | string[]>) =>
    renderToStaticMarkup(
      h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxMessages(l) }, (await renderSignInPage(l, search, deps)) as ReactElement)),
    );
  for (const l of ["fr", "en"] as const) {
    assert.equal(VOX_MESSAGES[l].Vox.auth.signIn.paymentAccountGone, SENTENCE[l], `vox ${l}: the same sentence as reception (VP)`);
    const html = await renderVox(l, { payment: ACCOUNT_GONE_PAYMENT });
    assert.equal(html.split(esc(SENTENCE[l])).length - 1, 1, `vox ${l}: the sentence once`);
    // V4 (vox-auth.test §8): vox's auth pages carry no WhatsApp and no absolute URL: the contact is vox's support e-mail.
    assert.ok(html.includes('href="mailto:support@example.com"') && html.includes("data-vox-account-gone-contact"), `vox ${l}: vox's support e-mail`);
    assert.doesNotMatch(html, /wa\.me|whatsapp/i, `vox ${l}: no WhatsApp (V4)`);
    {
      // VOX_SUPPORT_EMAIL unset (prod today): the sentence WITHOUT its contact clause, no link (VP 18/12).
      const NO_CONTACT = { fr: "Ce compte n'existe plus : ce paiement ne peut pas activer d'abonnement.", en: "This account no longer exists: this payment can't activate a subscription." } as const;
      assert.equal(VOX_MESSAGES[l].Vox.auth.signIn.paymentAccountGoneNoContact, NO_CONTACT[l], `vox ${l}: VP's no-contact sentence`);
      const saved = process.env.VOX_SUPPORT_EMAIL;
      delete process.env.VOX_SUPPORT_EMAIL;
      const bare = await renderVox(l, { payment: ACCOUNT_GONE_PAYMENT });
      process.env.VOX_SUPPORT_EMAIL = saved;
      assert.ok(bare.includes(esc(NO_CONTACT[l])) && !bare.includes("data-vox-account-gone-contact") && !bare.includes("mailto:"), `vox ${l}: unset → the no-contact sentence, no link`);
      // Presence: unset must never promise a contact it can't give.
      assert.ok(!bare.includes(esc(SENTENCE[l])), `vox ${l}: unset → never « Contactez-nous »`);
      assert.ok(html.includes(esc(SENTENCE[l])) && !html.includes(`>${esc(NO_CONTACT[l])}<`), `vox ${l}: set → the contact sentence`);
    }
    assert.equal(VOX_MESSAGES[l].Vox.auth.signIn.paymentFailed, FAILED[l], `vox ${l}: the same failed line`);
    assert.ok(!html.includes(esc(FAILED[l])), `vox ${l}: account_gone shows no failed line`);
    const failed = await renderVox(l, { payment: PAYMENT_FAILED });
    assert.equal(failed.split(esc(FAILED[l])).length - 1, 1, `vox ${l}: « failed » → the plain failed line once`);
    assert.ok(!failed.includes(esc(SENTENCE[l])), `vox ${l}: « failed » → no refund sentence`);
    const plain = await renderVox(l, {});
    assert.ok(!plain.includes(esc(SENTENCE[l])) && !plain.includes("data-vox-account-gone") && !plain.includes("data-vox-payment-failed"), `vox ${l}: no token → nothing`);
    for (const v of OTHERS) {
      const other = await renderVox(l, { payment: v });
      assert.ok(!other.includes(esc(SENTENCE[l])) && !other.includes("data-vox-account-gone") && !other.includes("data-vox-payment-failed"), `vox ${l}: ?payment=${JSON.stringify(v)} → nothing`);
      assert.ok(!other.includes(esc(PLANTED)), `vox ${l}: no URL text shown`);
    }
  }
  console.log("ok: vox /connexion: the sentence + vox's support e-mail only for ?payment=account_gone (fr / en); 6 other values → nothing");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
