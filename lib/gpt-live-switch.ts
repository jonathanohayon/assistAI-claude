// Site switch for SERVING OpenAI GPT-Live (#671) on calls. Env GPT_LIVE_SERVED =
//   unset / anything else = off (default): no worker payload ever says
//     "openai_live"; an account that stores GPT-Live is served exactly the
//     payload an OpenAI account gets (realtimeProvider "openai", the OpenAI
//     model and fields as built);
//   "on" (trimmed, any case): lib/gpt-live.ts gptLiveServeDecision decides,
//     as before (the account's own reception, OpenAI served, fr / en).
// Same parse as PLAN_CHECKOUT (lib/plan-checkout-switch.ts): trim + lowercase,
// exactly "on" is on (PM rule 20/12: "true" / "1" are OFF).
// Server only, NEVER a NEXT_PUBLIC_ variable: a screen receives a boolean.
// The ONE reader: every path that could emit "openai_live" goes through it
// (today: lib/agent/inbound-served-engine.ts, the only emitter).

export function gptLiveServed(env: Record<string, string | undefined> = process.env): boolean {
  return (env.GPT_LIVE_SERVED ?? "").trim().toLowerCase() === "on";
}
