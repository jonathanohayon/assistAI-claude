// The public names of the engines a mic test can run on, by the worker's code
// (its { type: "test_engine", requested, engine } message). SERVER-ONLY: the
// test's 200 carries them, so no supplier word sits in the page's code; the
// page only looks a received code up here (an unknown code = no line).
//
// WITHOUT the version: after a fallback the worker runs the account's own
// OpenAI model, whose version this list cannot know.
// Only while the engine choice is on (VOX_ENGINE_CHOICE): off, the page names
// no engine anywhere, so the answer is today's. Never throws (null = no names).
import { gptLiveServed } from "@/lib/gpt-live-switch";
import { defaultOpenaiModel } from "@/lib/openai-latest-model";
import { REALTIME_PROVIDER_MODEL, REALTIME_PROVIDERS } from "@/lib/realtime-provider";
import { GPT_LIVE_PAIR, servedDisplay } from "@/lib/voice/engine-choice";
import { voxEngineChoiceEnabled } from "@/lib/voice/engine-choice-switch";

export function testEngineNames(env: Record<string, string | undefined> = process.env): Record<string, string> | null {
  if (!voxEngineChoiceEnabled(env)) return null;
  try {
    const pairs: [string, string][] = REALTIME_PROVIDERS.map((e) => [e, e === "openai" ? defaultOpenaiModel() : REALTIME_PROVIDER_MODEL[e]]);
    if (gptLiveServed(env)) pairs.push([GPT_LIVE_PAIR.engine, GPT_LIVE_PAIR.model]);
    const out: Record<string, string> = {};
    for (const [code, model] of pairs) {
      const d = servedDisplay(model);
      if (d.known) out[code] = `${d.supplier} · ${d.name}`;
    }
    return out;
  } catch {
    return null;
  }
}
