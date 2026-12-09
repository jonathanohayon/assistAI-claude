#!/usr/bin/env node
// Proof that people read plain words, on the RENDERED pages, in fr/en/he
// (rules in tenant-words-match.mjs):
//   1. public pages (home, landings, login, signup…; signed out): no
//      "Persona", "CRM", "Sheet" (outside the product name "Google Sheets")
//      or latency jargon ("Latence vocale"). Internal-words audit section D.
//   2. tenant pages (signed in as the mock tenant): no "Persona", "PSTN",
//      "CRM", "Sheet", "Live Test"/"LiveTest", "OAuth", "token" or "tenant".
//      Audit sections A and B.
// Same harness as check-tenant-bundle.mjs: a PRODUCTION build backed by a
// throwaway database with a mock tenant — never production.
//
//   node scripts/check-tenant-words.mjs http://localhost:3997 tenant@example.test <password>
//   node scripts/check-tenant-words.mjs --canary-only
//
// What it scans: the server HTML's visible text (text nodes + title,
// aria-label, placeholder, alt, value), not scripts: the RSC payload carries
// every client namespace's messages, admin-only ones included, which a
// tenant never sees. Developer-mode and admin-only areas are not rendered
// for the mock tenant (developer mode off, role "user"), so they are out of
// the scan by construction. Exit 1 on any match. No JS chunk is scanned
// (that is check-tenant-bundle.mjs): the last line counts pages only.
//
// Not scanned: e-mail addresses (the tenant's own data:
// tenant@example.test). The plan cards' feature lines (Plans.*) are scanned
// on both sides: they are shared by the public pricing and /dashboard/billing.
//
// Presence control (VP rule: a test that asserts an ABSENCE first proves its
// sensor sees a PRESENCE): before the real scan, a throwaway local server
// serves two canary pages carrying CANARY_WORDS, one scanned with the tenant
// rules and one with the public rules, through the same fetch + visible text
// + match path (scanPage). If either word is not reported, the check FAILS
// without scanning.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { publicWordRules, visibleText, wordHits } from "./tenant-words-match.mjs";
import { PUBLIC_PATHS } from "./public-paths.mjs";

// NextAuth basePath (auth.ts).
const AUTH = "/api/admin/auth";
// The public pages: scripts/public-paths.mjs (one list for every public scan).
// The tenant pages of check-tenant-bundle.mjs, plus onboarding.
// The left menu's pages first; the old URLs after them (they redirect: a 307
// is skipped, the page it lands on is checked under its own path).
const TENANT_PATHS = [
  "/dashboard/reception",
  "/dashboard/reception/forwarding",
  "/dashboard/sales",
  "/dashboard/agent",
  "/dashboard/agent/help",
  "/dashboard/my-agent",
  "/dashboard/calls",
  "/dashboard/clients",
  "/dashboard",
  "/dashboard/settings",
  "/dashboard/billing",
  "/dashboard/calendar",
  "/dashboard/contacts",
  "/dashboard/crm",
  "/dashboard/logs",
  "/dashboard/forwarding",
  "/dashboard/campaigns",
  "/onboarding",
];
const LOCALES = ["fr", "en", "he"];

// The canary's planted words, one per rule set: "PSTN" is a tenant rule only
// and "Latence" a public (fr) rule only (tenant-words-match.mjs), so a scan
// wired to the wrong rule set misses its word. Planted in a visible text node.
export const CANARY_WORDS = { tenant: "PSTN", public: "Latence" };
export const CANARY_PAGES = { tenant: "/fr/canary-tenant", public: "/fr/canary-public" };
// Plain copy around the word: scanPage fails a page under 200 visible chars.
const CANARY_FILLER =
  "Cette page sert de témoin au contrôle des mots internes. Elle est servie en local, le temps du contrôle, puis fermée. " +
  "Le mot planté ci-dessous doit être signalé, sinon le contrôle ne voit rien et son silence ne prouve rien.";

/** A fetch client bound to one base URL, with its own cookie jar. */
export function createClient(base) {
  let cookie = "";
  const remember = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const kv = c.split(";")[0];
      const name = kv.split("=")[0];
      cookie = [...cookie.split("; ").filter((x) => x && !x.startsWith(`${name}=`)), kv].join("; ");
    }
  };
  async function get(path, opts = {}) {
    const res = await fetch(new URL(path, base), { redirect: "manual", ...opts, headers: { cookie, ...(opts.headers ?? {}) } });
    remember(res);
    return res;
  }
  return { get, cookie: () => cookie, clear: () => void (cookie = "") };
}

/**
 * Scans one page. Returns null when it was not reachable (not 200), else
 * { failed, hits }. `match` is wordHits; a parameter so the unit test can
 * blind the sensor.
 */
export async function scanPage(client, page, rulesFor, { match = wordHits, log = console.log } = {}) {
  const res = await client.get(page);
  if (res.status !== 200) {
    log(`${page}: HTTP ${res.status} (not reachable, skipped)`);
    return null;
  }
  const text = visibleText(await res.text());
  const locale = page.split("/")[1];
  let failed = false;
  // A near-empty page (a loading shell) would pass without proving anything.
  if (text.trim().length < 200) {
    failed = true;
    log(`  ✗ ${page}: only ${text.trim().length} chars of visible text: nothing to scan`);
  }
  const h = match(text, locale, rulesFor(locale));
  log(`${page}: ${text.length} chars of visible text${h.size ? "" : ", clean"}`);
  for (const [word, ctx] of h) {
    failed = true;
    for (const c of ctx) log(`  ✗ "${word}" …${c}…`);
  }
  return { failed, hits: h };
}

/**
 * The presence control: serves the two canary pages on 127.0.0.1 (port chosen
 * by the OS), scans them with scanPage (tenant rules, public rules), and says
 * whether CANARY_WORDS were reported. The server is always closed.
 */
export async function runCanary({ match = wordHits, words = CANARY_WORDS } = {}) {
  const body = (word) => `<!doctype html><html><body><main><p>${CANARY_FILLER}</p><p>Témoin : ${word}.</p></main></body></html>`;
  const server = createServer((req, res) => {
    const word = req.url === CANARY_PAGES.tenant ? words.tenant : req.url === CANARY_PAGES.public ? words.public : null;
    if (word === null) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(body(word));
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve(undefined));
    });
    const address = server.address();
    const port = address && typeof address === "object" ? address.port : 0;
    const client = createClient(`http://127.0.0.1:${port}`);
    const quiet = { match, log: () => {} };
    const t = await scanPage(client, CANARY_PAGES.tenant, () => undefined, quiet);
    const p = await scanPage(client, CANARY_PAGES.public, publicWordRules, quiet);
    const tenantSeen = !!t && t.hits.has(CANARY_WORDS.tenant);
    const publicSeen = !!p && p.hits.has(CANARY_WORDS.public);
    return { seen: tenantSeen && publicSeen, tenantSeen, publicSeen };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }
}

const canaryLine = (c) =>
  `canary: tenant "${CANARY_WORDS.tenant}" ${c.tenantSeen ? "SEEN" : "MISSED"}, public "${CANARY_WORDS.public}" ${c.publicSeen ? "SEEN" : "MISSED"}`;

/** The command; returns the exit code. */
export async function main(argv, { canary = runCanary } = {}) {
  const c = await canary();
  console.log(canaryLine(c));
  if (!c.seen) {
    console.log("FAIL: the canary words were not reported by the check's own fetch + match path (0 pages scanned)");
    return 1;
  }
  if (argv[0] === "--canary-only") {
    console.log("PASS: canary seen (canary only: 0 pages scanned)");
    return 0;
  }

  const [base, email, password] = argv;
  if (!base || !email || !password) {
    console.error("usage: check-tenant-words.mjs <baseUrl> <tenantEmail> <password> | --canary-only");
    return 2;
  }
  const client = createClient(base);
  let failed = false;

  // 1. Public pages, signed out (no cookie yet).
  let publicScanned = 0;
  for (const locale of LOCALES) {
    for (const p of PUBLIC_PATHS) {
      const r = await scanPage(client, `/${locale}${p}`, publicWordRules);
      if (!r) continue;
      publicScanned++;
      if (r.failed) failed = true;
    }
  }

  // 2. Sign in (NextAuth credentials), then the tenant pages.
  {
    client.clear();
    const csrf = await (await client.get(`${AUTH}/csrf`)).json();
    const res = await client.get(`${AUTH}/callback/credentials`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrfToken: csrf.csrfToken, email, password, json: "true" }),
    });
    if (!/session-token=/.test(client.cookie())) {
      console.error(`sign-in failed (HTTP ${res.status})`);
      return 2;
    }
  }
  let tenantScanned = 0;
  for (const locale of LOCALES) {
    for (const p of TENANT_PATHS) {
      const r = await scanPage(client, `/${locale}${p}`, () => undefined);
      if (!r) continue;
      tenantScanned++;
      if (r.failed) failed = true;
    }
  }

  const counts = `${tenantScanned + publicScanned} pages scanned: ${tenantScanned} tenant, ${publicScanned} public; visible text only, no chunks`;
  if (publicScanned === 0 || tenantScanned === 0) {
    console.log(`FAIL: no ${publicScanned === 0 ? "public" : "tenant"} page was reachable (canary seen; ${counts})`);
    return 1;
  }
  console.log(
    failed
      ? `FAIL: internal words on a rendered page (canary seen; ${counts})`
      : `PASS: 0 internal words on ${tenantScanned} tenant pages and ${publicScanned} public pages (canary seen; ${counts})`,
  );
  return failed ? 1 : 0;
}

// Run only as a command; imported (the unit test), it only exports.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.log(`FAIL: ${e?.message ?? e}`);
      process.exit(1);
    },
  );
}
