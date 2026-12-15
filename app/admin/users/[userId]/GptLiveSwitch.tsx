"use client";

// #671 ADMIN-ONLY: the account's GPT-Live switch, in the engine panel of the
// tenant banner (EngineOverridePanel). Never imported by a tenant page.
//   - THE switch (components/bricks/Switch.tsx). Its state is the SERVER's (GET /api/admin/users/[id]/engine `gptLive`):
//     after a save the panel re-reads it (onSaved); a click never sets it.
//   - ON = PUT /api/admin/configs/[id] { realtimeProvider: "openai_live" },
//     OFF = { realtimeProvider: "openai" } (stores NULL, as before). Alone in
//     the body (next to voiceConfig it is a 400 conflict).
//   - Not servable (no reception, or a Hebrew account) → disabled, the reason
//     as text beside it. A refused save → the server's reason near the
//     switch; the state stays the server's (nothing to roll back).
//   - The VP line under it, always visible; the price from the server's
//     `cost` (the shared formatter), never a typed figure.

import { useEffect, useState, useTransition } from "react";

import { Switch } from "@/components/bricks/Switch";

import type { GptLiveBanner } from "@/app/admin/engine-override/engine-ui";
import { GPT_LIVE_ADMIN_LINE, GPT_LIVE_ANCHOR, GPT_LIVE_COPY, GPT_LIVE_SERVED, gptLivePriceLabel } from "@/lib/gpt-live-copy";

type SaveError = keyof Omit<typeof GPT_LIVE_COPY.saveError, "generic"> | { status: number };

/** The readable line for a refused save. */
export function gptLiveSaveErrorLine(e: SaveError): string {
  if (typeof e === "object") return GPT_LIVE_COPY.saveError.generic(e.status);
  return GPT_LIVE_COPY.saveError[e];
}

/** PUT the switch; the readable error, or null when saved. */
export async function saveGptLive(fetchFn: typeof fetch, userId: string, on: boolean): Promise<string | null> {
  let res: Response;
  try {
    res = await fetchFn(`/api/admin/configs/${encodeURIComponent(userId)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ realtimeProvider: on ? "openai_live" : "openai" }),
    });
  } catch {
    return gptLiveSaveErrorLine("network");
  }
  if (res.ok) return null;
  const json = (await res.json().catch(() => null)) as { error?: unknown } | null;
  const code = json?.error;
  if (code === "engine_language_unsupported" || code === "voice_config_conflict") return gptLiveSaveErrorLine(code);
  return gptLiveSaveErrorLine({ status: res.status });
}

export function GptLiveSwitch({
  userId,
  state,
  onSaved,
  fetchFn,
  initialError = null,
  served = GPT_LIVE_SERVED,
}: {
  /** Does the worker serve GPT-Live yet (lib/gpt-live-copy.ts GPT_LIVE_SERVED)? Tests pass both. */
  served?: boolean;
  userId: string;
  state: GptLiveBanner;
  onSaved?: () => void;
  fetchFn?: typeof fetch;
  /** Tests / captures: start with this error shown. */
  initialError?: string | null;
}) {
  const [error, setError] = useState<string | null>(initialError);
  const [isPending, startTransition] = useTransition();
  // ON only when the account can take it AND the worker serves it; OFF is always possible.
  const disabled = isPending || (!state.on && (!state.servable || !served));
  const price = gptLivePriceLabel(state.cost, "fr");
  const reasonId = `${GPT_LIVE_ANCHOR}-reason`;
  const labelId = `${GPT_LIVE_ANCHOR}-label`;
  // The reception block's pointer links to #gpt-live: once the switch EXISTS (its state can arrive after the
  // panel mounted), open its panel and bring it into view. Once per mount.
  useEffect(() => {
    if (window.location.hash !== `#${GPT_LIVE_ANCHOR}`) return;
    const el = document.getElementById(GPT_LIVE_ANCHOR);
    const panel = el?.closest("details");
    if (panel) panel.open = true;
    el?.scrollIntoView({ block: "center" });
  }, []);

  const toggle = () => {
    setError(null);
    startTransition(async () => {
      const e = await saveGptLive(fetchFn ?? fetch, userId, !state.on);
      if (e) setError(e);
      else onSaved?.();
    });
  };

  return (
    <div id={GPT_LIVE_ANCHOR} data-gpt-live className="mt-2 rounded-xl bg-white/70 px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        {/* THE switch (components/bricks/Switch.tsx), named by the visible label. */}
        <Switch
          aria-labelledby={labelId}
          checked={state.on}
          disabled={disabled}
          busy={isPending}
          aria-describedby={!state.servable && state.reason ? reasonId : undefined}
          onCheckedChange={toggle}
        />
        <span id={labelId} data-gpt-live-label className="min-w-0 font-medium">
          {GPT_LIVE_COPY.switchLabel}
        </span>
        <span data-gpt-live-price className="min-w-0 text-[#475569]">
          · {price}
        </span>
      </div>
      {!served && !state.on && (
        <p data-gpt-live-not-served className="mt-1 font-semibold text-[#b45309]">
          {GPT_LIVE_COPY.notServedYet}
        </p>
      )}
      {!state.servable && state.reason && (
        <p id={reasonId} data-gpt-live-reason className="mt-1 font-semibold text-[#b45309]">
          {GPT_LIVE_COPY.notServable[state.reason]}
        </p>
      )}
      <p data-gpt-live-line className="mt-1 text-xs text-[#475569]">
        {GPT_LIVE_ADMIN_LINE.fr}
      </p>
      {error && (
        <p role="alert" data-gpt-live-error className="mt-1 font-semibold text-[#b91c1c]">
          {error}
        </p>
      )}
    </div>
  );
}
