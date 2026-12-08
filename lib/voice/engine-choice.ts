// M3: the engine OPTIONS a vox developer can pick for an agent, and the
// public name of the model a call sends. SERVER-ONLY (it imports the
// tamara-voice catalogue, which names suppliers and model ids).
//
//   - An option = one (engine, model) pair of tamara-voice OFFERED_MODELS
//     (offeredModels per engine; gemini offers none while experimental, so
//     it is hidden). Its key (OptionKey) is OPAQUE: a server-mapped hash of
//     the pair, never the supplier; its group (GroupKey) the hash of the
//     engine. "auto" (« Comme le compte ») is not an option key.
//   - The display of a model = MODEL_DISPLAY's row for the model id AS THE
//     CALL SENDS IT ({ supplier, name, version }, known: true); an id without
//     a row → supplier / name / version "", known: false, raw = the id (the
//     screen shows the raw id, never a guessed name) and ONE admin-only
//     warning per model id per UTC day (lib/voice/unknown-model-event.ts).
// The web never types a supplier or model name: they come from the catalogue.

import { createHash } from "node:crypto";

import { MODEL_DISPLAY, modelDisplay, offeredModels } from "tamara-voice/catalogue";

import { REALTIME_PROVIDERS, type RealtimeProvider } from "@/lib/realtime-provider";

/** An offered (engine, model) pair. */
export type EnginePair = { engine: RealtimeProvider; model: string };

/** The public name of a served model (the browser's fields, vox only). */
export type ServedDisplay = { supplier: string; name: string; version: string; known: boolean; raw: string };

/** The opaque key of an (engine, model) option: "o" + 12 hex of sha256. Never names either. */
export function optionKeyFor(engine: RealtimeProvider, model: string): string {
  return `o${createHash("sha256").update(`engine-option|engine:${engine}|model:${model}`).digest("hex").slice(0, 12)}`;
}

/** The opaque key of an engine (the options' group): "g" + 12 hex of sha256. */
export function groupKeyFor(engine: RealtimeProvider): string {
  return `g${createHash("sha256").update(`engine-group|engine:${engine}`).digest("hex").slice(0, 12)}`;
}

/** The offered pairs, in REALTIME_PROVIDERS order (openai, gemini, xai), each engine's models in catalogue order. */
export function offeredEnginePairs(): EnginePair[] {
  return REALTIME_PROVIDERS.flatMap((engine) => offeredModels(engine).map((model) => ({ engine, model })));
}

/** Tests: the unknown-model sink (default: the deduped admin-only event). */
let unknownSink: (model: string) => void = (model) => {
  void (async () => {
    try {
      const { recordUnknownModel } = await import("@/lib/voice/unknown-model-event");
      await recordUnknownModel(model);
    } catch {
      // Fail-open: a warning never changes nor fails the view.
    }
  })();
};

/** Tests: replace the unknown-model sink; returns the function that restores the previous one. */
export function setUnknownModelSink(next: (model: string) => void): () => void {
  const prev = unknownSink;
  unknownSink = next;
  return () => {
    unknownSink = prev;
  };
}

/** The display of the model id a call sends. An unknown id → raw, known false, and the warning (never throws). */
export function servedDisplay(model: string): ServedDisplay {
  const d = Object.prototype.hasOwnProperty.call(MODEL_DISPLAY, model) ? MODEL_DISPLAY[model] : undefined;
  if (d && modelDisplay(model).known) return { supplier: d.supplier, name: d.name, version: d.version, known: true, raw: model };
  try {
    unknownSink(model);
  } catch {
    // A failing sink never reaches the view.
  }
  return { supplier: "", name: "", version: "", known: false, raw: model };
}
