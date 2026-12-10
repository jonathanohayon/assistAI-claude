// The publisher's legal mention (10/12, approved wording; Meta's business
// verification needs the legal name on aitamara.com):
//   1. the three sentences in messages (Footer.publisher, fr / en / he) are
//      byte-for-byte the approved ones (pinned by SHA-256, so this file
//      carries no name), and the legal-notice labels are the approved ones;
//   2. no number slipped into these strings (no digit at all; no run of 6+);
//   3. the public footer renders the line and the legal-notice link on every
//      public locale (the home, a landing's footer variant, the legal page);
//   4. the legal notice /<locale>/legal exists for fr / en / he and holds the
//      sentence, the contact ONLY when the site shows one (the support
//      WhatsApp), the hosting sentence of vox verbatim in fr / en, none in he;
//      it is in the public-pages list every public scan reads;
//   5. vox's « Mentions légales » states the same sentence (fr / en), no
//      publication-director line, no "being incorporated" sentence;
//   6. the bundle matcher's hosting exception is exact: each allowed phrase
//      sits inside the hosting sentence it exempts; the supplier word
//      anywhere else is still a hit.
// Mock data only, no DB. Run with:  npx tsx scripts/tests/legal-publisher.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Footer } from "../../components/marketing/Footer";
import { LEGAL_NOTICE_PATH } from "../../components/marketing/legal-path";
import { SITE_HOSTING } from "../../content/site-hosting";
import { VOX_LEGAL, voxLegalStrings } from "../../content/vox-legal";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { PUBLIC_PATHS } from "../public-paths.mjs";
import { ALLOWED_HOSTING_PHRASES, hits } from "../tenant-bundle-match.mjs";
import { setRequestHeaders } from "./lib/site-render-harness";

const ROOT = join(__dirname, "..", "..");
const LOCALES = ["fr", "en", "he"] as const;
type L = (typeof LOCALES)[number];
type Messages = { Footer: { publisher: string; links: { legal: string } }; LegalNotice: Record<string, string>; Support: { waLabel: string } };
const messages = (l: L) => JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8")) as Messages;
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const withRouter = (node: ReactNode) => h(AppRouterContext.Provider, { value: ROUTER }, node);
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
const MOCK_PHONE = "15550000000";

// ── 1. The approved wording, byte for byte ─────────────────────────────────
const APPROVED_SHA256: Record<L, string> = {
  fr: "de989276c7b2465130c76c9945ee7fbde1c4ff1519a6b86e110d8a692a8a6da9",
  en: "937f2230433be296165c0ebd10d5fa562905fb90d7ad5aa613dc693ac9ecf17f",
  he: "97fda58ab3ca70dd9ad1fff63f8dae11788f1908167842aaa15edce638fbbc6f",
};
const LABEL: Record<L, string> = { fr: "Mentions légales", en: "Legal notice", he: "מידע משפטי" };
for (const l of LOCALES) {
  const m = messages(l);
  assert.equal(sha256(m.Footer.publisher), APPROVED_SHA256[l], `${l}: Footer.publisher is the approved sentence, byte for byte`);
  assert.equal(m.Footer.links.legal, LABEL[l], `${l}: the legal-notice label`);
  // The brand in Latin in every locale (HE brand rule), and the sentence starts from it in fr / en.
  assert.ok(m.Footer.publisher.includes("Tamara"), `${l}: « Tamara » in Latin`);
}
// Presence: one changed character is caught.
assert.notEqual(sha256(`${messages("fr").Footer.publisher} `), APPROVED_SHA256.fr, "mutant: a trailing space changes the hash");
console.log("  ✓ 1. Footer.publisher fr / en / he = the approved sentences (SHA-256), labels approved");

// ── 2. No number slipped in ────────────────────────────────────────────────
{
  const strings = LOCALES.flatMap((l) => {
    const m = messages(l);
    return [m.Footer.publisher, m.Footer.links.legal, ...Object.values(m.LegalNotice), SITE_HOSTING[l] ?? ""];
  });
  const offenders = (list: string[]) => list.filter((s) => /\d/.test(s) || /\d{6,}/.test(s.replace(/[\s.\-/]/g, "")));
  assert.deepEqual(offenders(strings), [], "no digit in the publisher / legal-notice strings");
  assert.deepEqual(offenders(["Tamara (RCS 000 000 000)"]).length, 1, "mutant: a company number is caught");
}
console.log("  ✓ 2. no digit (so no 6+ run) in the publisher, labels, legal-notice headings or hosting");

// ── 3 + 4. The footer and the legal notice, rendered ───────────────────────
async function main() {
  setRequestHeaders({ [SITE_HEADER]: "reception" });
  const LocaleLayout = (await import("../../app/[locale]/layout")).default;
  const Home = (await import("../../app/[locale]/page")).default;
  const Legal = (await import("../../app/[locale]/legal/page")).default;
  const legalMetadata = (await import("../../app/[locale]/legal/page")).generateMetadata;
  const { prerenderToNodeStream } = await import("react-dom/static");
  const inLayout = async (l: string, page: ReactElement) => {
    const tree = withRouter((await LocaleLayout({ children: page, params: Promise.resolve({ locale: l }) })) as ReactElement);
    const { prelude } = await prerenderToNodeStream(tree);
    let out = "";
    for await (const chunk of prelude) out += String(chunk);
    return out;
  };
  const footerOk = (html: string, l: L, where: string) => {
    const m = messages(l);
    assert.match(html, new RegExp(`<p data-footer-publisher="true">${esc(m.Footer.publisher).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</p>`), `${where}: the publisher line in the footer`);
    assert.ok(html.includes(`href="/${l}${LEGAL_NOTICE_PATH}"`), `${where}: the footer links /${l}${LEGAL_NOTICE_PATH}`);
    assert.ok(html.includes(`>${esc(m.Footer.links.legal)}</a>`), `${where}: the link reads « ${m.Footer.links.legal} »`);
  };

  const saved = process.env.SUPPORT_WHATSAPP;
  try {
    for (const l of LOCALES) {
      const m = messages(l);
      // The home (its footer variant) and a landing's (tagline set): the line on both.
      footerOk(await inLayout(l, (await Home({ params: Promise.resolve({ locale: l }) })) as ReactElement), l, `${l} /`);
      footerOk(renderToStaticMarkup(withRouter(h(Intl, { locale: l, messages: m, timeZone: "UTC" }, h(Footer, { anchorBase: "/", tagline: "mock line" })))), l, `${l} landing footer`);

      // The legal notice, no support number set: the publisher + hosting (fr / en), no contact section.
      delete process.env.SUPPORT_WHATSAPP;
      delete process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP;
      const bare = await inLayout(l, (await Legal({ params: Promise.resolve({ locale: l }) })) as ReactElement);
      assert.ok(bare.includes(`>${esc(m.Footer.links.legal)}</h1>`), `${l} legal: h1 « ${m.Footer.links.legal} »`);
      assert.ok(bare.includes(`<p class="mt-2 text-sm leading-relaxed text-[#334155]" data-legal-publisher="true">${esc(m.Footer.publisher)}</p>`), `${l} legal: the publisher sentence`);
      assert.ok(!bare.includes("data-legal-contact"), `${l} legal: no contact while the site shows none`);
      footerOk(bare, l, `${l} legal`);
      const hosting = SITE_HOSTING[l];
      if (hosting) assert.ok(bare.includes(esc(hosting)), `${l} legal: vox's hosting sentence verbatim`);
      else assert.ok(!bare.includes("data-legal-hosting"), `${l} legal: no hosting paragraph without a drafted sentence`);
      assert.equal(Boolean(hosting), l !== "he", `${l}: hosting drafted in fr / en only`);

      // With the support WhatsApp set: the one contact, the site's own link and label.
      process.env.SUPPORT_WHATSAPP = MOCK_PHONE;
      const withContact = await inLayout(l, (await Legal({ params: Promise.resolve({ locale: l }) })) as ReactElement);
      const links = [...withContact.matchAll(/<a [^>]*href="([^"]*)"[^>]*data-legal-contact="true"[^>]*>([^<]*)<\/a>/g)].map((x) => [x[1].replace(/&amp;/g, "&"), x[2]]);
      assert.equal(links.length, 1, `${l} legal: one contact link`);
      assert.ok(links[0][0].startsWith(`https://wa.me/${MOCK_PHONE}?text=`), `${l} legal: the support WhatsApp`);
      assert.equal(links[0][1], esc(m.Support.waLabel), `${l} legal: its label is the site's own`);
      // No other contact: no e-mail, no phone shown as text.
      assert.doesNotMatch(withContact.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ""), /mailto:|tel:/, `${l} legal: no e-mail or phone link`);

      const meta = await legalMetadata({ params: Promise.resolve({ locale: l }) });
      assert.equal(meta.title, m.Footer.links.legal, `${l} legal: the title`);
    }
  } finally {
    if (saved === undefined) delete process.env.SUPPORT_WHATSAPP;
    else process.env.SUPPORT_WHATSAPP = saved;
  }
  assert.ok((PUBLIC_PATHS as readonly string[]).includes(LEGAL_NOTICE_PATH), "the legal notice is in the public-pages list (every public scan)");
  console.log("  ✓ 3. the footer line + link on the home, a landing and the legal notice, fr / en / he");
  console.log("  ✓ 4. /<locale>/legal fr / en / he: the sentence, contact only when shown, hosting fr / en verbatim, none in he");

  // ── 5. vox's notice states the same sentence ─────────────────────────────
  for (const l of ["fr", "en"] as const) {
    const text = voxLegalStrings(VOX_LEGAL.legal[l]!);
    assert.ok(text.includes(messages(l).Footer.publisher), `vox ${l}: the approved sentence, as a paragraph of its own`);
    assert.ok(!text.some((s) => /Directeur de la publication|Publication director|en cours de constitution|being incorporated/.test(s)), `vox ${l}: no director line, no « being incorporated »`);
    assert.ok(text.includes(SITE_HOSTING[l]!), `vox ${l}: the same hosting sentence`);
  }
  console.log("  ✓ 5. vox's « Mentions légales » fr / en: the same sentence, no director line, same hosting sentence");

  // ── 6. The matcher's hosting exception is exact ──────────────────────────
  const fr = SITE_HOSTING.fr!;
  const en = SITE_HOSTING.en!;
  assert.ok(fr.includes(ALLOWED_HOSTING_PHRASES[0]) && en.includes(ALLOWED_HOSTING_PHRASES[1]), "each allowed phrase sits inside its hosting sentence");
  for (const s of [fr, en, esc(fr), esc(en), JSON.stringify(fr), JSON.stringify(en)]) assert.equal(hits(`<p>${s}</p>`).size, 0, `the hosting sentence passes: ${s.slice(0, 40)}`);
  assert.ok(hits(`<p>${fr}</p><p>Hébergé chez Railway.</p>`).has("railway"), "mutant: the word outside the phrase is still a hit");
  assert.ok(hits("<p>are hosted by Railway Inc</p>").has("railway"), "mutant: a near-miss phrase is still a hit");
  console.log("  ✓ 6. the hosting exception: the exact phrases only, the word elsewhere still a hit");
  console.log("\nlegal-publisher: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
