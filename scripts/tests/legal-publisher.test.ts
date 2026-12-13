// The publisher's legal mention (10/12, approved wording; Meta's business
// verification needs the legal name on aitamara.com):
//   1. the sentences in messages are byte-for-byte the approved ones, pinned
//      by SHA-256 so this file carries no name: Footer.publisher (fr / en /
//      he) and LegalNotice.controller (fr / en on vox's privacy page; he kept for
//      parity, shown nowhere); the legal-notice labels are approved;
//   2. no number slipped into these strings (no digit at all; no run of 6+);
//   3. the public footer renders the line and the legal-notice link on every
//      public locale (the home, a landing's footer variant, the legal page);
//   4. the legal notice /<locale>/legal exists for fr / en / he: the sentence,
//      the contact ONLY when the site shows one (the support WhatsApp), and
//      NO hosting paragraph in any locale (VP: no supplier name on a public
//      page, no exception); it is in the public-pages list; the bundle
//      matcher sees the host's name planted on it (no allow-list);
//   5. vox's « Mentions légales » states the same publisher sentence and its
//      privacy page the controller sentence (fr / en); no director line;
//   6. no « en cours de constitution » / being formed / in formation / being
//      incorporated / בהקמה / בתהליך הקמה / בייסוד left in either site's
//      source (app, components, content, lib, messages), except the
//      allow-list below (each entry with its reason).
// Mock data only, no DB. Run with:  npx tsx scripts/tests/legal-publisher.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ComponentType, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { Footer } from "../../components/marketing/Footer";
import { LEGAL_NOTICE_PATH } from "../../components/marketing/legal-path";
import { splitPublisherName } from "../../components/marketing/PublisherSentence";
import { VOX_LEGAL, VOX_LEGAL_PAGES, voxLegalStrings } from "../../content/vox-legal";
import { SITE_HEADER } from "../../lib/site-from-headers";
import { PUBLIC_PATHS } from "../public-paths.mjs";
import { hits } from "../tenant-bundle-match.mjs";
import { setRequestHeaders } from "./lib/site-render-harness";

const ROOT = join(__dirname, "..", "..");
const LOCALES = ["fr", "en", "he"] as const;
type L = (typeof LOCALES)[number];
type Messages = {
  Footer: { publisher: string; links: { legal: string } };
  LegalNotice: { publisherHeading: string; contactHeading: string; controller?: string };
  Support: { waLabel: string };
};
const messages = (l: L) => JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8")) as Messages;
const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
const withRouter = (node: ReactNode) => h(AppRouterContext.Provider, { value: ROUTER }, node);
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;
const MOCK_PHONE = "15550000000";

// ── 1. The approved wording, byte for byte ─────────────────────────────────
const PUBLISHER_SHA256: Record<L, string> = {
  fr: "de989276c7b2465130c76c9945ee7fbde1c4ff1519a6b86e110d8a692a8a6da9",
  en: "937f2230433be296165c0ebd10d5fa562905fb90d7ad5aa613dc693ac9ecf17f",
  he: "97fda58ab3ca70dd9ad1fff63f8dae11788f1908167842aaa15edce638fbbc6f",
};
// he: the approved Hebrew sentence is kept for message-shape parity (the messages
// type needs the key in every locale) and shown nowhere: no Hebrew privacy text exists.
const CONTROLLER_SHA256: Record<L, string> = {
  fr: "59036485ce9a34d80c0549e7355271b4f6c93047fe3183683433df5fed30ef6e",
  en: "1fadb4cd2ef24a3d018a47ef46e37928675d0c431a0ef154c4642a611a46e522",
  he: "9eafa3fd1321d5cd3b144ea04c2b3bca8e5d96be7cc235bb4ded2cdfed995d38",
};
const LABEL: Record<L, string> = { fr: "Mentions légales", en: "Legal notice", he: "מידע משפטי" };
for (const l of LOCALES) {
  const m = messages(l);
  assert.equal(sha256(m.Footer.publisher), PUBLISHER_SHA256[l], `${l}: Footer.publisher is the approved sentence, byte for byte`);
  assert.equal(m.Footer.links.legal, LABEL[l], `${l}: the legal-notice label`);
  assert.ok(m.Footer.publisher.includes("Tamara"), `${l}: « Tamara » in Latin`);
  assert.equal(sha256(m.LegalNotice.controller ?? ""), CONTROLLER_SHA256[l], `${l}: LegalNotice.controller is the approved sentence, byte for byte`);
  // No hosting heading: aitamara.com has no hosting paragraph.
  assert.deepEqual(Object.keys(m.LegalNotice).filter((k) => k !== "controller").sort(), ["contactHeading", "publisherHeading"], `${l}: LegalNotice holds the two headings only`);
}
assert.notEqual(sha256(`${messages("fr").Footer.publisher} `), PUBLISHER_SHA256.fr, "mutant: a trailing space changes the hash");
console.log("  ✓ 1. Footer.publisher fr / en / he and LegalNotice.controller fr / en = the approved sentences (SHA-256); labels approved");

// ── 2. No number slipped in ────────────────────────────────────────────────
{
  const strings = LOCALES.flatMap((l) => {
    const m = messages(l);
    return [m.Footer.publisher, m.Footer.links.legal, ...Object.values(m.LegalNotice)];
  });
  const offenders = (list: string[]) => list.filter((s) => /\d/.test(s) || /\d{6,}/.test(s.replace(/[\s.\-/]/g, "")));
  assert.deepEqual(offenders(strings), [], "no digit in the publisher / controller / legal-notice strings");
  assert.equal(offenders(["Tamara (RCS 000 000 000)"]).length, 1, "mutant: a company number is caught");
}
console.log("  ✓ 2. no digit (so no 6+ run) in the publisher, controller, labels or headings");

// ── 6. No "being formed" wording left (static scan) ────────────────────────
// Allow-list: the internal config status value "in_formation" (lib/vox-legal-config.ts
// VoxPublisherStatus, its readers in content/vox-legal.ts): an identifier, never rendered
// (the texts it selects state the approved sentences). Only that exact token is spared.
const FORMING = /en cours de constitution|being formed|in[ _]formation|being incorporated|בהקמה|בתהליך הקמה|בייסוד/i;
const ALLOWED_TOKEN = { token: /\bin_formation\b/g, reason: "internal status identifier (VoxPublisherStatus), never rendered" };
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|mjs|json)$/.test(name)) out.push(p);
  }
  return out;
}
const formingHits = (files: { file: string; src: string }[]) =>
  files.flatMap(({ file, src }) =>
    src.split("\n").flatMap((line, i) => (FORMING.test(line.replace(ALLOWED_TOKEN.token, "")) ? [`${file}:${i + 1}  ${line.trim().slice(0, 100)}`] : [])),
  );
{
  const files = ["app", "components", "content", "lib", "messages"].flatMap((d) => walk(join(ROOT, d))).map((f) => ({ file: relative(ROOT, f), src: readFileSync(f, "utf8") }));
  assert.ok(files.some((f) => f.file === "content/vox-legal.ts") && files.some((f) => f.file === "messages/he.json"), "the scan reads both sites' sources");
  assert.deepEqual(formingHits(files), [], `no "being formed" wording left (allowed: ${ALLOWED_TOKEN.reason})`);
  // Presence: each wording planted is caught; the identifier alone is not.
  for (const planted of ["société en cours de constitution", "a company being incorporated", "being formed", "in formation", "חברה בהקמה", "בתהליך הקמה", "בייסוד"])
    assert.equal(formingHits([{ file: "planted.ts", src: `const s = "${planted}";` }]).length, 1, `mutant caught: ${planted}`);
  assert.equal(formingHits([{ file: "planted.ts", src: 'status: "in_formation",' }]).length, 0, "the identifier alone is allowed");
  // And the rendered vox texts carry none of it.
  for (const p of VOX_LEGAL_PAGES)
    for (const l of ["fr", "en"] as const) assert.doesNotMatch(voxLegalStrings(VOX_LEGAL[p][l]!).join("\n"), FORMING, `vox ${p} ${l}: no "being formed" wording`);
}
console.log("  ✓ 6. no « en cours de constitution » / being formed / in formation / being incorporated / בהקמה wording in either site (identifier in_formation allowed)");

// ── 3 + 4. The footer and the legal notice, rendered ───────────────────────

// The name splitter: in every locale it finds ONE Latin "Name (Trade name)" run, and the three parts
// rebuild the approved sentence exactly; no Hebrew inside the name; a sentence without it → null.
for (const l of LOCALES) {
  const sentence = messages(l).Footer.publisher;
  const parts = splitPublisherName(sentence);
  assert.ok(parts, `${l}: the publisher name is found`);
  assert.equal(parts.join(""), sentence, `${l}: before + name + after = the approved sentence`);
  assert.ok(/^[A-Za-z]/.test(parts[1]) && parts[1].endsWith(")") && !/[\u0590-\u05FF]/.test(parts[1]), `${l}: the name is one Latin run ending in its trade name: ${parts[1]}`);
}
assert.equal(splitPublisherName("Tamara est édité par une société."), null, "no Latin « Name (Trade) » run → null (rendered as plain text)");
console.log("  ✓ the publisher name is split out as one Latin run in fr / en / he; the parts rebuild the sentence");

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
  // The rendered sentence = the approved message (tags stripped), and the Latin
  // name sits in ONE <bdi dir="ltr"> kept on one line from 340 px (VP 13/12).
  const publisherOk = (html: string, re: RegExp, sentence: string, where: string) => {
    const inner = re.exec(html)?.[1];
    assert.ok(inner !== undefined, `${where}: element present`);
    const text = inner.replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
    assert.equal(text, sentence, `${where}: the rendered text is the approved sentence, byte for byte`);
    const parts = splitPublisherName(sentence);
    assert.ok(parts, `${where}: the Latin name is found in the sentence`);
    assert.ok(inner.includes(`<bdi dir="ltr" class="min-[340px]:whitespace-nowrap" data-publisher-name="true">${esc(parts[1])}</bdi>`), `${where}: the name is ONE <bdi dir="ltr">, nowrap from 340 px`);
  };
  const footerOk = (html: string, l: L, where: string) => {
    const m = messages(l);
    publisherOk(html, /<p data-footer-publisher="true">([\s\S]*?)<\/p>/, m.Footer.publisher, `${where}: the publisher line in the footer`);
    assert.ok(html.includes(`href="/${l}${LEGAL_NOTICE_PATH}"`), `${where}: the footer links /${l}${LEGAL_NOTICE_PATH}`);
    assert.ok(html.includes(`>${esc(m.Footer.links.legal)}</a>`), `${where}: the link reads « ${m.Footer.links.legal} »`);
  };

  const saved = process.env.SUPPORT_WHATSAPP;
  let legalFr = "";
  try {
    for (const l of LOCALES) {
      const m = messages(l);
      footerOk(await inLayout(l, (await Home({ params: Promise.resolve({ locale: l }) })) as ReactElement), l, `${l} /`);
      footerOk(renderToStaticMarkup(withRouter(h(Intl, { locale: l, messages: m, timeZone: "UTC" }, h(Footer, { anchorBase: "/", tagline: "mock line" })))), l, `${l} landing footer`);

      // No support number set: the publisher only; no contact, no hosting.
      delete process.env.SUPPORT_WHATSAPP;
      delete process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP;
      const bare = await inLayout(l, (await Legal({ params: Promise.resolve({ locale: l }) })) as ReactElement);
      if (l === "fr") legalFr = bare;
      assert.ok(bare.includes(`>${esc(m.Footer.links.legal)}</h1>`), `${l} legal: h1 « ${m.Footer.links.legal} »`);
      publisherOk(bare, /<p class="mt-2 text-sm leading-relaxed text-\[#334155\]" data-legal-publisher="true">([\s\S]*?)<\/p>/, m.Footer.publisher, `${l} legal: the publisher sentence`);
      assert.ok(!bare.includes("data-legal-contact"), `${l} legal: no contact while the site shows none`);
      assert.ok(!/data-legal-hosting|Hébergement|>Hosting<|אחסון/.test(bare), `${l} legal: no hosting paragraph or heading`);
      assert.equal(hits(bare).size, 0, `${l} legal: no supplier name on the page (${[...hits(bare).keys()].join(", ")})`);
      footerOk(bare, l, `${l} legal`);

      // With the support WhatsApp set: the one contact, the site's own link and label.
      process.env.SUPPORT_WHATSAPP = MOCK_PHONE;
      const withContact = await inLayout(l, (await Legal({ params: Promise.resolve({ locale: l }) })) as ReactElement);
      const links = [...withContact.matchAll(/<a [^>]*href="([^"]*)"[^>]*data-legal-contact="true"[^>]*>([^<]*)<\/a>/g)].map((x) => [x[1].replace(/&amp;/g, "&"), x[2]]);
      assert.equal(links.length, 1, `${l} legal: one contact link`);
      assert.ok(links[0][0].startsWith(`https://wa.me/${MOCK_PHONE}?text=`), `${l} legal: the support WhatsApp`);
      assert.equal(links[0][1], esc(m.Support.waLabel), `${l} legal: its label is the site's own`);
      assert.doesNotMatch(withContact.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ""), /mailto:|tel:/, `${l} legal: no e-mail or phone link`);

      const meta = await legalMetadata({ params: Promise.resolve({ locale: l }) });
      assert.equal(meta.title, m.Footer.links.legal, `${l} legal: the title`);
    }
  } finally {
    if (saved === undefined) delete process.env.SUPPORT_WHATSAPP;
    else process.env.SUPPORT_WHATSAPP = saved;
  }
  // The matcher has NO exception: the host's name planted on /fr/legal is a hit (the hosting sentence of vox included).
  const voxHostingFr = voxLegalStrings(VOX_LEGAL.legal.fr!).find((s) => /Railway/.test(s));
  assert.ok(voxHostingFr, "vox keeps its own hosting sentence");
  for (const planted of [`<p>${esc(voxHostingFr!)}</p>`, "<p>Hébergé par Railway.</p>"]) {
    const mutant = legalFr.replace("</main>", `${planted}</main>`);
    assert.ok(hits(mutant).has("railway"), `mutant caught on /fr/legal: ${planted.slice(0, 50)}`);
  }
  assert.ok((PUBLIC_PATHS as readonly string[]).includes(LEGAL_NOTICE_PATH), "the legal notice is in the public-pages list (every public scan)");
  console.log("  ✓ 3. the footer line + link on the home, a landing and the legal notice, fr / en / he");
  console.log("  ✓ 4. /<locale>/legal fr / en / he: the sentence, contact only when shown, no hosting; the host's name planted on it is a hit");

  // ── 5. vox's notice and privacy page ─────────────────────────────────────
  for (const l of ["fr", "en"] as const) {
    const legal = voxLegalStrings(VOX_LEGAL.legal[l]!);
    assert.ok(legal.includes(messages(l).Footer.publisher), `vox ${l}: the approved publisher sentence, as a paragraph of its own`);
    assert.ok(!legal.some((s) => /Directeur de la publication|Publication director/.test(s)), `vox ${l}: no director line`);
    const privacy = voxLegalStrings(VOX_LEGAL.privacy[l]!);
    assert.ok(privacy.some((s) => s.startsWith(`${messages(l).LegalNotice.controller} `)), `vox ${l} privacy: the paragraph starts with the approved controller sentence`);
  }
  console.log("  ✓ 5. vox fr / en: the publisher sentence on the legal notice, the controller sentence on the privacy page, no director line");
  console.log("\nlegal-publisher: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
