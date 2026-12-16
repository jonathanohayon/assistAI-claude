// « Nothing reception has today may be lost » (VP's merge rule), as a RENDER test, not a reading:
//   the reception mount (ReceptionVoiceModule → VoiceModule, its admin descriptors from the admin kit) and TODAY's
//   VoiceBrick (its admin chunks VoiceAdminFields / VoiceSamplesAdmin drawn too) are rendered with the SAME admin +
//   developer-mode fixture (every disclosure's panel is in the markup: closed panels stay mounted, hidden); the
//   ordered control identities (role + accessible name) are extracted per section — top / « Plus de réglages » /
//   « Réglages développeur » (with the admin descriptors) — and compared:
//     - every control VoiceBrick has today must have its counterpart in the module's same section (else RED, listed);
//     - those counterparts come in TODAY's order (else RED);
//     - the module's own additions (e.g. the mic test card's button) are listed, allowed.
//   Presence controls: a planted swap of two controls → RED; a planted removal → RED naming the lost control.
// Mock data only (example.com). Run with:  npx tsx scripts/tests/voice-module-reception-order.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";

import { ReceptionVoiceModule } from "../../components/bricks/voice/ReceptionVoiceModule";
import { createReceptionAdminKit } from "../../components/bricks/voice/reception-admin-fields";
import { RECEPTION_OPTION_MATCH } from "../../components/bricks/voice/reception-engine-costs";
import { CLIENT_DEFAULT_VOICE, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { VoiceBrick } from "../../components/bricks/voice/VoiceBrick";
import { DEFAULT_VOICE } from "../../lib/voice/contract";
import { fakeDynamicProps } from "./lib/fake-next-dynamic";

const ROOT = new URL("../../", import.meta.url).pathname;
const messages = JSON.parse(readFileSync(join(ROOT, "messages/fr.json"), "utf8"));
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;

// ── The control extractor: role + accessible name, in document order ────────────────────────────────────────────
export interface Control {
  role: string;
  name: string;
}
const strip = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
export function controls(html: string): Control[] {
  const labelFor = new Map<string, string>();
  for (const m of html.matchAll(/<label[^>]*\bfor="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g)) labelFor.set(m[1], strip(m[2]));
  const textOfId = (id: string) => {
    const m = new RegExp(`<([a-z0-9]+)[^>]*\\bid="${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html);
    return m ? strip(m[2]) : "";
  };
  const out: Control[] = [];
  for (const m of html.matchAll(/<(select|input|textarea|button|a)\b([^>]*)>/g)) {
    const [, tag, attrs] = m;
    const at = (k: string) => new RegExp(`\\b${k}="([^"]*)"`).exec(attrs)?.[1];
    const type = at("type");
    if (tag === "input" && type === "hidden") continue;
    let name = at("aria-label") ?? "";
    if (!name && at("aria-labelledby")) name = at("aria-labelledby")!.split(/\s+/).map(textOfId).join(" ").trim();
    if (!name && at("id") && labelFor.has(at("id")!)) name = labelFor.get(at("id")!)!;
    if (!name && (tag === "button" || tag === "a")) {
      const end = html.indexOf(`</${tag}>`, m.index!);
      name = strip(html.slice(m.index! + m[0].length, end));
    }
    if (!name) {
      // An input inside its <label> (implicit label).
      const before = html.slice(0, m.index!);
      const open = before.lastIndexOf("<label");
      if (open >= 0 && before.indexOf("</label>", open) < 0) name = strip(html.slice(open, html.indexOf("</label>", m.index!)).replace(/<label[^>]*>/, ""));
    }
    const role =
      at("role") ??
      (tag === "select"
        ? "combobox"
        : tag === "textarea"
          ? "textbox"
          : tag === "a"
            ? "link"
            : tag === "button"
              ? "button"
              : type === "range"
                ? "slider"
                : type === "number"
                  ? "spinbutton"
                  : type === "checkbox"
                    ? "checkbox"
                    : "textbox");
    out.push({ role, name });
  }
  return out;
}
const key = (c: Control) => `${c.role} « ${c.name} »`;

/** Splits a control list at the two disclosure buttons: top / more / developer. */
export function sections(list: Control[]): Record<"top" | "more" | "developer", Control[]> {
  const i = list.findIndex((c) => c.role === "button" && c.name === "Plus de réglages");
  const j = list.findIndex((c) => c.role === "button" && c.name === "Réglages développeur");
  assert.ok(i >= 0 && j > i, `both disclosures found (${i}, ${j})`);
  return { top: list.slice(0, i), more: list.slice(i + 1, j), developer: list.slice(j + 1) };
}

/** Today's controls vs the module's in one section: the lost ones, whether the kept ones keep today's order, the additions. */
export function compare(today: Control[], mod: Control[]): { lost: string[]; order: boolean; added: string[] } {
  const pool = mod.map(key);
  const lost: string[] = [];
  for (const k of today.map(key)) {
    const at = pool.indexOf(k);
    if (at < 0) lost.push(k);
    else pool.splice(at, 1);
  }
  const todayKeys = today.map(key);
  const counts = new Map<string, number>();
  for (const k of todayKeys) counts.set(k, (counts.get(k) ?? 0) + 1);
  const kept: string[] = [];
  for (const k of mod.map(key)) {
    const n = counts.get(k) ?? 0;
    if (n > 0) {
      kept.push(k);
      counts.set(k, n - 1);
    }
  }
  const expected = todayKeys.filter((k) => !lost.includes(k));
  return { lost, order: JSON.stringify(kept) === JSON.stringify(expected), added: pool };
}

// ── The fixture: an admin viewing account u1, developer mode on, every optional control visible ─────────────────
const COST = { usdPerMinute: 0.05, source: "code", kind: "published" };
const FLOOR = { usdPerMinute: 0.02, source: "code", kind: "floor" }; // « dès ≈ » → the « Finance » link shows
const COSTS = { "openai-default": FLOOR, "openai-2.1": COST, gemini: COST, xai: COST };
const GPT_LIVE = { on: false, servable: true, cost: COST };
const VOICE = {
  ...CLIENT_DEFAULT_VOICE,
  ...DEFAULT_VOICE,
  voiceId: "liat",
  style: "warm",
  pace: "fast", // off Normal → « Réinitialiser » shows
  keyTerms: ["kératine"],
  pronunciations: [{ term: "SPA", sayAs: "spa" }],
  advanced: { ...DEFAULT_VOICE.advanced, openaiTurnMode: "semantic_vad", voiceOverrides: { gemini: "mock-voice-g" } },
} as unknown as ClientVoice;

async function render(el: ReactNode): Promise<string> {
  const tree = createElement(Intl, { locale: "fr", messages, timeZone: "UTC" }, el);
  // 1. A prerender WAITS for the lazy admin chunks (next/dynamic faked as React.lazy, the module's React.lazy);
  // 2. then a plain render draws them in place (a resolved lazy renders synchronously): the final DOM order.
  const { prelude } = await prerenderToNodeStream(tree);
  for await (const chunk of prelude) void chunk;
  return renderToStaticMarkup(tree);
}
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

async function main() {
  console.log("voice module × reception: today's VoiceBrick control order, nothing lost");

  // TODAY: VoiceBrick, its admin chunks handed the prices / GPT-Live state they would fetch.
  fakeDynamicProps.VoiceAdminFields = { engineCosts: COSTS, gptLive: GPT_LIVE };
  const brickHtml = await render(createElement(VoiceBrick, { value: VOICE, onChange() {}, isAdmin: true, asUserId: "u1", showPace: true, primaryLanguage: "fr" }));

  // THE MOUNT: ReceptionVoiceModule, its admin kit over the SAME data (mocked fetch).
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url === "/api/admin/product-catalogue")
      return json({
        engineOptions: { reception: { options: Object.entries(RECEPTION_OPTION_MATCH).map(([id, m]) => ({ ...m, cost: COSTS[id as keyof typeof COSTS] })) } },
      });
    if (url.startsWith("/api/admin/users/")) return json({ gptLive: GPT_LIVE });
    if (url === "/api/voice/samples") return json({ samples: [], admin: { engines: {} } });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const kit = createReceptionAdminKit({ locale: "fr", messages, asUserId: "u1", primaryLanguage: "fr", opened: VOICE, fetchFn });
  await settle();
  const moduleHtml = await render(
    createElement(ReceptionVoiceModule, {
      value: VOICE,
      onChange() {},
      isAdmin: true,
      asUserId: "u1",
      primaryLanguage: "fr",
      developerMode: true,
      adminKit: kit,
      startTest: async () => {
        throw new Error("mock: no test transport");
      },
    }),
  );
  kit.dispose();
  // The module's panel only: the mic test card (a column of its own, new) is listed apart.
  const cut = moduleHtml.indexOf("data-voice-test-column");
  assert.ok(cut > 0, "the test column is found");
  const today = sections(controls(brickHtml));
  const mod = sections(controls(moduleHtml.slice(0, cut)));
  const testCard = controls(moduleHtml.slice(cut));

  // Sensors: each section saw real controls (an empty extraction would pass vacuously).
  assert.ok(today.top.length >= 10 && today.more.length >= 6 && today.developer.length >= 15, `today's sections read: ${today.top.length}/${today.more.length}/${today.developer.length}`);
  for (const must of ["combobox « Moteur vocal »", "link « Page du compte »", "link « Finance »", "button « Générer les extraits de voix »", "spinbutton « Silence avant de raccrocher »", "combobox « Empressement »"])
    assert.ok(today.developer.map(key).includes(must), `sensor: today's developer section has ${must}`);
  assert.ok(today.top.map(key).includes("button « Réinitialiser »") && today.more.map(key).some((k) => k.startsWith("textbox")), "sensor: reset + the level-2 text fields");

  for (const s of ["top", "more", "developer"] as const) {
    const r = compare(today[s], mod[s]);
    assert.deepEqual(r.lost, [], `${s}: controls VoiceBrick has today with NO counterpart in the module`);
    assert.ok(r.order, `${s}: today's order\n today: ${today[s].map(key).join(" | ")}\n module: ${mod[s].map(key).join(" | ")}`);
    console.log(`  ✓ ${s}: ${today[s].length} controls of today, all present, in today's order${r.added.length ? `; module additions: ${r.added.join(", ")}` : ""}`);
  }
  console.log(`  ✓ the mic test card (new, beside the panel): ${testCard.map(key).join(", ")}`);

  // Presence controls: a planted swap and a planted removal are caught, naming the control.
  const dev = mod.developer;
  const a = dev.findIndex((c) => c.name === "Moteur vocal");
  const b = dev.findIndex((c) => c.name === "Indice de langue");
  const swapped = [...dev];
  [swapped[a], swapped[b]] = [swapped[b], swapped[a]];
  assert.equal(compare(today.developer, swapped).order, false, "RED: two controls swapped");
  const removed = dev.filter((c) => c.name !== "Finance");
  assert.deepEqual(compare(today.developer, removed).lost, ["link « Finance »"], "RED: a lost control is named");
  const topSwap = [...mod.top];
  const p = topSwap.findIndex((c) => c.name === "Chaleureux");
  const q = topSwap.findIndex((c) => c.name === "Rythme de parole");
  [topSwap[p], topSwap[q]] = [topSwap[q], topSwap[p]];
  assert.equal(compare(today.top, topSwap).order, false, "RED: a swap in the top section");
  console.log("  ✓ presence: a planted swap → RED; a planted removal → RED naming « Finance »");

  console.log("\nvoice-module-reception-order: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
