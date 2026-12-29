// The 12 sign-up e-mails (the 9 the VP read before #536, and leads'), rendered by the REAL
// lib/email.ts functions over scripts/tests/lib/email-render-harness.ts
// (Resend faked: nothing is sent; next-intl over messages/*.json), with MOCK
// env only: example hosts / senders, mock addresses, the mock code 123456.
// Used by scripts/render-signup-emails.ts (writes them for reading) and by
// scripts/tests/signup-email-brand-isolation.test.ts (checks them).
// The caller imports email-render-harness FIRST.
import { sentEmails, type SentEmail } from "./email-fake-resend";

import type { Site } from "../../../lib/sites";

/** Mock hosts: every site on its own. */
export const MOCK_HOSTS = { reception: "app.example.test", vox: "vox.example.test", leads: "leads.example.test" } as const;
export const MOCK_ENV: Record<string, string> = {
  SITE_HOSTS: `reception=${MOCK_HOSTS.reception};leads=${MOCK_HOSTS.leads};vox=${MOCK_HOSTS.vox}`,
  EMAIL_FROM: "Tamara <noreply@app.example.test>",
  EMAIL_FROM_VOX: "Vox Tamara <noreply@vox.example.test>",
  EMAIL_FROM_LEADS: "Tamara <noreply@leads.example.test>",
};
/** The sender of each site's e-mails: with the links, what tells reception and leads apart (one brand). */
export const MOCK_SENDERS: Readonly<Record<Site, string>> = {
  reception: MOCK_ENV.EMAIL_FROM,
  vox: MOCK_ENV.EMAIL_FROM_VOX,
  leads: MOCK_ENV.EMAIL_FROM_LEADS,
};
export const MOCK_CODE = "123456";

export type RenderKind = "code" | "owner-notice" | "owner-notice-google";
export interface Render {
  name: string;
  kind: RenderKind;
  site: Site;
  locale: "fr" | "he";
  mail: SentEmail;
}

export const CASES: ReadonlyArray<{ kind: RenderKind; site: Site; locale: "fr" | "he" }> = (
  ["code", "owner-notice", "owner-notice-google"] as const
).flatMap((kind) => [
  { kind, site: "reception" as Site, locale: "fr" as const },
  { kind, site: "vox" as Site, locale: "fr" as const },
  { kind, site: "reception" as Site, locale: "he" as const },
  { kind, site: "leads" as Site, locale: "fr" as const },
]);

/** Applies MOCK_ENV (and removes any other site / sender variable). */
export function applyMockEnv(): void {
  for (const k of ["SITE_HOSTS", "EMAIL_FROM", "EMAIL_FROM_VOX", "EMAIL_FROM_LEADS", "AUTH_URL", "NEXTAUTH_URL", "APP_URL", "SITES_LIVE"]) delete process.env[k];
  Object.assign(process.env, MOCK_ENV);
}

/** Renders the 12 e-mails (lib/email.ts loaded lazily, after the harness). */
export async function renderSignupEmails(): Promise<Render[]> {
  applyMockEnv();
  const se = await import("../../../lib/site-email");
  se.siteEmailDeps.alert = async () => true;
  se.siteEmailDeps.log = () => {};
  const e = await import("../../../lib/email");
  const out: Render[] = [];
  for (const c of CASES) {
    sentEmails.length = 0;
    const to = `owner-${c.site}-${c.locale}@example.com`;
    const r =
      c.kind === "code"
        ? await e.sendVerificationEmail(to, MOCK_CODE, c.locale, c.site)
        : await e.sendSignupAttemptEmail(to, c.locale, c.site, c.kind === "owner-notice-google");
    if (!r.ok || sentEmails.length !== 1) throw new Error(`render ${c.kind} ${c.site} ${c.locale}: ${JSON.stringify(r)}`);
    out.push({ ...c, name: `${c.kind}.${c.site}.${c.locale}`, mail: sentEmails[0] });
  }
  return out;
}

/** Every URL in an e-mail: each href / src, and every bare http(s) URL in html and text. */
export function urlsOf(mail: SentEmail): string[] {
  const urls = new Set<string>();
  for (const m of mail.html.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)) urls.add(m[1]);
  for (const m of `${mail.html}\n${mail.text}`.matchAll(/https?:\/\/[^\s"'<>)]+/gi)) urls.add(m[0]);
  return [...urls];
}

/**
 * The isolation problems of one render (empty = clean):
 *   - it names a brand of ANOTHER site (siteBrand), anywhere in subject /
 *     html / text (a brand that contains the own one, like "Vox Tamara" for
 *     reception, is looked for in the raw text; any other after the own
 *     brand's occurrences are removed, so "Tamara" inside "Vox Tamara" does
 *     not count for vox; reception and leads share one brand, which tells
 *     nothing between them: the next three do);
 *   - it is not sent from its own site's sender;
 *   - it names another site's host, in a link or not;
 *   - a link whose host is not its own site's host (relative links and
 *     mailto: refused too: an e-mail link must be absolute on its site).
 */
export function isolationProblems(r: Render, brands: Readonly<Record<Site, string>>, hosts: Readonly<Record<Site, string>>, senders: Readonly<Record<Site, string>>): string[] {
  const problems: string[] = [];
  const own = brands[r.site];
  const all = `${r.mail.subject}\n${r.mail.html}\n${r.mail.text}`;
  const withoutOwn = all.split(own).join(" ");
  for (const [site, brand] of Object.entries(brands) as [Site, string][]) {
    if (site === r.site || brand === own) continue;
    const hay = brand.includes(own) ? all : withoutOwn;
    if (hay.includes(brand)) problems.push(`${r.name}: names ${site}'s brand "${brand}"`);
  }
  if (r.mail.from !== senders[r.site]) problems.push(`${r.name}: sent from ${r.mail.from}, not ${senders[r.site]}`);
  for (const [site, host] of Object.entries(hosts) as [Site, string][]) {
    if (site !== r.site && all.includes(host)) problems.push(`${r.name}: names ${site}'s host ${host}`);
  }
  if (!all.includes(own)) problems.push(`${r.name}: does not name its own brand "${own}"`);
  for (const u of urlsOf(r.mail)) {
    let host = "";
    try {
      host = new URL(u).host;
    } catch {
      problems.push(`${r.name}: a link that is not an absolute URL: ${u}`);
      continue;
    }
    if (host !== hosts[r.site]) problems.push(`${r.name}: a link to ${host}, not ${hosts[r.site]}: ${u}`);
  }
  return problems;
}

/** The page file a same-site path is served by (reception / leads: app/[locale]/…; vox: app/vox-site/[locale]/…). */
export function pageFileOf(site: Site, path: string): string {
  const rest = path.replace(/^\/[a-z]{2}(?=\/|$)/, "");
  return site === "vox" ? `app/vox-site/[locale]${rest}/page.tsx` : `app/[locale]${rest}/page.tsx`;
}

/**
 * The reset-link problems of an owner notice (empty = clean): its "forgot
 * password" link must be the site's REQUEST page — path === `forgotPath`
 * (sign-in-path.ts forgotPasswordPath), a page that exists in the tree and
 * reads no token — and never a reset (token) page. A Google-only notice has
 * no reset link at all.
 */
export function resetLinkProblems(
  r: Render,
  expect: { forgotPath: string; signInPath: string; resetPaths: readonly string[]; read: (file: string) => string | null },
): string[] {
  if (r.kind === "code") return [];
  const problems: string[] = [];
  const paths = urlsOf(r.mail).map((u) => new URL(u).pathname);
  for (const p of paths) if (expect.resetPaths.includes(p)) problems.push(`${r.name}: links the TOKEN page ${p}`);
  const others = [...new Set(paths.filter((p) => p !== expect.signInPath))];
  if (r.kind === "owner-notice-google") {
    if (others.length) problems.push(`${r.name}: a Google-only notice has a reset link: ${others.join(", ")}`);
    return problems;
  }
  if (others.length !== 1 || others[0] !== expect.forgotPath) {
    problems.push(`${r.name}: the reset link is ${others.join(", ") || "missing"}, not ${expect.forgotPath}`);
    return problems;
  }
  const file = pageFileOf(r.site, expect.forgotPath);
  const src = expect.read(file);
  if (src === null) problems.push(`${r.name}: no page at ${file}`);
  else if (/#token|location\.hash|\bfragment\b/i.test(src)) problems.push(`${r.name}: ${file} reads a token`);
  return problems;
}
