// Voice brick — ADMIN-ONLY engine mapping. Imported only by
// VoiceAdminFields (loaded with next/dynamic for admins), so supplier names
// never reach a tenant's bundle.

import { ADMIN_ENGINE_OPTIONS, type AdminEngineOptionId } from "@/lib/realtime-provider";
import type { Voice } from "@/lib/voice/contract";
import { followsLatestOpenaiModel } from "@/lib/openai-default-model";

export { ADMIN_ENGINE_OPTIONS };

/** Which admin engine option a voice is on ("custom" = a model outside the list). */
export function engineOptionOf(v: Pick<Voice, "engine" | "advanced">): AdminEngineOptionId | "custom" {
  if (v.engine === "gemini") return "gemini";
  if (v.engine === "xai") return "xai";
  const model = v.advanced.model;
  // null / the column default marker = OpenAI's default (the latest offered model).
  if (followsLatestOpenaiModel(model)) return "openai-default";
  if (model === "gpt-realtime-2.1") return "openai-2.1";
  return "custom";
}

/** Patch for picking an admin engine option. OpenAI default = engine "auto", model null (the latest offered). */
export function engineOptionPatch(id: AdminEngineOptionId): Partial<Pick<Voice, "engine">> & {
  advanced: { model: string | null };
} {
  switch (id) {
    case "openai-default":
      return { engine: "auto", advanced: { model: null } };
    case "openai-2.1":
      return { engine: "openai", advanced: { model: "gpt-realtime-2.1" } };
    case "gemini":
      return { engine: "gemini", advanced: { model: null } };
    case "xai":
      return { engine: "xai", advanced: { model: null } };
  }
}
