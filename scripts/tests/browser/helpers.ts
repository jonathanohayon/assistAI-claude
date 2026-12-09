// Shared helpers of the browser suites (npm run test:browser). Each helper
// has a presence control in 01-helpers.browser.test.ts: a sensor that asserts
// an ABSENCE first proves, there, that it sees a PRESENCE.
//
// Rules (VP decision 09/12): no fixed sleeps (every wait is on a condition,
// with a timeout whose message names what it waited for); no automatic
// retry; every request to a non-local host is blocked and counted by host.
//
// A suite is a plain tsx file run by scripts/run-browser-suites.mjs, which
// passes: BROWSER_BASE_URL (the app), BROWSER_WS_ENDPOINT (the run's one
// Chromium), BROWSER_ACCOUNTS_FILE (the generated password, mode 600),
// BROWSER_REPORT_FILE (where the suite writes its blocked counts),
// BROWSER_CAPTURES_DIR (optional).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Request } from "playwright-core";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`${k} is not set: run the browser suites through npm run test:browser (scripts/tests/browser/README.md)`);
  return v;
};

export const BASE = () => env("BROWSER_BASE_URL").replace(/\/$/, "");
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
  return { code: l, dir: l === "he" ? "rtl" : "ltr", KB: ns("KnowledgeBrick"), WS: ns("WebsiteScan"), DC: ns("DashboardConfig"), LG: ns("Login"), NAV: ns("DashboardNav"), CAMP: ns("DashboardCampaigns"), LT: ns("LiveTest") };
}
export type L = ReturnType<typeof locale>;

const HEIGHT: Record<Width, number> = { 390: 844, 1280: 800 };
export async function setViewport(page: Page, w: Width): Promise<void> {
  await page.setViewportSize({ width: w, height: HEIGHT[w] });
}

let browser: Browser | null = null;
export async function connect(): Promise<Browser> {
  browser ??= await chromium.connect(env("BROWSER_WS_ENDPOINT"));
  return browser;
}

/** A fresh context (cookies, storage) with the request block, one page. */
export async function newSession(l: Locale, w: Width, opts: { serviceWorkers?: "block" | "allow" } = {}): Promise<{ context: BrowserContext; page: Page }> {
  const b = await connect();
  const context = await b.newContext({
    viewport: { width: w, height: HEIGHT[w] },
    deviceScaleFactor: 1,
    locale: l === "he" ? "he-IL" : l === "en" ? "en-US" : "fr-FR",
    timezoneId: "Europe/Paris",
    reducedMotion: "reduce",
    serviceWorkers: opts.serviceWorkers ?? "block",
  });
  context.setDefaultTimeout(DEFAULT_TIMEOUT_MS);
  await installRequestBlock(context);
  await context.addCookies([{ name: "NEXT_LOCALE", value: l, url: BASE() }]);
  // tsx (esbuild keepNames) wraps named functions in __name(...): a function
  // passed to page.evaluate would throw "__name is not defined" in the page.
  await context.addInitScript("globalThis.__name ??= (f) => f;");
  const page = await context.newPage();
  await page.evaluate("globalThis.__name ??= (f) => f;");
  return { context, page };
}

// ── Accounts (scripts/tests/browser/fixtures/seed.sql) ─────────────────
/** browser-NN@example.com; each suite uses its own accounts (a save in one never leaks into another). */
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
} as const;
export const accountEmail = (n: number) => `browser-${String(n).padStart(2, "0")}@example.com`;
const password = () => (JSON.parse(readFileSync(env("BROWSER_ACCOUNTS_FILE"), "utf8")) as { password: string }).password;

/** Signs in through the REAL sign-in page, as a user would. */
export async function signIn(page: Page, l: Locale, n: number, pass: string = password()): Promise<void> {
  await page.goto(`${BASE()}/${l}/login`);
  await page.locator('input[name="email"]').fill(accountEmail(n));
  await page.locator('input[name="password"]').fill(pass);
  await page.locator('input[name="password"]').press("Enter");
  await until(`the sign-in of ${accountEmail(n)} to leave /login`, page.waitForURL((u) => !/\/login(\/|$)/.test(u.pathname), { timeout: 30_000 }));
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

/** The scan endpoint answered locally (no crawl, no extraction): a 429, the wizard goes back to its input step. */
export async function stubScan(page: Page): Promise<{ hits: () => number }> {
  let hits = 0;
  await page.route(/\/api\/dashboard\/scan-website(\?|$)/, (route) => {
    hits++;
    return route.fulfill({ status: 429, contentType: "application/json", headers: { "Retry-After": "60" }, body: JSON.stringify({ error: "rate_limited", scope: "account" }) });
  });
  return { hits: () => hits };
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
export async function capture(page: Page, name: string): Promise<void> {
  const dir = process.env.BROWSER_CAPTURES_DIR;
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${SUITE}-${name}.png`) });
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
