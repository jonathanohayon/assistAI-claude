// Reception's settings page: a refused or interrupted save shows a sentence and keeps what was typed; the next save works.
//   1. the agent's config: a code the page does not know → our sentence, never the code;
//   2. the connection lost during the sheet's or the config's save → the same sentence, the page still there;
//   3. the company sheet refused with no detail → a whole sentence, no title ending on a colon.
// The whole form is mounted with the real react-dom, three languages. Mock data only, no network.
// Run with:  npx tsx scripts/tests/settings-save-refused.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";

import { fire, installDom, type FakeElement } from "./lib/voice-states-dom";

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
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
type Answer = () => Response;
const LOST: Answer = () => {
  throw new TypeError("Failed to fetch");
};

/** The company sheet's free notes, among the tile's fields. */
const NOTES = 3;

async function main() {
  const req = Module.createRequire(import.meta.url);
  const { act, createElement: h } = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { NextIntlClientProvider } = req("next-intl") as typeof import("next-intl");
  const { AppRouterContext } = req("next/dist/shared/lib/app-router-context.shared-runtime") as typeof import("next/dist/shared/lib/app-router-context.shared-runtime");
  const { SearchParamsContext } = req("next/dist/shared/lib/hooks-client-context.shared-runtime") as typeof import("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const { ConfigForm, DEFAULT_BUSINESS } = req("../../app/[locale]/dashboard/config-form") as typeof import("../../app/[locale]/dashboard/config-form");
  const { browserVoice } = req("../../lib/voice/voice-slugs") as typeof import("../../lib/voice/voice-slugs");
  const { voiceForViewer } = req("../../lib/voice/store") as typeof import("../../lib/voice/store");
  const { DEFAULT_VOICE } = req("../../lib/voice/contract") as typeof import("../../lib/voice/contract");
  const { sheetFromBusiness } = req("../../components/bricks/knowledge/knowledge-ui") as typeof import("../../components/bricks/knowledge/knowledge-ui");
  const SHEET = sheetFromBusiness(DEFAULT_BUSINESS);
  const router = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

  for (const locale of ["fr", "en", "he"]) {
    const messages = JSON.parse(readFileSync(join(ROOT, `messages/${locale}.json`), "utf8"));
    const OURS = messages.DashboardConfig.errSaveFailed as string;
    const TITLE = messages.KnowledgeBrick.issuesTitle as string;
    const initial = {
      voiceConfig: browserVoice(voiceForViewer(DEFAULT_VOICE, false)),
      instructions: "Mock instructions",
      greetingInstructions: "",
      maxResponseTokens: 220,
      ownerWhatsapp: "",
      transferNumber: "",
      primaryLanguage: locale,
      reminderEnabled: false,
      ownerDigestEnabled: true,
      inheritAdminGlobals: true,
      personality: {},
      agentName: "Agent exemple",
      aiDisclosureEnabled: true,
      aiDisclosureText: "",
      business: DEFAULT_BUSINESS,
    };
    let answers: Record<string, Answer> = {};
    const sent: { url: string; body: Record<string, unknown> }[] = [];
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      if (init?.method !== "PUT") return json(404, {});
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      sent.push({ url, body });
      return answers[url]?.() ?? json(200, url.endsWith("company-sheet") ? { companySheet: { ...SHEET, ...(body.companySheet as object) } } : {});
    }) as typeof fetch;

    const mount = async (tile: string) => {
      const host = doc.createElement("div") as unknown as FakeElement;
      doc.body.appendChild(host as never);
      const uncaught: unknown[] = [];
      const root = createRoot(host as never, { onUncaughtError: (e) => uncaught.push(e) });
      const form = h(ConfigForm, { initial, section: "agent" } as never);
      await act(async () =>
        root.render(h(AppRouterContext.Provider, { value: router as never }, h(SearchParamsContext.Provider, { value: new URLSearchParams(`tile=${tile}`) }, h(NextIntlClientProvider, { locale, messages, timeZone: "UTC" } as never, form)))),
      );
      const settle = async () => {
        for (let k = 0; k < 10; k++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
      };
      await settle();
      const fields = () => [...host.querySelectorAll("input"), ...host.querySelectorAll("textarea")];
      return {
        uncaught,
        fields,
        /** A field's text, typed: the handler React holds is called with the new value. */
        type: async (el: FakeElement, value: string) => {
          const e = el as unknown as Record<string, { onChange: (ev: unknown) => void }>;
          await act(async () => e[Object.keys(e).find((k) => k.startsWith("__reactProps$"))!].onChange({ target: { value }, currentTarget: { value } }));
        },
        values: () => fields().map((f) => (f as unknown as { value: string }).value),
        save: async () => {
          await act(async () => void fire(host.querySelectorAll("form")[0], "submit"));
          await settle();
        },
        dock: () => host.querySelectorAll("div").find((d) => d.getAttribute("data-save-dock-bar") !== null)?.textContent ?? "THE PAGE IS GONE",
        page: () => host.textContent ?? "",
        close: () => act(async () => root.unmount()),
      };
    };
    const CONFIG = "/api/dashboard/config";
    const SHEETS = "/api/dashboard/company-sheet";

    // Each refusal in turn on one page: said, the typed text still there; the last save goes through with that same text.
    const run = async (tile: string, field: number, typed: string, url: string, cases: [string, Answer][]) => {
      const m = await mount(tile);
      await m.type(m.fields()[field], typed);
      for (const [name, answer] of cases) {
        answers = { [url]: answer };
        sent.length = 0;
        await m.save();
        const at = `${locale} ${tile}, ${name}`;
        assert.deepEqual(m.uncaught, [], `${at}: the page is still there`);
        assert.deepEqual(sent.map((r) => r.url), [url], `${at}: the save stops there`);
        assert.ok(m.dock().startsWith(OURS), `${at}: our sentence, got « ${m.dock()} »`);
        assert.ok(!/too_many_things|Unauthorized|Failed to fetch/.test(m.page()), `${at}: no code on the page`);
        assert.ok(!m.page().includes(TITLE), `${at}: no title without its list`);
        assert.equal(m.values()[field], typed, `${at}: what was typed is still there`);
      }
      answers = {};
      sent.length = 0;
      await m.save();
      assert.ok(JSON.stringify(sent.find((r) => r.url === url)?.body).includes(typed), `${locale} ${tile}: the next save carries it`);
      assert.equal(sent.at(-1)?.url, CONFIG, `${locale} ${tile}: every step done`);
      assert.ok(!m.dock().includes(OURS), `${locale} ${tile}: saved, the sentence is gone`);
      assert.equal(m.values()[field], typed);
      await m.close();
    };
    const refusals: [string, Answer][] = [
      ["an unknown code", () => json(400, { error: "too_many_things" })],
      ["signed out", () => json(401, { error: "Unauthorized" })],
      ["no code", () => json(500, {})],
      ["an unreadable answer", () => new Response("<html>", { status: 502 })],
      ["the connection lost", LOST],
    ];
    await run("persona", 0, "Exemple tapé", CONFIG, refusals);
    await run("business", NOTES, "Notes tapées", SHEETS, refusals);

    // A refusal the page knows keeps its own words: the sheet's title, with its list.
    const m = await mount("business");
    await m.type(m.fields()[NOTES], "Notes tapées");
    answers = { [SHEETS]: () => json(400, { error: "location_cap", cap: 1 }) };
    await m.save();
    assert.ok(m.dock().startsWith(TITLE), `${locale}: a known refusal reads as before`);
    await m.close();
  }
  console.log("settings-save-refused: ok");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
