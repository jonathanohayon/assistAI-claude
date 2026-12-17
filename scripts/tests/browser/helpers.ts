// Shared helpers of the browser suites (npm run test:browser). Each helper
// has a presence control in 01-helpers.browser.test.ts: a sensor that asserts
// an ABSENCE first proves, there, that it sees a PRESENCE.
//
// Rules (VP decision 09/12): no fixed sleeps (every wait is on a condition,
// with a timeout whose message names what it waited for); no automatic
// retry; every request to a non-local host is blocked and counted by host.
//
// A suite is a plain tsx file run by scripts/run-browser-suites.mjs, which
// passes: BROWSER_BASE_URL (the app; https on the standalone WebKit run), BROWSER_WS_ENDPOINT (the run's one
// Chromium), BROWSER_ACCOUNTS_FILE (the generated password, mode 600),
// BROWSER_DATABASE_URL (the run's throwaway database: the scan limiter probe
// reads and, in its presence control, plants its ledger there),
// BROWSER_REPORT_FILE (where the suite writes its blocked counts),
// BROWSER_CAPTURES_DIR (optional).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { WEBSITE_SCAN_LIMITS } from "../../../lib/website-scan/scan-limits";
import { contextTlsOptions } from "../../lib/browser-origin.mjs";
import { chromium, webkit, type Browser, type BrowserContext, type Locator, type Page, type Request } from "playwright-core";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set: run the browser suites through npm run test:browser (scripts/tests/browser/README.md)`);
  return v;
};

export const BASE = () => env("BROWSER_BASE_URL").replace(/\/$/, "");
/** The run's engine (run-browser-suites.mjs --engine): chromium (the default) or webkit. */
export const ENGINE: "chromium" | "webkit" = process.env.BROWSER_ENGINE === "webkit" ? "webkit" : "chromium";
/**
 * Tab on this run's engine (VP 15/12, V2). Safari's DEFAULT Tab skips buttons and links (Option-Tab reaches
 * them, as a keyboard user with "Press Tab to highlight each item" off does): a plain Tab on WebKit never
 * reached the « i » or the live demo's call button. Option-Tab is the keyboard path every control must
 * honour on WebKit; Chromium keeps a plain Tab. Shared by suites 93 and 94.
 */
export const TAB_KEY = ENGINE === "webkit" ? "Alt+Tab" : "Tab";
export const SHIFT_TAB_KEY = ENGINE === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab";
const SUITE = process.env.BROWSER_SUITE ?? path.basename(process.argv[1] ?? "suite");

// ── Waits: on a condition, with a timeout that names what was awaited ───
export const DEFAULT_TIMEOUT_MS = 15_000;

/** Awaits a Playwright wait; a timeout is rethrown naming `what`. */
export async function until<T>(what: string, p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    const msg = e instanceof Error ? e.message.split("\n")[0] : String(e);
    throw new Error(`waiting for ${what}: ${msg}`);
  }
}

/** Polls check() (in Node) until truthy; fails after timeoutMs naming `what`. */
export async function waitUntil<T>(what: string, check: () => T | Promise<T>, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const r = await check();
    if (r) return r;
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs / 1000}s waiting for ${what}`);
    // Re-check on the next turn of the event loop after 50 ms: a poll of the
    // condition, not a fixed wait (the condition ends it).
    await new Promise((r2) => setTimeout(r2, 50));
  }
}

/**
 * Waits until the element's box is the same over 5 animation frames in a row
 * and no finite CSS / Web animation is running in the document (entry
 * animations, a dialog sliding in). Infinite ones (a pulse) are ignored.
 */
export async function settle(locator: Locator, what: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<void> {
  await until(`${what} to be visible`, locator.waitFor({ state: "visible", timeout: timeoutMs }));
  const ok = await locator.evaluate(
    (el, ms) =>
      new Promise<boolean>((resolve) => {
        const end = performance.now() + ms;
        let last = "";
        let same = 0;
        const tick = () => {
          const r = el.getBoundingClientRect();
          const box = `${r.left},${r.top},${r.width},${r.height}`;
          const running = document
            .getAnimations()
            .filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().iterations ?? 1));
          same = box === last && running.length === 0 ? same + 1 : 0;
          last = box;
          if (same >= 5) return resolve(true);
          if (performance.now() > end) return resolve(false);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    timeoutMs,
  );
  if (!ok) throw new Error(`timed out after ${timeoutMs / 1000}s waiting for ${what} to stop moving (stable box, no finite animation running)`);
}

/** Waits until no request of the page has been in flight for quietMs. */
export async function networkQuiet(page: Page, what: string, quietMs = 500, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<void> {
  const inflight = new Set<Request>();
  let lastChange = Date.now();
  const on = (r: Request) => (inflight.add(r), (lastChange = Date.now()));
  const off = (r: Request) => (inflight.delete(r), (lastChange = Date.now()));
  page.on("request", on);
  page.on("requestfinished", off);
  page.on("requestfailed", off);
  try {
    await waitUntil(`${what} (no request in flight for ${quietMs} ms)`, () => inflight.size === 0 && Date.now() - lastChange >= quietMs, timeoutMs);
  } finally {
    page.off("request", on);
    page.off("requestfinished", off);
    page.off("requestfailed", off);
  }
}

// ── The request block: nothing leaves this machine ─────────────────────
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
export const isLocalUrl = (u: URL) => u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:" || LOCAL_HOSTS.has(u.hostname) || u.hostname.endsWith(".localhost");

export type Blocked = { host: string; kind: string; url: string };
/** Every request this suite blocked (all its contexts). */
export const blocked: Blocked[] = [];
const record = (u: URL, kind: string) => blocked.push({ host: u.host, kind, url: u.href });

/**
 * Aborts every request to a non-local host, in every page of the context
 * (context-level, so a popup or a worker is covered too): HTTP(S) of every
 * kind (fetch, XHR, beacon / ping, images, scripts…) and WebSockets. Service
 * workers are blocked by the context option serviceWorkers: "block"
 * (newSession). The browser itself resolves no non-local host either
 * (--host-resolver-rules in the runner). Presence control:
 * 00-request-block.browser.test.ts.
 */
export async function installRequestBlock(context: BrowserContext): Promise<void> {
  await context.route(
    (u) => !isLocalUrl(u),
    (route) => {
      record(new URL(route.request().url()), route.request().resourceType());
      return route.abort("blockedbyclient");
    },
  );
  await context.routeWebSocket(
    (u) => !isLocalUrl(u),
    (ws) => {
      record(new URL(ws.url()), "websocket");
      return ws.close({ code: 1008, reason: "blocked by the browser test harness" });
    },
  );
}

/**
 * MIRROR PROD'S PORT-LESS ORIGIN on server-action POSTs to the local SITE hosts (vox.localhost).
 * Why (VP 13/12, option B, harness only): proxy.ts sets X-Forwarded-Host to the SITE_HOSTS host,
 * port stripped (lib/sites.ts normalizeHost), and Next compares it with the request's Origin. In
 * prod the Origin has no port (the public https site host) so they match; here it is
 * http://vox.localhost:<port>, so every vox server action would 500. This drops ONLY the port, and
 * ONLY when the Origin is that same local site host; any other Origin passes untouched.
 * LIMIT: with this, the suites do NOT prove the action-origin check; 93 (f) proves it is still
 * alive with a foreign Origin (500).
 */
export const LOCAL_SITE_HOSTS = ["vox.localhost"] as const;
/** The port-less Origin to send instead, or null to leave the request untouched. */
export function portlessSiteOrigin(origin: string | undefined, method: string, url: string): string | null {
  if (method !== "POST" || !origin) return null;
  let o: URL, u: URL;
  try {
    o = new URL(origin);
    u = new URL(url);
  } catch {
    return null;
  }
  if (!(LOCAL_SITE_HOSTS as readonly string[]).includes(u.hostname) || o.hostname !== u.hostname || !o.port) return null;
  return `${o.protocol}//${o.hostname}`;
}
export async function mirrorProdPortlessOrigin(context: BrowserContext): Promise<void> {
  await context.route(
    (u) => (LOCAL_SITE_HOSTS as readonly string[]).includes(u.hostname),
    async (route) => {
      const req = route.request();
      const next = portlessSiteOrigin(req.headers()["origin"], req.method(), req.url());
      if (!next) return route.fallback();
      // Chromium ignores an Origin override on a continued request (measured 13/12: the server still
      // saw the port), so the harness SENDS this one itself (route.fetch: the context's cookies, the
      // new Origin) and hands the response back to the page (redirects left to the page).
      const res = await route.fetch({ headers: { ...req.headers(), origin: next }, maxRedirects: 0 });
      return route.fulfill({ response: res });
    },
  );
}

// ── Sessions ────────────────────────────────────────────────────────────
export type Locale = "fr" | "en" | "he";
export type Width = 390 | 1280;
type Messages = Record<string, Record<string, unknown>>;
const messagesCache = new Map<Locale, Messages>();

/** The locale's messages, by namespace, plus its direction. */
export function locale(l: Locale) {
  if (!messagesCache.has(l)) messagesCache.set(l, JSON.parse(readFileSync(path.join(ROOT, "messages", `${l}.json`), "utf8")) as Messages);
  const m = messagesCache.get(l)!;
  const ns = (n: string) => m[n] as Record<string, string>;
  return { code: l, dir: l === "he" ? "rtl" : "ltr", KB: ns("KnowledgeBrick"), WS: ns("WebsiteScan"), DC: ns("DashboardConfig"), LG: ns("Login"), NAV: ns("DashboardNav"), CAMP: ns("DashboardCampaigns"), LT: ns("LiveTest"), BR: ns("Bricks"), VB: ns("VoiceBrick") };
}
export type L = ReturnType<typeof locale>;

const HEIGHT: Record<Width, number> = { 390: 844, 1280: 800 };
export async function setViewport(page: Page, w: Width): Promise<void> {
  await page.setViewportSize({ width: w, height: HEIGHT[w] });
}

let browser: Browser | null = null;
export async function connect(): Promise<Browser> {
  browser ??= await (ENGINE === "webkit" ? webkit : chromium).connect(env("BROWSER_WS_ENDPOINT"));
  return browser;
}

/** A fresh context (cookies, storage) with the request block, one page. */
export async function newSession(l: Locale, w: Width, opts: { serviceWorkers?: "block" | "allow"; hasTouch?: boolean; userAgent?: string } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const b = await connect();
  const context = await b.newContext({
    viewport: { width: w, height: HEIGHT[w] },
    deviceScaleFactor: 1,
    locale: l === "he" ? "he-IL" : l === "en" ? "en-US" : "fr-FR",
    timezoneId: "Europe/Paris",
    reducedMotion: "reduce",
    serviceWorkers: opts.serviceWorkers ?? "block",
    // A touch screen (an iPhone's taps), only when a check asks for it.
    ...(opts.hasTouch ? { hasTouch: true } : {}),
    // A user-agent override, only when a check asks for it (the fake-transport pass: headed Chrome's UA).
    ...(opts.userAgent ? { userAgent: opts.userAgent } : {}),
    // WebKit on the run's local HTTPS origin (its per-run self-signed cert): ignoreHTTPSErrors.
    // Chromium / an http base: nothing added (scripts/lib/browser-origin.mjs).
    ...contextTlsOptions(ENGINE, BASE()),
  });
  context.setDefaultTimeout(DEFAULT_TIMEOUT_MS);
  await installRequestBlock(context);
  // Vox server actions only work with prod's port-less Origin (see mirrorProdPortlessOrigin's LIMIT).
  await mirrorProdPortlessOrigin(context);
  await context.addCookies([{ name: "NEXT_LOCALE", value: l, url: BASE() }]);
  // tsx (esbuild keepNames) wraps named functions in __name(...): a function
  // passed to page.evaluate would throw "__name is not defined" in the page.
  await context.addInitScript("globalThis.__name ??= (f) => f;");
  const page = await context.newPage();
  await page.evaluate("globalThis.__name ??= (f) => f;");
  return { context, page };
}

// ── Accounts (scripts/tests/browser/fixtures/seed.sql) ─────────────────
/**
 * browser-NN@example.com; each suite uses its own accounts (a save in one
 * never leaks into another). The single source of who owns which account:
 * `spare` is 01-helpers' plant-only account (no flow signs in with it).
 * scripts/tests/browser-harness.test.ts fails if a number is owned twice or
 * is outside the seed (accountProblems).
 */
export const ACCOUNTS = {
  helpers: [1],
  "no-accidental-save": [2],
  "silent-save-block": [3, 4, 5, 6],
  "scan-x": [7, 8, 9],
  "save-bar-390": [10, 11, 12],
  "glow-controls": [13],
  "scan-dialog-a11y": [14, 15],
  "url-field-focus": [16, 17],
  "session-renewal": [18, 19],
  spare: [20],
  "focus-visible": [21, 22],
  // role "admin" in the seed: the admin pages' focus sweep (focus-style
  // migration); no flow signs in with it yet.
  admin: [23],
  // site "vox" in the seed (accounts are per site): suite 93 (e) signs in
  // with it on the vox host, as a CUSTOMER (the agent wizard's « i » notes,
  // the « Documentation » link; the wizard is writable under prod's switches).
  // [1] = browser-29, a second vox account seeded with ONE mock agent: suite
  // 93 (f') captures its agent editor (no flow writes with it).
  vox: [24, 29],
  "tile-open": [25, 26],
  switches: [27, 28],
  // The « Écouter » rate check (suite 10, after its flow): 29 = an OpenAI
  // account with pace « fast », 30 = a Grok account with pace « fast » (seed).
  "listen-rate": [30, 31],
  // A vox account whose trial number is already used (seed: one released
  // claim row): suite 93's --numbers-dry pass captures its BLOCKED step 3.
  "vox-number-refused": [32],
  // Suite 94 (modal-trap): the dashboard's mobile menu (every run, read-only),
  // the page the admin views every run (the Business tile's dialogs, the admin
  // confirmations; nothing saved) and the billing payment dialog, signed in on the
  // --plan-checkout-base-url app only (its create-payment POST routed in-page).
  "modal-trap": [33],
  // Suite 95 (app-shell): vox accounts; 34 owns one mock agent (the rail's
  // « Mes agents », (c) adds four long-named ones at run time), 35 none (the
  // new-agent wizard's captures).
  "app-shell": [34, 35],
  // Suite 96 (vox-voice): a vox owner with ONE mock agent; the agent page's
  // voice module and its ONE save bar (name and voice put back after).
  "vox-voice": [36],
  // Suite 94 (modal-trap) (f): a reception account whose trial is DEFERRED
  // (seed: trial_paused + trial_deferred_at); its dashboard's gate, read-only.
  "trial-deferred": [37],
} as const;

/**
 * The problems of an account map (empty = fine): a number owned by two
 * entries, listed twice, or outside the seed's 1..seedCount.
 */
export function accountProblems(accounts: Record<string, readonly number[]>, seedCount: number): string[] {
  const owner = new Map<number, string>();
  const problems: string[] = [];
  for (const [name, nums] of Object.entries(accounts)) {
    for (const n of nums) {
      if (!Number.isInteger(n) || n < 1 || n > seedCount) problems.push(`${name}: account ${n} is not seeded (1..${seedCount})`);
      const prev = owner.get(n);
      if (prev === name) problems.push(`${name} lists account ${n} twice`);
      else if (prev !== undefined) problems.push(`account ${n} is used by both ${prev} and ${name}`);
      owner.set(n, name);
    }
  }
  return problems;
}
export const accountEmail = (n: number) => `browser-${String(n).padStart(2, "0")}@example.com`;
const password = () => (JSON.parse(readFileSync(env("BROWSER_ACCOUNTS_FILE"), "utf8")) as { password: string }).password;

/**
 * Signs in through the REAL sign-in page, as a user would. `base`: another
 * local app on the same database (BROWSER_MAIN_BASE_URL, main's build).
 */
export async function signIn(page: Page, l: Locale, n: number, pass: string = password(), base: string = BASE()): Promise<void> {
  await page.goto(`${base}/${l}/login`);
  await page.locator('input[name="email"]').fill(accountEmail(n));
  await page.locator('input[name="password"]').fill(pass);
  await page.locator('input[name="password"]').press("Enter");
  await until(`the sign-in of ${accountEmail(n)} to leave /login`, page.waitForURL((u) => !/\/login(\/|$)/.test(u.pathname), { timeout: 30_000 }));
}

/**
 * Signs in on the VOX site through its REAL sign-in page (/<l>/connexion on
 * `voxOrigin`, e.g. http://vox.localhost:<port>): vox accounts only
 * (users.site = 'vox', ACCOUNTS.vox).
 */
export async function signInVox(page: Page, l: Locale, n: number, voxOrigin: string, pass: string = password()): Promise<void> {
  await page.goto(`${voxOrigin}/${l}/connexion`);
  await page.locator('input[name="email"]').fill(accountEmail(n));
  await page.locator('input[name="password"]').fill(pass);
  await page.locator('input[name="password"]').press("Enter");
  try {
    await until(`the vox sign-in of ${accountEmail(n)} to leave /connexion`, page.waitForURL((u) => !/\/connexion(\/|$)/.test(u.pathname), { timeout: 30_000 }));
  } catch (e) {
    // Say WHY the page stayed: where it is and what it shows (an error line, a notice), plus a capture.
    const why = await page
      .evaluate(() => ({ url: location.href, alerts: [...document.querySelectorAll('[role="alert"], [aria-live], .vx-field__error, [data-error]')].map((x) => (x.textContent ?? "").trim()).filter(Boolean).slice(0, 5) }))
      .catch(() => null);
    await captureForReview(page, `signin-vox-${n}-failed`);
    throw new Error(`${(e as Error).message}; the page: ${JSON.stringify(why)}`);
  }
}

/** The settings page on its Business tile, loaded. */
export async function openBusinessTile(page: Page, L: L): Promise<void> {
  await page.goto(`${BASE()}/${L.code}/dashboard/my-agent?tile=business`);
  await until(`« ${L.KB.learnTitle} » on the Business tile`, page.getByText(L.KB.learnTitle, { exact: true }).first().waitFor());
}

/** The floating save dock (config-form.tsx) and its Save button. */
export const saveDock = (page: Page) =>
  page.locator("div.fixed.inset-x-0.bottom-0 > .pointer-events-auto").filter({ has: page.locator('button[type="submit"]') });
export const saveButton = (page: Page) => saveDock(page).locator('button[type="submit"]');

/** Dirties the settings form the way a user would: "Fill in by hand", then a company name. */
export async function dirtyForm(page: Page, L: L, name = "Atelier Exemple"): Promise<void> {
  await page.getByRole("button", { name: L.KB.fillByHand, exact: true }).first().click();
  await page.locator("[data-company-sheet]").getByText(L.KB.companyMissing, { exact: true }).first().click();
  const input = page.locator('[data-company-sheet] input[autocomplete="organization"]').first();
  await until("the company name field", input.waitFor());
  await input.click();
  await input.pressSequentially(name);
  await until(`« ${L.DC.unsavedChanges} » in the save dock`, saveDock(page).getByText(L.DC.unsavedChanges, { exact: true }).waitFor());
}

/**
 * The scan endpoint answered locally (no crawl, no extraction): a 429, the
 * wizard goes back to its input step. The dialog then shows the
 * « too many scans » error (WebsiteScan.errorRateLimited): that is THIS stub's
 * answer, on purpose, not the server's limiter (which never sees the request;
 * assertNoServerScans proves it). A flow that needs a successful scan needs
 * its own stub.
 */
export async function stubScan(page: Page): Promise<{ hits: () => number }> {
  let hits = 0;
  await page.route(/\/api\/dashboard\/scan-website(\?|$)/, (route) => {
    hits++;
    return route.fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "60" }, body: JSON.stringify({ error: "rate_limited", scope: "account" }) });
  });
  return { hits: () => hits };
}

// ── The scan rate limit (lib/website-scan/scan-limits.ts) ──────────────
// The real limiter is the shared DB ledger of lib/rate-limit-db.ts: ONE
// app_settings row, key "rate_limit:website_scan", value
// { "<user id>": [epoch ms of each accepted scan] }; 5 scans per account and
// 100 for all accounts per rolling hour. Its state lives in the run's
// THROWAWAY database, so the harness handles it there, never in app code:
//   - the seed (fixtures/seed.sql) removes the browser accounts' entries from
//     every rate_limit:* ledger before re-creating them, and every flow has
//     its own accounts (ACCOUNTS): a flow never inherits another flow's, or
//     an earlier run's, scans;
//   - every flow starts with probeScanLimit on its accounts (probe first;
//     its presence control, a planted full ledger, is in 01-helpers).
// Today's flows never reach the limiter: stubScan answers the scan inside
// the browser (with a 429, on purpose). assertNoServerScans proves it.
const SCAN_LEDGER_KEY = `rate_limit:${WEBSITE_SCAN_LIMITS.bucket}`;

/** Runs SQL on the run's throwaway database through psql; values go in as psql variables, never into the text. */
export function psql(sqlText: string, vars: Record<string, string | number>): string {
  const args = ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  args.push("-f", "-", env("BROWSER_DATABASE_URL"));
  const r = spawnSync("psql", args, { input: sqlText, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`psql (scan limiter probe) failed: ${(r.stderr || r.error?.message || "").trim().split("\n")[0]}`);
  return r.stdout.trim();
}

export type ScanLimiterState = { account: number; global: number };

/**
 * The scan ledger's counts inside the window: this account's, and all
 * accounts'. Throws if the account is not in the database (never a vacuous 0).
 */
export function scanLimiterState(n: number): ScanLimiterState {
  const out = psql(
    `select (select count(*) from users where email = :'e'),
            count(*) filter (where u.email = :'e'),
            count(t.at)
       from app_settings s
       cross join lateral jsonb_each(s.value::jsonb) as kv(k, v)
       cross join lateral jsonb_array_elements_text(kv.v) as t(at)
       left join users u on u.id::text = kv.k
      where s.key = :'k'
        and t.at::numeric > extract(epoch from clock_timestamp()) * 1000 - :w;`,
    { e: accountEmail(n), k: SCAN_LEDGER_KEY, w: WEBSITE_SCAN_LIMITS.windowMs },
  );
  const [users, account, global] = out.split("|").map(Number);
  if (users !== 1) throw new Error(`scan limiter probe: ${accountEmail(n)} is not in the database (${users} rows); was the seed run?`);
  return { account, global };
}

/** Probe first: the account, and all accounts together, are under the scan limit (a real scan would not get 429). */
export function assertBelowScanLimit(n: number): ScanLimiterState {
  const s = scanLimiterState(n);
  assert.ok(
    s.account < WEBSITE_SCAN_LIMITS.perAccount && s.global < WEBSITE_SCAN_LIMITS.global,
    `${accountEmail(n)} starts AT the scan limit: ${s.account}/${WEBSITE_SCAN_LIMITS.perAccount} for the account, ${s.global}/${WEBSITE_SCAN_LIMITS.global} for all accounts in the last hour (a real scan would get 429 rate_limited)`,
  );
  return s;
}

/** Presence control only: writes `count` scans "now" for the account in the throwaway ledger. */
export function plantScanAttempts(n: number, count: number): void {
  psql(
    `insert into app_settings (key, value, updated_at) values (:'k', '{}', now()) on conflict (key) do nothing;
     update app_settings
        set value = jsonb_set(value::jsonb, array[(select id::text from users where email = :'e')],
                              (select jsonb_agg((extract(epoch from clock_timestamp()) * 1000)::bigint) from generate_series(1, :c)))::text,
            updated_at = now()
      where key = :'k';`,
    { e: accountEmail(n), k: SCAN_LEDGER_KEY, c: count },
  );
}

/** Removes the account's entries from the throwaway scan ledger. */
export function clearScanAttempts(n: number): void {
  psql(`update app_settings set value = (value::jsonb - (select id::text from users where email = :'e'))::text, updated_at = now() where key = :'k';`, {
    e: accountEmail(n),
    k: SCAN_LEDGER_KEY,
  });
}

/** A flow's first step: each of its accounts starts below the scan limit (one ok() line). */
export function probeScanLimit(accounts: readonly number[]): void {
  const states = accounts.map((n) => [n, assertBelowScanLimit(n)] as const);
  const all = states[0]?.[1].global ?? 0;
  ok(`scan limit probe: ${states.map(([n, s]) => `${accountEmail(n)} ${s.account}/${WEBSITE_SCAN_LIMITS.perAccount}`).join(", ")}; all accounts ${all}/${WEBSITE_SCAN_LIMITS.global}`);
}

/** A scan flow's last step: stubScan answered every scan, the server's limiter counted none for these accounts. */
export function assertNoServerScans(accounts: readonly number[]): void {
  for (const n of accounts) assert.equal(scanLimiterState(n).account, 0, `${accountEmail(n)}: the server counted a scan, so a scan got past stubScan`);
  ok(`the server's scan ledger holds 0 scans for ${accounts.map(accountEmail).join(", ")} (stubScan answered every scan)`);
}

export const scanDialog = (page: Page) => page.getByRole("dialog");
export const scanButton = (page: Page, L: L) => scanDialog(page).getByRole("button", { name: L.WS.scanCta, exact: false });
export const scanClose = (page: Page, L: L) => scanDialog(page).getByRole("button", { name: L.WS.close, exact: true });

/** Learn from a mock address: the dialog opens, the (stubbed) scan answers, the input step is back. */
export async function openScanDialog(page: Page, L: L, stub: { hits: () => number }, url = "https://example.com"): Promise<void> {
  const before = stub.hits();
  await page.locator('input[autocomplete="url"]').first().fill(url);
  await page.getByRole("button", { name: L.KB.learnCta, exact: true }).first().click();
  await until("the scan dialog", scanDialog(page).waitFor());
  await waitUntil("the stubbed scan request", () => stub.hits() > before);
  await settle(scanButton(page, L), `« ${L.WS.scanCta} » in the dialog`);
  // The FAST error is SHOWN (15/12): the stub's 429 answers in a few ms, and the dialog must come back
  // to its input step WITH the rate-limit sentence. On WebKit an exit animation used to swallow it.
  await until(`« ${L.WS.errorRateLimited} » in the dialog`, scanDialog(page).getByText(L.WS.errorRateLimited, { exact: true }).waitFor());
  if (process.env.BROWSER_CAPTURES_DIR && L.code === "fr" && page.viewportSize()?.width === 390) {
    await captureForReview(page, `scan-dialog-fast-error-${ENGINE}`);
  }
}

// ── Measurements ────────────────────────────────────────────────────────
export type TopAtCentre = { top: boolean; x: number; y: number; hit: string };

/** What is at the element's own centre point: it (or inside it), or what covers it. */
export async function topAtCentre(locator: Locator): Promise<TopAtCentre> {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    const top = !!hit && (hit === el || el.contains(hit));
    const desc = hit ? `${hit.tagName.toLowerCase()}${hit.id ? "#" + hit.id : ""}.${String(hit.getAttribute("class") ?? "").slice(0, 60)}` : "nothing";
    return { top, x, y, hit: top ? "itself" : desc };
  });
}
export async function isTopAtCentre(locator: Locator): Promise<boolean> {
  return (await topAtCentre(locator)).top;
}

export type Coverage = { covered: number; sampled: number; samples: number };
/**
 * Samples `samples` points over a's box (a 7-column grid) with
 * elementFromPoint, not box overlap (a box under a backdrop is fine as long
 * as a click there reaches a): covered = points where b (or inside b) wins.
 * sampled = points inside the viewport; a fully visible a has sampled = samples.
 */
export async function notCoveredBy(a: Locator, b: Locator, samples = 21): Promise<Coverage & { ok: boolean }> {
  const bHandle = await b.elementHandle();
  const r = await a.evaluate(
    (el, { other, n }) => {
      const box = el.getBoundingClientRect();
      const cols = 7;
      const rows = Math.ceil(n / cols);
      let covered = 0;
      let sampled = 0;
      for (let k = 0; k < n; k++) {
        const i = k % cols;
        const j = Math.floor(k / cols);
        const x = box.left + (box.width * (i + 0.5)) / cols;
        const y = box.top + (box.height * (j + 0.5)) / rows;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        sampled++;
        const hit = document.elementFromPoint(x, y);
        if (other && hit && (hit === other || (other as Element).contains(hit))) covered++;
      }
      return { covered, sampled, samples: n };
    },
    { other: bHandle, n: samples },
  );
  return { ...r, ok: r.covered === 0 && r.sampled === r.samples };
}

/** Counts the page's requests with this method whose URL matches. */
export function countRequests(page: Page, method: string, urlPattern: RegExp) {
  const urls: string[] = [];
  const on = (r: Request) => {
    if (r.method() === method && urlPattern.test(r.url())) urls.push(new URL(r.url()).pathname);
  };
  page.on("request", on);
  return {
    get count() {
      return urls.length;
    },
    urls,
    stop: () => page.off("request", on),
  };
}

/** Counts native submit and invalid events on the page (capture phase). */
export async function armFormEvents(page: Page): Promise<() => Promise<{ submits: number; invalid: number }>> {
  await page.evaluate(() => {
    const w = window as unknown as { __submits: number; __invalid: number };
    w.__submits = 0;
    w.__invalid = 0;
    document.addEventListener("submit", () => w.__submits++, { capture: true });
    document.addEventListener("invalid", () => w.__invalid++, { capture: true });
  });
  return () => page.evaluate(() => {
    const w = window as unknown as { __submits: number; __invalid: number };
    return { submits: w.__submits, invalid: w.__invalid };
  });
}

/** Saves a capture, only when the caller gave a folder (never committed). */
export async function capture(page: Page, name: string, opts: { fullPage?: boolean } = {}): Promise<void> {
  const dir = process.env.BROWSER_CAPTURES_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${SUITE}-${name}.png`), fullPage: opts.fullPage ?? false });
}

/**
 * A capture for a human reviewer (the VP's 390 sets): like capture(), only
 * when the run gives a captures folder (never committed), but it NEVER fails
 * the suite: any error (the screenshot, the folder) prints ONE line
 * "capture missing: <name>: <reason>" and returns false. A review capture is
 * evidence for a person, never part of a verdict.
 */
export async function captureForReview(page: Pick<Page, "screenshot">, name: string, opts: { fullPage?: boolean } = {}): Promise<boolean> {
  try {
    await capture(page as Page, name, opts);
    return true;
  } catch (e) {
    console.log(`capture missing: ${name}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
    return false;
  }
}

// ── The suite wrapper ───────────────────────────────────────────────────
// Checks run (ok() calls): a suite that exits 0 with none is a FAILURE in
// the runner (scripts/lib/browser-verdict.mjs): it can never skip silently.
let checks = 0;
function writeReport() {
  const file = process.env.BROWSER_REPORT_FILE;
  if (!file) return;
  const byHost: Record<string, number> = {};
  for (const b of blocked) byHost[b.host] = (byHost[b.host] ?? 0) + 1;
  writeFileSync(file, JSON.stringify({ blocked: byHost, checks }));
}

/** Logs one passed check, like the unit suites. */
export const ok = (line: string) => {
  checks++;
  console.log(`ok: ${line}`);
};

/**
 * Runs a suite: prints its time and its blocked requests by host, writes its
 * report for the runner, exits 1 on the first failed assertion (no retry).
 */
export async function runSuite(body: () => Promise<void>): Promise<void> {
  const t = Date.now();
  try {
    await body();
  } catch (e) {
    console.error(`FAIL (${SUITE}): ${e instanceof Error ? (e.stack ?? e.message) : e}`);
    process.exitCode = 1;
  }
  const hosts = Object.entries(blocked.reduce<Record<string, number>>((m, b) => ((m[b.host] = (m[b.host] ?? 0) + 1), m), {}));
  console.log(`${SUITE}: ${((Date.now() - t) / 1000).toFixed(1)}s; blocked requests: ${blocked.length}${hosts.length ? ` (${hosts.map(([h, n]) => `${h} ${n}`).join(", ")})` : ""}`);
  writeReport();
  await browser?.close().catch(() => {});
}

export { assert };
