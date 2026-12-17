// The shared fixture of the voice « nothing lost » units (moved from scripts/tests/voice-module-reception-order.test.ts):
// one voice with every optional control visible, the admin prices / GPT-Live state, a mocked fetch for the admin kit,
// and the two-step render (a prerender waits for the lazy admin chunks, then a plain render draws the final DOM).
// Import scripts/tests/lib/voice-order-harness.ts FIRST in the unit. Mock data only.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextIntlClientProvider } from "next-intl";
import { createElement, type ComponentType, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { prerenderToNodeStream } from "react-dom/static";

import { DisclosurePrimed } from "../../../components/voice-module/Disclosure";
import { createReceptionAdminKit, type ReceptionAdminKit } from "../../../components/bricks/voice/reception-admin-fields";
import { RECEPTION_OPTION_MATCH } from "../../../components/bricks/voice/reception-engine-costs";
import { CLIENT_DEFAULT_VOICE, type ClientVoice } from "../../../components/bricks/voice/voice-client";
import { DEFAULT_VOICE } from "../../../lib/voice/contract";
import type { TodayRecord } from "./voice-order";

const ROOT = new URL("../../../", import.meta.url).pathname;
export const messages = JSON.parse(readFileSync(join(ROOT, "messages/fr.json"), "utf8"));
const Intl = NextIntlClientProvider as unknown as ComponentType<{ locale: string; messages: unknown; timeZone?: string; children?: ReactNode }>;

export const TODAY_PATH = join(ROOT, "scripts/tests/fixtures/voice-brick-controls/today.json");
export const readToday = (): TodayRecord => JSON.parse(readFileSync(TODAY_PATH, "utf8"));

export const COST = { usdPerMinute: 0.05, source: "code", kind: "published" };
const FLOOR = { usdPerMinute: 0.02, source: "code", kind: "floor" }; // « dès ≈ » → the « Finance » link shows
export const COSTS = { "openai-default": FLOOR, "openai-2.1": COST, gemini: COST, xai: COST };
export const GPT_LIVE = { on: false, servable: true, cost: COST };
/** Every optional control visible (pace off Normal → « Réinitialiser »; a key term; a pronunciation). */
export const VOICE = {
  ...CLIENT_DEFAULT_VOICE,
  ...DEFAULT_VOICE,
  voiceId: "liat",
  style: "warm",
  pace: "fast",
  keyTerms: ["kératine"],
  pronunciations: [{ term: "SPA", sayAs: "spa" }],
  advanced: { ...DEFAULT_VOICE.advanced, openaiTurnMode: "semantic_vad", voiceOverrides: { gemini: "mock-voice-g" } },
} as unknown as ClientVoice;
/** The « wow » preview's own state: the default voice. */
export const WOW_VOICE: ClientVoice = CLIENT_DEFAULT_VOICE;

// Q3 (VP item 9): the admin chunk now mounts on the developer disclosure's FIRST OPEN; a server render cannot click,
// so the order units render with DisclosurePrimed (the lazy children mounted, the disclosure still closed): the same
// markup as before Q3, where it mounted with the module.
export async function render(el: ReactNode): Promise<string> {
  const tree = createElement(DisclosurePrimed.Provider, { value: true }, createElement(Intl, { locale: "fr", messages, timeZone: "UTC" }, el));
  const { prelude } = await prerenderToNodeStream(tree);
  for await (const chunk of prelude) void chunk;
  return renderToStaticMarkup(tree);
}
export const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
};

/** The admin kit over the SAME data the old admin chunks were handed (mocked fetch). */
export async function adminKit(opened: ClientVoice = VOICE): Promise<ReceptionAdminKit> {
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
  const kit = createReceptionAdminKit({ locale: "fr", messages, asUserId: "u1", primaryLanguage: "fr", opened, fetchFn });
  await settle();
  return kit;
}
