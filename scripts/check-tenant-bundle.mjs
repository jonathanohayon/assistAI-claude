#!/usr/bin/env node
// Proof that a TENANT's browser never receives supplier names (Voice brick
// rule) nor the technical names of the agent's tools (Tools brick rule;
// list in tenant-bundle-match.mjs). Run against a PRODUCTION build (`next build && next start`) backed
// by a throwaway database with a mock tenant — never against production.
//
//   node scripts/check-tenant-bundle.mjs http://localhost:3997 tenant@example.test <password>
//   node scripts/check-tenant-bundle.mjs --canary-only
//
// For each tenant page: fetch the HTML (signed in as the tenant), collect
// every /_next/static JS chunk the page loads (script tags + chunk paths in
// the HTML/RSC payload), fetch them, then follow chunk paths found inside
// those chunks (dynamic imports) and report them SEPARATELY: those are only
// downloaded on demand (e.g. admin-only code) and say which ones contain a
// match. Exit 1 if the page or any statically loaded chunk matches.
//
// Presence control (VP rule: a test that asserts an ABSENCE first proves its
// sensor sees a PRESENCE): before the real scan, a throwaway local server
// serves a canary page and a canary chunk carrying CANARY_WORDS, and they go
// through the same fetch + chunk + match path (scanPage). If the matcher does
// not report both, the check FAILS without scanning. The last line also
// counts the pages and chunks scanned: a PASS on nothing is a FAIL.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { hits } from "./tenant-bundle-match.mjs";

// NextAuth basePath (auth.ts).
const AUTH = "/api/admin/auth";
// Every tenant page under /dashboard, in the three languages.
// The left menu's pages first; the old URLs after them (they redirect, so a
// 307 is reported as skipped, not checked twice).
const TENANT_PATHS = ["/dashboard/reception", "/dashboard/reception/forwarding", "/dashboard/sales", "/dashboard/agent", "/dashboard/agent/help", "/dashboard/my-agent", "/dashboard/calls", "/dashboard/clients", "/dashboard/settings", "/dashboard/billing", "/dashboard", "/dashboard/calendar", "/dashboard/contacts", "/dashboard/crm", "/dashboard/logs", "/dashboard/forwarding", "/dashboard/campaigns"];
const PAGES = ["fr", "en", "he"].flatMap((l) => TENANT_PATHS.map((p) => `/${l}${p}`));

// The canary's planted words: two entries of tenant-bundle-match.mjs
// SUPPLIERS, one per place the check reads (page HTML, loaded chunk), so a
// sensor blind to either place is caught on its own. Distinct words, so the
// chunk's word can never be "seen" through the page's.
export const CANARY_WORDS = { html: "twilio", chunk: "livekit" };
// A path chunkPaths() recognises, like a real Next chunk.
export const CANARY_CHUNK = "/_next/static/chunks/canary.js";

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
  return { get, cookie: () => cookie };
}

export const chunkPaths = (text) => new Set([...text.matchAll(/\/_next\/static\/[A-Za-z0-9_\-./~]+?\.js/g)].map((m) => m[0]));

/**
 * One page through the check: its HTML, every chunk it loads, the chunks those
 * load on demand. Logs as the check always did; returns null when the page is
 * not 200, else what it saw. `cache` (path -> code) is shared across pages.
 */
export async function scanPage(client, page, { match = hits, cache = new Map(), log = console.log } = {}) {
  const chunk = async (path) => {
    if (!cache.has(path)) cache.set(path, await (await client.get(path)).text());
    return cache.get(path);
  };
  const show = (label, h) => {
    for (const [word, ctx] of h) log(`  ✗ ${label}: "${word}" e.g. …${ctx[0]}…`);
  };
  const res = await client.get(page);
  if (res.status !== 200) {
    log(`${page}: HTTP ${res.status} (not a tenant page here, skipped)`);
    return null;
  }
  const html = await res.text();
  const loaded = chunkPaths(html);
  log(`${page}: HTML ${html.length} B, ${loaded.size} chunks loaded with the page`);
  const pageHits = match(html);
  show(`${page} HTML`, pageHits);
  let failed = pageHits.size > 0;

  const chunkHits = new Map();
  const onDemand = new Set();
  for (const p of loaded) {
    const code = await chunk(p);
    const h = match(code);
    chunkHits.set(p, h);
    show(p, h);
    if (h.size) failed = true;
    for (const q of chunkPaths(code)) if (!loaded.has(q)) onDemand.add(q);
  }
  // Chunks only fetched on demand (dynamic import): reported, not a failure
  // by themselves — the question is which ones a tenant could ever trigger.
  for (const q of onDemand) {
    const h = match(await chunk(q));
    if (h.size) log(`  · on demand ${q}: ${[...h.keys()].join(", ")}`);
  }
  return { failed, pageHits, chunkHits, loaded };
}

/**
 * The presence control: serves a canary page + chunk on 127.0.0.1 (port chosen
 * by the OS), scans it with scanPage, and says whether CANARY_WORDS were
 * reported. `match` and `words` are parameters so the unit test can blind the
 * sensor or plant nothing. The server is always closed.
 */
export async function runCanary({ match = hits, words = CANARY_WORDS } = {}) {
  const server = createServer((req, res) => {
    if (req.url === "/canary") {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(`<!doctype html><html><body><p>canary ${words.html}</p><script src="${CANARY_CHUNK}"></script></body></html>`);
    } else if (req.url === CANARY_CHUNK) {
      res.writeHead(200, { "content-type": "application/javascript" });
      res.end(`self.canary=function(){return "${words.chunk}"};`);
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve(undefined));
    });
    const address = server.address();
    const port = address && typeof address === "object" ? address.port : 0;
    const r = await scanPage(createClient(`http://127.0.0.1:${port}`), "/canary", { match, log: () => {} });
    const htmlSeen = !!r && r.pageHits.has(CANARY_WORDS.html);
    const chunkSeen = !!r && (r.chunkHits.get(CANARY_CHUNK)?.has(CANARY_WORDS.chunk) ?? false);
    return { seen: htmlSeen && chunkSeen, htmlSeen, chunkSeen };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }
}

const canaryLine = (c) =>
  `canary: HTML "${CANARY_WORDS.html}" ${c.htmlSeen ? "SEEN" : "MISSED"}, chunk "${CANARY_WORDS.chunk}" ${c.chunkSeen ? "SEEN" : "MISSED"}`;

/** The command; returns the exit code. */
export async function main(argv, { canary = runCanary } = {}) {
  const c = await canary();
  console.log(canaryLine(c));
  if (!c.seen) {
    console.log("FAIL: the canary words were not reported by the check's own fetch + match path (0 pages, 0 chunks scanned)");
    return 1;
  }
  if (argv[0] === "--canary-only") {
    console.log("PASS: canary seen (canary only: 0 pages, 0 chunks scanned)");
    return 0;
  }

  const [base, email, password] = argv;
  if (!base || !email || !password) {
    console.error("usage: check-tenant-bundle.mjs <baseUrl> <tenantEmail> <password> | --canary-only");
    return 2;
  }
  const client = createClient(base);

  // Sign in (NextAuth credentials).
  {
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

  const cache = new Map();
  let failed = false;
  let pages = 0;
  const chunks = new Set();
  for (const page of PAGES) {
    const r = await scanPage(client, page, { cache });
    if (!r) continue;
    pages++;
    for (const p of r.loaded) chunks.add(p);
    if (r.failed) failed = true;
  }

  // Unique chunks loaded with the pages (on-demand chunks are reported, not counted).
  const counts = `${pages} pages, ${chunks.size} chunks scanned`;
  if (pages === 0 || chunks.size === 0) {
    console.log(`FAIL: nothing to prove on (canary seen; ${counts})`);
    return 1;
  }
  console.log(
    failed
      ? `FAIL: supplier or tool names reach a tenant page (canary seen; ${counts})`
      : `PASS: 0 matches in tenant HTML and loaded chunks (canary seen; ${counts})`,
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
