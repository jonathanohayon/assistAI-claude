// Prints today's value and the latest offered OpenAI model, as the web resolves
// them (lib/openai-latest-model.ts, i.e. tamara-voice), one per line:
//   <LEGACY_DEFAULT_OPENAI_MODEL>
//   <latestOpenaiModel()>
// For scripts/openai-latest-model-db.sh (no id is typed in the shell).
import { LEGACY_DEFAULT_OPENAI_MODEL, latestOpenaiModel } from "../../../../lib/openai-latest-model";

console.log(LEGACY_DEFAULT_OPENAI_MODEL);
console.log(latestOpenaiModel());
