// Q1 (spec item 6, VP): the summary line at the module's top, built live from the draft:
//   voice · style · rhythm · language
// NO gender. An unset rhythm reads « Normal » (the pace's null = the stored default, Normal on both sites). A part
// hidden by a capability (or unset: no preset, a language that does not resolve) is OMITTED with its separator: the
// line never shows « — ». Not a live region: every edit already changes a visible, focused control.

import { vmText } from "./messages";
import { paceIndex } from "./style-edits";
import { PACE_WORD_KEYS, STYLE_MESSAGES } from "./style-messages";
import type { VoiceModuleProps } from "./types";

/** The voice's name for the line: its card's, else the current voice outside the cards; "" = none. */
function voiceName(props: Pick<VoiceModuleProps, "locale" | "voices" | "value" | "currentVoiceOutsideList">): string {
  const card = props.voices.find((v) => v.id === props.value.voiceId);
  const outside = props.currentVoiceOutsideList;
  return card?.name || outside?.name || (outside ? vmText(props.locale, outside.gender === "male" ? "unnamedMale" : "unnamedFemale") : "");
}

/** The parts, in order (pure: the unit reads it). */
export function summaryParts(
  props: Pick<VoiceModuleProps, "locale" | "capabilities" | "voices" | "languages" | "value" | "currentVoiceOutsideList">,
): string[] {
  const { locale, capabilities, value } = props;
  const out: string[] = [];
  // The voice cards hidden (capability voiceChoice false: vox's lend-voice role) → no voice name either. The host
  // already names the voice (capability summaryVoice false: reception's open tile header) → named once, there.
  if (capabilities.voiceChoice !== false && capabilities.summaryVoice !== false) {
    const voice = voiceName(props);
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

type SummaryProps = Parameters<typeof summaryParts>[0];

/**
 * Q2 (VP 17/12, « state it ONCE », as a RULE): each part of the line with whether its OWN row already shows it in the
 * panel: the voice ↔ the voice cards with the checked one (or « Voix actuelle » for a voice outside them), the style
 * ↔ the preset chips, the rhythm ↔ the pace row's value, the call language ↔ the language row. Pure.
 */
export function summaryPartsOnRows(props: SummaryProps): Array<{ part: "voice" | "style" | "pace" | "language"; text: string; onRow: boolean }> {
  const { capabilities: cap, value } = props;
  const parts = summaryParts(props);
  const out: Array<{ part: "voice" | "style" | "pace" | "language"; text: string; onRow: boolean }> = [];
  let i = 0;
  if (cap.voiceChoice !== false && cap.summaryVoice !== false && voiceName(props)) {
    // The checked card is drawn (the cards always show the selected one), or « Voix actuelle : … » names it.
    out.push({ part: "voice", text: parts[i++], onRow: props.voices.some((v) => v.id === value.voiceId) || !!props.currentVoiceOutsideList });
  }
  if (cap.presets && value.preset !== null) out.push({ part: "style", text: parts[i++], onRow: true });
  if (cap.pace) out.push({ part: "pace", text: parts[i++], onRow: true });
  if (i < parts.length) {
    const languages = cap.languageRow ? (props.languages ?? []) : [];
    out.push({ part: "language", text: parts[i++], onRow: languages.length > 0 });
  }
  return out;
}

/** The rule on given parts (pure; the units plant a part off its row): none when every part is on its own row. */
export function lineFromParts(parts: ReadonlyArray<{ text: string; onRow: boolean }>): string[] {
  return parts.every((p) => p.onRow) ? [] : parts.map((p) => p.text);
}

/** The line's parts as drawn IN the panel: none when every part is already on its own row (the rule above). */
export function summaryLine(props: SummaryProps): string[] {
  return lineFromParts(summaryPartsOnRows(props));
}

/**
 * THE summary string, ONE source (VP 17/12): « voice · style · rhythm · language », no gender, for a HOST to show
 * where the panel is closed or titled (reception's tile subtitle: « Liat · Normal »). Always names the voice (the
 * capability summaryVoice only keeps it out of the in-panel line).
 */
export function voiceSummaryText(props: SummaryProps): string {
  return summaryParts({ ...props, capabilities: { ...props.capabilities, summaryVoice: true } }).join(" · ");
}

export function VoiceSummary(props: SummaryProps & { dirty?: boolean }) {
  const parts = summaryLine(props);
  // Every part on its own row: no line; the « Non enregistré » tag (Q1) stays when the site is dirty.
  if (parts.length === 0) return props.dirty ? <UnsavedTag locale={props.locale} /> : null;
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
      {props.dirty ? <UnsavedTag locale={props.locale} /> : null}
    </div>
  );
}

/** The site has unsaved changes (Q1): the tag beside the line, or alone when the line is omitted. */
function UnsavedTag({ locale }: { locale: SummaryProps["locale"] }) {
  return (
    <span
      data-vm-summary-unsaved
      className="inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium text-[var(--vm-muted)] ring-1 ring-inset ring-[var(--vm-border)]"
    >
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[var(--vm-accent)]" />
      {vmText(locale, "unsaved")}
    </span>
  );
}
