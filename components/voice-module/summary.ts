// THE voice summary STRING (Q1 spec item 6; Q2, VP 17/12: one source), for a HOST to show where the panel is closed or
// titled (reception's tile subtitle and hero line: « Liat · Normal »):
//   voice · style · rhythm · language
// NO gender. An unset rhythm reads « Normal » (the pace's null = the stored default, Normal on both sites). A part
// hidden by a capability (or unset: no preset, a language that does not resolve) is OMITTED with its separator: the
// string never shows « — ». The module draws NO summary line of its own any more (VP: each fact once; every part is
// already on its own row in the panel: the cards, the chips, the pace row, the language row).
import { vmText } from "./messages";
import { paceIndex } from "./style-edits";
import { PACE_WORD_KEYS, STYLE_MESSAGES } from "./style-messages";
import type { VoiceModuleProps } from "./types";

export type SummaryProps = Pick<VoiceModuleProps, "locale" | "capabilities" | "voices" | "languages" | "value" | "currentVoiceOutsideList">;

/** The parts, in order (pure: the units read it). */
export function summaryParts(props: SummaryProps): string[] {
  const { locale, capabilities, value } = props;
  const out: string[] = [];
  // The voice cards hidden (capability voiceChoice false: vox's lend-voice role) → no voice name either.
  if (capabilities.voiceChoice !== false) {
    const card = props.voices.find((v) => v.id === value.voiceId);
    const outside = props.currentVoiceOutsideList;
    const voice = card?.name || outside?.name || (outside ? vmText(locale, outside.gender === "male" ? "unnamedMale" : "unnamedFemale") : "");
    if (voice) out.push(voice);
  }
  const words = STYLE_MESSAGES[locale] ?? STYLE_MESSAGES.fr;
  if (capabilities.presets && value.preset !== null) out.push(words.preset[value.preset]);
  if (capabilities.pace) out.push(words.pace[PACE_WORD_KEYS[paceIndex(value.pace)] ?? "normal"]);
  if (capabilities.languageRow && value.language !== null) {
    const label = (props.languages ?? []).find((o) => o.id === value.language)?.label;
    if (label) out.push(label);
  }
  return out;
}

/** The string: the parts joined by « · ». */
export function voiceSummaryText(props: SummaryProps): string {
  return summaryParts(props).join(" · ");
}
