// Q1 (spec item 6, VP): the summary line at the module's top, built live from the draft:
//   voice · style · rhythm · language
// NO gender. An unset rhythm reads « Normal » (the pace's null = the stored default, Normal on both sites). A part
// hidden by a capability (or unset: no preset, a language that does not resolve) is OMITTED with its separator: the
// line never shows « — ». Not a live region: every edit already changes a visible, focused control.

import { vmText } from "./messages";
import { paceIndex } from "./style-edits";
import { PACE_WORD_KEYS, STYLE_MESSAGES } from "./style-messages";
import type { VoiceModuleProps } from "./types";

/** The parts, in order (pure: the unit reads it). */
export function summaryParts(
  props: Pick<VoiceModuleProps, "locale" | "capabilities" | "voices" | "languages" | "value" | "currentVoiceOutsideList">,
): string[] {
  const { locale, capabilities, value } = props;
  const out: string[] = [];
  // The voice cards hidden (capability voiceChoice false: vox's lend-voice role) → no voice name either. The host
  // already names the voice (capability summaryVoice false: reception's open tile header) → named once, there.
  if (capabilities.voiceChoice !== false && capabilities.summaryVoice !== false) {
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

/**
 * Q2 (VP, « state it ONCE »): the line is OMITTED when everything it would say is already shown on its own row in the
 * panel: its only part is the call language while the language row shows it (vox's lend-voice role: « Français »
 * right above « Langue de l'appel · Français »). `languageRowShown`: the module draws that row (VoiceModule: the
 * capability + at least one option). Any other part (voice, style, rhythm) keeps the line. Pure: the units read it.
 */
export function summaryRepeatsPanel(parts: readonly string[], languageLabel: string | null, languageRowShown: boolean): boolean {
  return languageRowShown && languageLabel !== null && parts.length === 1 && parts[0] === languageLabel;
}

/** The line's parts as drawn: summaryParts, or none when the line would only repeat the panel. */
export function summaryLine(props: Parameters<typeof summaryParts>[0]): string[] {
  const parts = summaryParts(props);
  const languages = props.capabilities.languageRow ? (props.languages ?? []) : [];
  const label = props.value.language !== null ? (languages.find((o) => o.id === props.value.language)?.label ?? null) : null;
  return summaryRepeatsPanel(parts, label, languages.length > 0) ? [] : parts;
}

export function VoiceSummary(props: Parameters<typeof summaryParts>[0] & { dirty?: boolean }) {
  const parts = summaryLine(props);
  if (parts.length === 0) return null;
  return (
    <div data-vm-summary className="vm-summary flex flex-wrap items-center gap-x-3 gap-y-1">
      <p className="m-0 text-base font-semibold text-[var(--vm-text)]">
        <span className="sr-only">{`${vmText(props.locale, "summaryPrefix")} `}</span>
        {parts.map((p, i) => (
          <span key={i}>
            {i > 0 ? (
              <>
                <span className="sr-only">, </span>
                <span aria-hidden className="vm-summary-sep px-1.5 text-[var(--vm-muted)]">
                  ·
                </span>
              </>
            ) : null}
            <span className="vm-summary-part whitespace-nowrap" data-vm-summary-part>
              {p}
            </span>
          </span>
        ))}
      </p>
      {props.dirty ? (
        <span
          data-vm-summary-unsaved
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-[var(--vm-muted)] ring-1 ring-inset ring-[var(--vm-border)]"
        >
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--vm-accent)]" />
          {vmText(props.locale, "unsaved")}
        </span>
      ) : null}
    </div>
  );
}
