// The described admin fields (components/bricks/voice/reception-admin-fields.ts) over mocked data, for the units that
// rendered VoiceAdminFields with injected prices / GPT-Live state (VoiceAdminFields was deleted with VoiceBrick; the
// kit draws the same block from the same sources). No network: every request goes to a mocked fetch, the catalogue
// load is a stub. Mock data only.
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { AdminField, AdminFieldSet } from "../../../components/voice-module/types";
import { createReceptionAdminKit } from "../../../components/bricks/voice/reception-admin-fields";
import { RECEPTION_OPTION_MATCH } from "../../../components/bricks/voice/reception-engine-costs";
import type { ClientVoice } from "../../../components/bricks/voice/voice-client";

const ROOT = new URL("../../../", import.meta.url).pathname;
const messagesFor = (l: string) => JSON.parse(readFileSync(join(ROOT, `messages/${l}.json`), "utf8"));

export interface KitFixture {
  voice: ClientVoice;
  /** Per option id; a key absent = the option has no `cost` key (no price). */
  engineCosts?: Record<string, unknown>;
  /** The catalogue's raw 200 body (wins over engineCosts). */
  catalogueBody?: unknown;
  gptLive?: unknown;
  asUserId?: string | null;
  locale?: string;
  primaryLanguage?: string | null;
  saved?: ClientVoice;
  models?: string[];
}

/** The kit's descriptors once its loads settled, plus the requests it made. */
export async function kitDescriptors(fx: KitFixture): Promise<{ set: AdminFieldSet; requests: string[] }> {
  const requests: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url === "/api/admin/product-catalogue" && fx.catalogueBody !== undefined) return json(fx.catalogueBody);
    if (url === "/api/admin/product-catalogue")
      return fx.engineCosts
        ? json({
            engineOptions: {
              reception: {
                options: Object.entries(RECEPTION_OPTION_MATCH)
                  .filter(([id]) => id in fx.engineCosts!)
                  .map(([id, m]) => ({ ...m, cost: fx.engineCosts![id] })),
              },
            },
          })
        : new Response("{}", { status: 500 });
    if (url.startsWith("/api/admin/users/")) return fx.gptLive ? json({ gptLive: fx.gptLive }) : new Response("{}", { status: 404 });
    if (url === "/api/voice/samples") return json({ samples: [], admin: { engines: {} } });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const locale = fx.locale ?? "fr";
  const kit = createReceptionAdminKit({
    locale,
    messages: messagesFor(locale),
    asUserId: fx.asUserId ?? null,
    primaryLanguage: fx.primaryLanguage ?? "fr",
    opened: fx.voice,
    fetchFn,
    loadCatalog: (on) => {
      on({ models: (fx.models ?? []).map((id) => ({ id, provider: "openai" })) } as never);
      return () => {};
    },
  });
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  const set = kit.fields(fx.voice, fx.saved);
  kit.dispose();
  return { set, requests };
}

/** A note's whole sentence (text + link label + after), as the module draws it. */
export const noteText = (f: AdminField | undefined): string =>
  f && f.type === "note" ? `${f.text}${f.link ? f.link.label : ""}${f.after ?? ""}` : "";
export const field = (set: AdminFieldSet, id: string): AdminField | undefined => [...set.fields, ...(set.tail ?? [])].find((f) => f.id === id);
