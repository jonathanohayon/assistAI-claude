import { eq } from "drizzle-orm";
import { gptLiveState } from "@/lib/gpt-live";
import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api/auth-guards";
import { db } from "@/lib/db";
import { agentConfigs, outboundAgents, users } from "@/lib/db/schema";
import { decideInboundEngine, decideSalesEngine, getClientSalesOverride, NO_ENGINE_ALERT } from "@/lib/engine-override-load";
import { parseEngineOverride, salesOverrideWrite, type EngineForCall } from "@/lib/engine-override";
import { languageGuard } from "@/lib/engine-language-guard";
import { fallbackOpenaiDefault } from "@/lib/engine-language-voice";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { honouredOptions } from "@/lib/engine-resolve";
import { perMinuteDisplay, perMinuteUsdFor, type PerMinuteDisplay } from "@/lib/finance/rates";
import { getCostRates, getStoredPerMinuteUsd } from "@/lib/finance/rates-storage";
import { getMeasuredPerMinute } from "@/lib/finance/measured-per-minute-storage";
import { accountProducts } from "@/lib/products";
import { entryOf, type Product, type ProductEntry } from "@/lib/product-values";
import { outboundModel } from "@/lib/voice/serve";
import { LEGACY_DEFAULT_OPENAI_MODEL, servedModelForRetiring, servedModelOn, servedOpenaiModel } from "@/lib/openai-latest-model";

// GET /api/admin/users/[userId]/engine — ADMIN ONLY. The engine each of the
// account's products runs on, for the tenant banner, plus the account's own
// sales override (E2b) as stored. Computed with the SAME
// decide* functions the session-config handlers call (lib/engine-override-load.ts),
// so the screen and the call can't disagree. Read-only: no alert is raised
// here (the call path raises it). Explicit column picks only.
//
// Response: { userId, salesOverride, products: [{ entry, product, language, resolved, ignored?, costPerMinUsd, cost, byLanguage? }] }
//   resolved  { engine, model, source: "client" | "product" | "default", storedModel? } | null (connect: not resolved here)
//             storedModel: present only when the STORED OpenAI id is a retiring realtime id the call maps to `model`
//   ignored   { reason: "language" | "not_honoured", wanted: { source, engine, model } } — the override skipped,
//             or (reason "language") the decided engine that does not speak the language: `resolved` is then the
//             language fallback the call runs on (lib/engine-language-guard.ts)
//   languageFallback  "applied" (resolved = the fallback engine) | "none" (no engine of the order speaks it: today's kept)
//   costPerMinUsd  the per-minute rate card value for the resolved engine/model, null = unknown
//   cost           what the banner SHOWS: { usdPerMinute, source: "stored" } | { usdPerMinute, source: "code", kind: "published" | "floor" } | null
//                  (lib/finance/rates.ts perMinuteDisplay; never the flat OpenAI placeholder)
//   byLanguage     sales only, when the account's outbound agents speak several languages: one row per language
//   salesOverride  { engine, model } | null — users.sales_engine_override (ranked above the sales
//                  product override; the sales entry's source is "client" when it applies)
//
// PUT /api/admin/users/[userId]/engine — ADMIN ONLY. Body { salesOverride }:
//   { engine, model } sets it, null clears it, omitted = unchanged. A malformed
//   value or one the worker doesn't honour for sales (today: OpenAI only) →
//   400 { error: "invalid_engine_override", fields: [...] }, nothing written.
//   Unknown keys → 400 naming them. An unchanged value rewrites nothing.
//   Response: { ok: true, salesOverride }.
type Row = {
  language: string;
  /** storedModel: the stored retiring realtime id the call maps to `model` (absent otherwise; admin display only). */
  resolved: { engine: string; model: string; source: string; storedModel?: string };
  ignored?: EngineForCall["ignored"] | { reason: "language"; wanted: { source: string; engine: string; model: string } };
  languageFallback?: "applied" | "none";
  costPerMinUsd: number | null;
  /** What the admin banner SHOWS: stored, else the code's published / floor figure, else null (lib/finance/rates.ts perMinuteDisplay). */
  cost: PerMinuteDisplay | null;
};

export async function GET(_req: Request, { params }: { params: Promise<{ userId: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { userId } = await params;
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) return NextResponse.json({ error: "user_not_found" }, { status: 404 });

  const ent = await accountProducts(userId);
  const products: Product[] = ent.base ? [ent.base, ...ent.addons] : [...ent.addons];
  const [rates, storedPerMinute, measured] = await Promise.all([getCostRates(), getStoredPerMinuteUsd(), getMeasuredPerMinute()]);
  const languages = await getEngineLanguages();
  // ENGINE × LANGUAGE: the SAME pure guard as the call. The decided engine
  // doesn't speak the language → the fallback engine is shown, with
  // `ignored.reason: "language"` (noLanguageFallback: no engine speaks it).
  const row = (language: string, d: EngineForCall, product: Product, openaiModel: string): Row => {
    // The model by the SERVED engine: on OpenAI the default marker / a retiring id is the latest
    // offered (as the call, inbound and sales: rule (d), mapped before the guard decides).
    const sales = product === "sales";
    const dModel = servedModelOn(d.engine, d.model);
    const g = languageGuard({ engine: d.engine, model: dModel, openaiModel, openaiDefaultModel: fallbackOpenaiDefault(sales ? "campaign" : "inbound"), language, languages, honoured: honouredOptions(product) });
    const engine = g.kind === "fallback" ? g.engine : d.engine;
    const model = g.kind === "fallback" ? g.model : dModel;
    // VP 16/12: a STORED retiring realtime id shown with what the call serves (resolved.model): `storedModel`
    // rides next to it, only when the decided OpenAI model is shown (no language fallback) and the call maps it.
    const storedModel = d.engine === "openai" && g.kind !== "fallback" && servedModelForRetiring(d.model) === dModel ? d.model : null;
    return {
      language,
      resolved: { engine, model, source: d.source, ...(storedModel !== null ? { storedModel } : {}) },
      ...(g.kind !== "speaks"
        ? {
            ignored: { reason: "language" as const, wanted: { source: d.source, ...g.ignored.wanted } },
            languageFallback: g.kind === "fallback" ? ("applied" as const) : ("none" as const),
          }
        : d.ignored
          ? { ignored: d.ignored }
          : {}),
      costPerMinUsd: perMinuteUsdFor(rates, engine, model),
      cost: perMinuteDisplay(storedPerMinute, engine, model, undefined, measured),
    };
  };

  const out: Array<{ entry: ProductEntry; product: Product } & (Row | { resolved: null; costPerMinUsd: null; cost: null }) & { byLanguage?: Row[] }> = [];
  for (const product of products) {
    const entry = entryOf(product);
    if (product === "reception" || product === "reception_multi") {
      const [cfg] = await db
        .select({ realtimeProvider: agentConfigs.realtimeProvider, model: agentConfigs.model, primaryLanguage: agentConfigs.primaryLanguage })
        .from(agentConfigs)
        .where(eq(agentConfigs.userId, userId))
        .limit(1);
      // No row: the column default (served as OpenAI's default = the latest offered).
      const config = cfg ?? { realtimeProvider: null, model: LEGACY_DEFAULT_OPENAI_MODEL, primaryLanguage: "fr" };
      const { decision } = await decideInboundEngine(userId, config, NO_ENGINE_ALERT);
      out.push({ entry, product, ...row(config.primaryLanguage || "fr", decision, product, servedOpenaiModel(config.model)) });
    } else if (product === "sales") {
      // The call path uses each agent's language (fallback "fr", as campaign.ts).
      const agents = await db.select({ language: outboundAgents.language }).from(outboundAgents).where(eq(outboundAgents.userId, userId));
      const counts = new Map<string, number>();
      for (const a of agents) counts.set(a.language || "fr", (counts.get(a.language || "fr") ?? 0) + 1);
      const langs = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l]) => l);
      if (!langs.length) langs.push("fr");
      const rows: Row[] = [];
      for (const l of langs) {
        const { decision } = await decideSalesEngine("campaign", userId, l, { engine: "openai", model: outboundModel() }, NO_ENGINE_ALERT);
        rows.push(row(l, decision, "sales", outboundModel()));
      }
      out.push({ entry, product, ...rows[0]!, ...(rows.length > 1 ? { byLanguage: rows } : {}) });
    } else {
      // connect: the client's own agent answers; no engine override applies.
      out.push({ entry, product, resolved: null, costPerMinUsd: null, cost: null });
    }
  }
  // #671: the account page's GPT-Live switch (admin-only response).
  const [live] = await db
    .select({ realtimeProvider: agentConfigs.realtimeProvider, primaryLanguage: agentConfigs.primaryLanguage })
    .from(agentConfigs)
    .where(eq(agentConfigs.userId, userId))
    .limit(1);
  const gptLive = gptLiveState({
    stored: live?.realtimeProvider,
    hasReception: products.some((p) => p === "reception" || p === "reception_multi") && !!live,
    language: live?.primaryLanguage,
  });
  return NextResponse.json({ userId, salesOverride: await getClientSalesOverride(userId), products: out, gptLive });
}

export async function PUT(req: Request, { params }: { params: Promise<{ userId: string }> }) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const { userId } = await params;
  const body = (await req.json().catch(() => undefined)) as unknown;
  const w = salesOverrideWrite(body);
  if (!w.ok) return NextResponse.json({ error: "invalid_engine_override", fields: w.fields }, { status: 400 });
  const [u] = await db.select({ salesEngineOverride: users.salesEngineOverride }).from(users).where(eq(users.id, userId)).limit(1);
  if (!u) return NextResponse.json({ error: "user_not_found" }, { status: 404 });
  const stored = u.salesEngineOverride == null ? null : parseEngineOverride(u.salesEngineOverride);
  if (w.value === undefined) return NextResponse.json({ ok: true, salesOverride: stored });
  // An unchanged value rewrites nothing (a malformed stored value is replaced).
  const same = u.salesEngineOverride == null ? w.value === null : stored !== null && w.value !== null && stored.engine === w.value.engine && stored.model === w.value.model;
  if (!same) {
    await db
      .update(users)
      .set({ salesEngineOverride: w.value === null ? null : { engine: w.value.engine, model: w.value.model } })
      .where(eq(users.id, userId));
  }
  return NextResponse.json({ ok: true, salesOverride: w.value });
}
