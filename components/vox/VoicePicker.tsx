"use client";

// V6: the agent's voice, one radio per option the server's voiceChoice lists
// (components/vox/voices.ts voxPickableVoices), « Liat, voix féminine »
// (VP 14/12: the voice's name, ./voice-label.ts; « Voix N » without one), and "Écouter" ONLY when that option carries its own sampleUrl
// (the call engine's recording, same-origin). Shared by the wizard's step 1
// and the agent page. No engine, no engine voice name: the radio's value is
// the voice's number, the id stays in memory.
import { useTranslations } from "next-intl";

import { ListenButton } from "./ListenButton";
import { ListenToggle, type ListenControl } from "./ListenToggle";
import { voxVoiceLabel } from "./voice-label";
import { voxPickableVoices, type VoxVoiceChoice, type VoxVoiceOption } from "./voices";

export type VoicePickerProps = {
  idPrefix: string;
  choice: VoxVoiceChoice;
  /** The picked option's id ("" = none picked: the account's voice). */
  value: string;
  onChange: (id: string) => void;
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
    <div role="radiogroup" className="vx-voices" aria-labelledby={labelledBy} aria-describedby={describedBy} aria-invalid={invalid ? true : undefined}>
      {voices.map((v, i) => (
        // data-voice / the radio value: the row's place in this list (1, 2, …), never our id (it stays in memory) nor a voice number.
        <div className="vx-voices__row" key={v.id} data-voice={i + 1}>
          <label className="vx-voices__choice">
            <input type="radio" name={`${idPrefix}-voice`} value={String(i + 1)} checked={value === v.id} disabled={disabled} onChange={() => onChange(v.id)} />
            <span>{voxVoiceLabel(t, v)}</span>
          </label>
          {listen ? <ListenToggle voice={v} control={listen(v)} slot={i + 1} /> : <ListenButton voice={v} slot={i + 1} />}
        </div>
      ))}
    </div>
  );
}
