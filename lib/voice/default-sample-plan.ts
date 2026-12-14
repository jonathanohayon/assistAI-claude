// SERVER-ONLY (#666): the default engine's sample plan, keyed by the stored
// voice names (lib/voice/samples.ts samplePlan). Moved out of
// lib/voice/sample-plans.ts, which an admin client chunk imports (it gets the
// count only: defaultEngineSampleCount).
import type { EngineLanguages } from "@/lib/engine-languages";
import { sampleLanguagesFor } from "@/lib/voice/sample-plans";
import { samplePlan, type SampleKey } from "@/lib/voice/samples";

/** The default engine's plan: recommended voices × styles × the languages the table allows on `openaiModel`. */
export function defaultEngineSamplePlan(table: EngineLanguages, openaiModel: string): SampleKey[] {
  return samplePlan(sampleLanguagesFor("openai", table, openaiModel));
}
