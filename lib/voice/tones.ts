// The TONE of an agent's voice, over a stored v2 voice. Pure, no product name:
// the values, their texts and the rules between the style keys are
// tamara-voice's; a product only declares which tones it OPENS (see
// lib/voice/tones-switch.ts).
//
//   - "default" sends nothing; a stored "warm" (tamara-voice's default) reads
//     as "default";
//   - a tone is stored as tamara-voice's `presetTone` (the tone's text without
//     any speed), never as `sampleStyle`, which would also move the speed;
//   - choosing any tone, "default" included, clears warmth and emotion and
//     keeps the speed the calls already had.

import { DEFAULT_VOICE_STYLE, isPresetMode, parseVoiceV2, SPEED_PRESETS, TONE_PRESETS, type VoiceStyle, type VoiceV2 } from "tamara-voice";

export const DEFAULT_TONE = "default";
export type VoiceTone = typeof DEFAULT_TONE | Exclude<VoiceStyle, "warm">;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** The tone the calls of a stored voice really speak with (an old preset's included). */
export function toneOf(v: VoiceV2): VoiceTone {
  const preset = v.presetTone ?? (isPresetMode(v) ? v.sampleStyle : undefined);
  return preset && preset !== DEFAULT_VOICE_STYLE ? (preset as VoiceTone) : DEFAULT_TONE;
}

/** `v` with that tone: warmth and emotion cleared, the speed as it was. null = refused by the contract. */
export function withTone(v: VoiceV2, tone: VoiceTone): VoiceV2 | null {
  const { style, presetTone: _tone, ...rest } = v;
  void _tone;
  // An old preset carries its own speed: kept as presetSpeed when nothing else names one.
  const presetSpeed =
    v.presetSpeed ?? (isPresetMode(v) && style?.speed === undefined && !v.pace && SPEED_PRESETS.includes(v.sampleStyle) ? v.sampleStyle : undefined);
  const r = parseVoiceV2({
    ...rest,
    sampleStyle: DEFAULT_VOICE_STYLE,
    ...(style?.speed !== undefined ? { style: { speed: style.speed } } : {}),
    ...(presetSpeed ? { presetSpeed } : {}),
    ...(tone !== DEFAULT_TONE ? { presetTone: tone } : {}),
  });
  return r.ok ? r.value : null;
}

export type ToneSplit = { ok: true; profile: Record<string, unknown>; tone: VoiceTone | null } | { ok: false };

/**
 * Takes `tone` out of an edited profile. No tone, or nothing opened → the
 * profile as it came (a `tone` key is then refused by the shared edit, as any
 * unknown key). With a tone, a null warmth / emotion is dropped (the tone
 * clears both itself); any other value beside it is refused.
 */
export function takeTone(profile: Record<string, unknown>, opened: readonly VoiceTone[]): ToneSplit {
  if (!("tone" in profile) || opened.length === 0) return { ok: true, profile, tone: null };
  const { tone, ...rest } = profile;
  if (typeof tone !== "string" || !(opened as readonly string[]).includes(tone)) return { ok: false };
  if (tone !== DEFAULT_TONE && !(TONE_PRESETS as readonly string[]).includes(tone)) return { ok: false };
  if (isObj(rest.style)) {
    const { warmth, emotion, ...style } = rest.style;
    if ((warmth ?? null) !== null || (emotion ?? null) !== null) return { ok: false };
    if (Object.keys(style).length) rest.style = style;
    else delete rest.style;
  }
  return { ok: true, profile: rest, tone: tone as VoiceTone };
}
