// The customer tools page: a tile's switch shows what was saved. A 200 → the server's value; a refusal, a server error, an
// unreadable answer or a lost network → the switch goes back and the save sentence is under it. Mounted with the real
// react-dom, three languages. Mock data only, no network.
// Run with:  npx tsx scripts/tests/crm-switch-truth.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { DOM_ERRORS, fire, installDom, type FakeElement } from "./lib/voice-states-dom";

const ROOT = new URL("../../", import.meta.url).pathname;
{
  const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
  const prev = M._resolveFilename;
  M._resolveFilename = function (req: string, ...rest: unknown[]) {
    if (req === "next/link") return join(ROOT, "scripts/tests/lib/fake-next-link.tsx");
    return prev.call(this, req, ...rest);
  };
}
const doc = installDom();

type Key = "calendar" | "customers" | "orders";
const KEYS: Key[] = ["calendar", "customers", "orders"];
const START = { calendar: true, customers: false, orders: true };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { NextIntlClientProvider } = req("next-intl") as typeof import("next-intl");
  const { AppRouterContext } = req("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { CrmClient } = req("../../app/[locale]/dashboard/crm/crm-client") as typeof import("../../app/[locale]/dashboard/crm/crm-client");
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

  for (const locale of ["fr", "en", "he"]) {
    const messages = JSON.parse(readFileSync(join(ROOT, `messages/${locale}.json`), "utf8"));
    const SENTENCE = messages.Bricks.developerModeSaveError as string;
    const posts: { body: Partial<Record<Key, boolean>>; answer: (r: Response | Error) => void }[] = [];
    globalThis.fetch = ((url: string, init?: RequestInit) => {
      if (url !== "/api/dashboard/tile-toggles") return Promise.resolve(json(200, {}));
      if (init?.method !== "POST") return Promise.resolve(json(200, { toggles: START }));
      return new Promise<Response>((ok, no) => posts.push({ body: JSON.parse(String(init.body)), answer: (r) => (r instanceof Error ? no(r) : ok(r)) }));
    }) as typeof fetch;

    const host = doc.createElement("div") as unknown as FakeElement;
    doc.body.appendChild(host as never);
    const root = createRoot(host as never);
    const client = h(CrmClient, { events: [], timeZone: "Asia/Jerusalem", contacts: [], googleConnected: false, tokenExpired: false, selectedCalendarId: "primary", hasCalendar: true, hasCrm: true, isAdmin: false });
    await act(async () => root.render(h(AppRouterContext.Provider, { value: router as never }, h(NextIntlClientProvider, { locale, messages, timeZone: "UTC" } as never, client))));

    const sw = (k: Key) => host.querySelectorAll("button").filter((b) => b.getAttribute("role") === "switch")[KEYS.indexOf(k)];
    const on = (k: Key) => sw(k).getAttribute("aria-checked") === "true";
    const press = (k: Key) => act(async () => void fire(sw(k), "click"));
    const answer = async (i: number, r: Response | Error) => {
      await act(async () => {
        posts[i].answer(r);
        await new Promise((d) => setTimeout(d, 5));
      });
    };
    const alerts = () => host.querySelectorAll("p").filter((p) => p.getAttribute("role") === "alert").map((p) => p.textContent);
    const state = () => KEYS.map(on);
    assert.deepEqual(state(), [true, false, true], `${locale}: the saved state at first`);

    // Saved: busy but never disabled, a second press sends nothing, then the server's value.
    await press("customers");
    assert.deepEqual([on("customers"), sw("customers").getAttribute("aria-busy"), sw("customers").getAttribute("disabled")], [true, "true", null], `${locale}: saving`);
    await press("customers");
    assert.equal(posts.length, 1, `${locale}: one save at a time`);
    assert.deepEqual(posts[0].body, { customers: true });
    await answer(0, json(200, { toggles: { ...START, customers: true } }));
    assert.deepEqual([state(), alerts(), sw("customers").getAttribute("aria-busy")], [[true, true, true], [], null], `${locale}: saved`);

    // Not saved, whatever the reason: back, the sentence once, tied to its switch.
    const failures: [string, () => Response | Error][] = [
      ["refused", () => json(403, { error: "Forbidden" })],
      ["signed out", () => json(401, { error: "Unauthorized" })],
      ["too many", () => json(429, { error: "rate_limited" })],
      ["server error", () => new Response("<html>", { status: 500 })],
      ["another 2xx", () => json(202, { toggles: { ...START, calendar: false } })],
      ["an unreadable 200", () => new Response("<html>", { status: 200 })],
      ["a 200 that does not say", () => json(200, {})],
      ["lost network", () => new TypeError("Failed to fetch")],
    ];
    for (const [name, r] of failures) {
      const i = posts.length;
      await press("calendar");
      assert.deepEqual([on("calendar"), alerts()], [false, []], `${locale} ${name}: the old sentence leaves when pressed again`);
      await answer(i, r());
      assert.deepEqual([state(), alerts()], [[true, true, true], [SENTENCE]], `${locale} ${name}: back, and said`);
      assert.equal(sw("calendar").getAttribute("aria-describedby"), "crm-calendar-error", `${locale} ${name}: read with its switch`);
    }

    // The server's value wins over the one asked for.
    let i = posts.length;
    await press("calendar");
    await answer(i, json(200, { toggles: { ...START, calendar: true } }));
    assert.deepEqual([on("calendar"), alerts()], [true, []], `${locale}: the server's value`);

    // Two switches at once: each follows its own answer, in any order.
    i = posts.length;
    await press("calendar");
    await press("orders");
    await answer(i + 1, json(200, { toggles: { calendar: true, customers: true, orders: false } }));
    assert.deepEqual([state(), alerts()], [[false, true, false], []], `${locale}: the other one still waits`);
    await answer(i, new TypeError("Failed to fetch"));
    assert.deepEqual([state(), alerts()], [[true, true, false], [SENTENCE]], `${locale}: one saved, one back`);
    await act(async () => root.unmount());
  }

  // The chosen tile's dot sits at the end of the line, on the side opposite the icon in every language.
  assert.match(readFileSync(join(ROOT, "app/[locale]/dashboard/config/shared-ui.tsx"), "utf8"), /absolute end-3 top-3 h-2 w-2/);
  assert.deepEqual(DOM_ERRORS, [], "no error in the page");
  console.log("crm-switch-truth: ok");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
