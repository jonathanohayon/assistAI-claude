// PRESENCE CONTROL of the request block (helpers.ts installRequestBlock), run
// first in every browser run: if it fails, no flow runs (their "nothing left
// this machine" is unproven).
// 1. From a real app page, plant one request of each kind to a non-local
//    host: a fetch, a WebSocket, a beacon (navigator.sendBeacon), an image.
//    The block must record each one, by host and kind, and none may succeed.
// 2. Service workers: with serviceWorkers "allow" a probe worker (served
//    locally) DOES register (the presence); in the suites' contexts
//    ("block") the same registration never yields a worker.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { BASE, ENGINE, assert, blocked, newSession, ok, runSuite, waitUntil } from "./helpers";

/**
 * The image check, per engine: null = the image did not load, else why it
 * failed. Chromium fires the image's error event on the aborted request
 * (unchanged check); WebKit leaves an aborted image pending without an event,
 * so there: never a load event and no pixels after the bounded 5 s wait (the
 * block's own record is asserted separately, for every probe).
 */
function imageProblem(o: { img: string; imgWidth: number }): string | null {
  if (ENGINE === "chromium") return o.img === "error" ? null : `the image's outcome is ${o.img}, not error`;
  if (o.img === "loaded") return "the image loaded";
  if (o.imgWidth !== 0) return `the image has pixels (naturalWidth ${o.imgWidth})`;
  return null;
}

const PROBES = {
  fetch: "probe-fetch.example.com",
  websocket: "probe-ws.example.com",
  beacon: "probe-beacon.example.com",
  image: "probe-image.example.com",
};

const SW_PATH = "/__browser_sw_probe.js";
const SW_SCOPE = "/__browser_sw_probe/";

void runSuite(async () => {
  // ── 1. HTTP + WebSocket + beacon ────────────────────────────────────
  {
    const { context, page } = await newSession("fr", 1280);
    await page.goto(`${BASE()}/fr/login`);
    const before = blocked.length;
    const outcome = await page.evaluate(async (p) => {
      // Every in-page wait is bounded: a probe that never settles reads "timeout: <what>".
      const within = <T,>(what: string, q: Promise<T>) =>
        Promise.race([q, new Promise<string>((r) => setTimeout(() => r(`timeout: ${what}`), 5000))]);
      const fetched = await within(
        "the planted fetch",
        fetch(`https://${p.fetch}/x`).then(
          () => "answered",
          () => "failed",
        ),
      );
      const ws = await within("the planted WebSocket", new Promise<string>((resolve) => {
        const s = new WebSocket(`wss://${p.websocket}/socket`);
        s.onopen = () => resolve("open");
        s.onclose = (e) => resolve(`closed ${e.code}`);
      }));
      const beaconQueued = navigator.sendBeacon(`https://${p.beacon}/b`, "probe");
      const i = new Image();
      const img = await within("the planted image", new Promise<string>((resolve) => {
        i.onload = () => resolve("loaded");
        i.onerror = () => resolve("error");
        i.src = `https://${p.image}/i.png`;
      }));
      // Read after the bounded wait: an image that never loaded has no pixels.
      return { fetched, ws, beaconQueued, img, imgWidth: i.naturalWidth };
    }, PROBES);
    // The beacon is fire-and-forget: wait until the block has seen it.
    await waitUntil(
      `the block to record the 4 planted requests (${Object.values(PROBES).join(", ")})`,
      () => Object.values(PROBES).every((h) => blocked.slice(before).some((b) => b.host === h)),
    );
    const seen = blocked.slice(before);
    for (const [kind, host] of Object.entries(PROBES)) {
      const hit = seen.find((b) => b.host === host);
      assert.ok(hit, `the block did not see the planted ${kind} to ${host}`);
      ok(`planted ${kind} to ${host}: blocked (recorded as ${hit.kind})`);
    }
    assert.equal(outcome.fetched, "failed", "the planted fetch must fail");
    assert.notEqual(outcome.ws, "open", "the planted WebSocket must never open");
    assert.equal(imageProblem(outcome), null, `the planted image must not load (${ENGINE}): ${imageProblem(outcome)}`);
    // Presence of the image check itself: an UNBLOCKED image (a local data:
    // PNG, never routed away) must make the same check RED on this engine.
    const unblocked = await page.evaluate(async () => {
      const i = new Image();
      const img = await Promise.race([
        new Promise<string>((resolve) => {
          i.onload = () => resolve("loaded");
          i.onerror = () => resolve("error");
          i.src = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        }),
        new Promise<string>((r) => setTimeout(() => r("timeout: the unblocked image"), 5000)),
      ]);
      return { img, imgWidth: i.naturalWidth };
    });
    assert.ok(imageProblem(unblocked), `presence: an UNBLOCKED image must make the image check RED (${ENGINE}); it passed: ${JSON.stringify(unblocked)}`);
    ok(`presence (${ENGINE}): an unblocked image makes the image check RED (${imageProblem(unblocked)})`);
    ok(`none succeeded (${ENGINE}): fetch ${outcome.fetched}, WebSocket ${outcome.ws}, image ${outcome.img} (naturalWidth ${outcome.imgWidth}), beacon queued=${outcome.beaconQueued} and blocked`);
    await context.close();
  }

  // ── 2. Service workers ──────────────────────────────────────────────
  // The probe page and its worker come from a tiny server on 127.0.0.1, started here and closed
  // below: nothing is fetched from anywhere. Not a route on the app's origin: WebKit fetches a
  // worker's script outside Playwright's routing (the fulfilled route was never served there:
  // « Script … load failed »). The setting under test, serviceWorkers "block" / "allow", belongs to
  // the browser CONTEXT the suites use (newSession), not to the app.
  const probe = createServer((req, res) => {
    if (req.url === SW_PATH) {
      res.writeHead(200, { "Content-Type": "text/javascript", "Service-Worker-Allowed": "/" });
      res.end("self.addEventListener('install', () => self.skipWaiting());");
    } else {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><title>sw probe</title><p>sw probe</p>");
    }
  });
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", () => r()));
  const probeOrigin = `http://127.0.0.1:${(probe.address() as AddressInfo).port}`;
  const register = async (mode: "allow" | "block") => {
    const { context, page } = await newSession("fr", 1280, { serviceWorkers: mode });
    await page.goto(`${probeOrigin}/`);
    const result = await page.evaluate(
      async ({ path, scope }) => {
        if (!("serviceWorker" in navigator)) return "no serviceWorker API";
        // Bounded: a registration that never settles reads "timeout".
        const timeout = new Promise<string>((r) => setTimeout(() => r("timeout: the registration never settled"), 5000));
        const attempt = navigator.serviceWorker.register(path, { scope }).then(
          // With "block", Playwright answers the call without registering anything.
          (reg) => (!reg ? "no registration (blocked)" : (reg.installing ?? reg.waiting ?? reg.active) ? "registered" : "registered without a worker"),
          (e) => `refused: ${String(e).slice(0, 80)}`,
        );
        return Promise.race([attempt, timeout]);
      },
      { path: SW_PATH, scope: SW_SCOPE },
    );
    // The page's own view, after a reload (works on every engine): how many registrations exist for
    // this origin, and whether a worker controls the page. Playwright's context.serviceWorkers() is
    // Chromium-only (always 0 on WebKit), so it can't be the only proof there.
    await page.reload();
    const pageView = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return { registrations: -1, controlled: false };
      const regs = await navigator.serviceWorker.getRegistrations();
      return { registrations: regs.length, controlled: navigator.serviceWorker.controller !== null };
    });
    const workers = ENGINE === "chromium" ? context.serviceWorkers().length : null;
    await context.close();
    return { result, workers, ...pageView };
  };
  let allowed: Awaited<ReturnType<typeof register>>;
  let blockedSw: Awaited<ReturnType<typeof register>>;
  try {
    allowed = await register("allow");
    blockedSw = await register("block");
  } finally {
    await new Promise<void>((r) => probe.close(() => r()));
  }
  assert.equal(allowed.result, "registered", `presence: with serviceWorkers "allow" the probe worker must register (got ${allowed.result})`);
  // The page-side sensor is proven here: with "allow" it SEES the registration (on this engine).
  assert.ok(allowed.registrations >= 1, `presence (${ENGINE}): with "allow" the page must list the probe's registration (got ${allowed.registrations})`);
  ok(`presence (${ENGINE}): serviceWorkers "allow" → the probe worker registers (${allowed.result}); the page lists ${allowed.registrations} registration(s)`);
  assert.notEqual(blockedSw.result, "registered", `serviceWorkers "block" must stop the probe worker (got ${blockedSw.result})`);
  assert.equal(blockedSw.registrations, 0, `(${ENGINE}) no registration may exist in a suite context (the page lists ${blockedSw.registrations})`);
  assert.equal(blockedSw.controlled, false, `(${ENGINE}) no worker may control a suite page`);
  if (ENGINE === "chromium") assert.equal(blockedSw.workers, 0, "no service worker may run in a suite context");
  ok(`(${ENGINE}) the suites' contexts (serviceWorkers "block") → ${blockedSw.result}; registrations ${blockedSw.registrations}; controlled ${blockedSw.controlled}${blockedSw.workers === null ? "" : `; workers running ${blockedSw.workers}`}`);
});
