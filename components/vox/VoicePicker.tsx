"use client";

// V6: the agent's voice, one radio per option the server's voiceChoice lists
// (components/vox/voices.ts voxPickableVoices), « Liat, voix féminine »
// (VP 14/12: the voice's name, ./voice-label.ts; never a number), and "Écouter" ONLY when that option carries its own sampleUrl
// (the call engine's recording, same-origin). Shared by the wizard's step 1
// and the agent page. Same look as the agent page's voice cards (components/voice-module/VoiceCards.tsx): two per
// row, the name over « Féminine » / « Masculine », a check, a round play button. No engine, no engine voice name, no id of ours: the
// page knows a voice by its name slug only (issue #666); the save sends it.
import { useTranslations } from "next-intl";

import { ListenButton } from "./ListenButton";
import { ListenToggle, type ListenControl } from "./ListenToggle";
import { voxVoiceLabel, voxVoiceSlug } from "./voice-label";
import { voxPickableVoices, type VoxVoiceChoice, type VoxVoiceOption } from "./voices";

export type VoicePickerProps = {
  idPrefix: string;
  choice: VoxVoiceChoice;
  /** The picked option's slug ("" = none picked: the account's voice). */
  value: string;
  onChange: (slug: string) => void;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  invalid?: boolean;
  /** « Voix et style »: each row's « Écouter » driven by the block's player (absent = the option's own sampleUrl). */
  listen?: (voice: VoxVoiceOption) => ListenControl;
};

export function VoicePicker({ idPrefix, choice, value, onChange, disabled, labelledBy, describedBy, invalid, listen }: VoicePickerProps) {
  const t = useTranslations("Vox");
  const voices = voxPickableVoices(choice);
  return (
    <div className="vx-vcards">
    <div role="radiogroup" className="vx-vcards__grid" aria-labelledby={labelledBy} aria-describedby={describedBy} aria-invalid={invalid ? true : undefined}>
      {voices.map((v) => (
        // data-voice / the radio value: the voice's name slug (« liat »): stable, no engine; never our id, a supplier name or the row's place.
        <div className="vx-vcard" data-gender={v.gender} key={v.slug} data-voice={voxVoiceSlug(v)}>
          <label className="vx-vcard__choice">
            {/* The real radio lies over the card, unseen: the arrows, the form and a screen reader have today's one choice. */}
            <input type="radio" aria-label={voxVoiceLabel(t, v)} name={`${idPrefix}-voice`} value={voxVoiceSlug(v)} checked={value === v.slug} disabled={disabled} onChange={() => onChange(v.slug)} />
            <span className="vx-vcard__text">
              <span className="vx-vcard__name">
                {v.label || voxVoiceLabel(t, v)}
                <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="vx-vcard__check">
                  <path d="M20 6 9 17l-5-5" />
                </svg>
              </span>
              {v.label ? <span className="vx-vcard__sub">{t(`account.voiceName.gender.${v.gender}`)}</span> : null}
            </span>
          </label>
          {listen ? <ListenToggle voice={v} control={listen(v)} /> : <ListenButton voice={v} round />}
        </div>
      ))}
    </div>
    </div>
  );
}
