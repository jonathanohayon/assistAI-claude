// M3, the vox engine row: the browser side of the view's engine choice
// (lib/voice/connector-voice-view.ts, toBrowserView, vox only, VOX_ENGINE_CHOICE=on).
// Client-safe: TYPE imports only; no data, no supplier word.
//   engineChoice: { current: "auto" | OptionKey, autoMeans: OptionKey, options[], storedMismatch }
//     options[] = { key, group, supplier, name, version, known, raw, languages }
//   byOption: { [OptionKey | "auto"]: { byLanguage } }   today's byLanguage shape per option, each entry
//                                                       + `served` (the engine a call in that language is
//                                                       served on); byOption.auto.byLanguage = today's list
// OptionKey = "o" + 12 hex, GroupKey = "g" + 12 hex: OPAQUE (never the supplier id).
// The ONLY supplier / model words are the ServedDisplay fields (supplier, name,
// version, raw) of options[], byOption.*.byLanguage.*.served and
// storedMismatch.served: scripts/tenant-bundle-match.mjs admits them for
// components/vox/EngineSelect.tsx (its root carries data-vx-engine-select) and
// those field paths only.
import type { BrowserVoiceView, EngineChoiceView, EngineOptionView, VoiceLanguageEntry } from "@/lib/voice/connector-voice-view";
import type { ServedDisplay } from "@/lib/voice/engine-choice";
import type { EngineCost } from "@/lib/admin-engine-cost";

/** Opaque: one engine + model ("o" + 12 hex). */
export type OptionKey = string;
/** Opaque: one engine ("g" + 12 hex). */
export type GroupKey = string;

/** An engine + model's display name: « {supplier} · {name} {version} », or `raw` as is when unknown. */
export type EngineName = ServedDisplay;
/**
 * An option, plus its per-minute cost (issue #670): tamaraVlad's
 * EngineOptionView.cost (#680, branch feat/per-minute-estimates @ 3527cb1e),
 * the same path and shape from both routes: GET
 * /api/admin/users/[userId]/connectors/[id]/voice (the admin viewer), and GET
 * /api/vox/connectors/[id]/voice WHEN THE SESSION IS AN ADMIN (users.role,
 * server-side); absent for any other session. Absent → no price at all;
 * null → « prix inconnu » (lib/admin-engine-cost.ts).
 */
export type EngineOption = EngineOptionView & { cost?: EngineCost | null };
export type EngineChoice = EngineChoiceView;
/** One language entry of an option (its `served` is set under byOption). */
export type OptionLanguageEntry = VoiceLanguageEntry;
export type ByOption = NonNullable<BrowserVoiceView["byOption"]>;

/** What an engine name reads as: « {supplier} · {name} {version} », or `raw` as is when unknown. */
export function optionText(o: EngineName): string {
  return o.known ? `${o.supplier} · ${o.name} ${o.version}` : o.raw;
}

/** The hint's model: the engine a call in the DRAFT language is served on « as the account »; null = none. */
export function servedNow(byOption: ByOption, language: string | null): EngineName | null {
  return language ? (byOption.auto?.byLanguage[language as keyof ByOption[string]["byLanguage"]]?.served ?? null) : null;
}

/** The options grouped by engine, in their order: a group of one = one row; several = listed together. */
export function engineGroups(choice: EngineChoice): { group: GroupKey; options: EngineOption[] }[] {
  const out: { group: GroupKey; options: EngineOption[] }[] = [];
  for (const o of choice.options) {
    const g = out.find((x) => x.group === o.group);
    if (g) g.options.push(o);
    else out.push({ group: o.group, options: [o] });
  }
  return out;
}

/** What « Comme le compte » means today (its option), or null. */
export function autoMeansOption(choice: EngineChoice): EngineOption | null {
  return choice.options.find((o) => o.key === choice.autoMeans) ?? null;
}

/** The languages a choice speaks ("auto": the option it means today). */
export function optionLanguages(choice: EngineChoice, key: "auto" | OptionKey): string[] {
  const o = key === "auto" ? autoMeansOption(choice) : choice.options.find((x) => x.key === key);
  return o?.languages ?? [];
}
