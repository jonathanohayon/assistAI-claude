"use client";

// The voice cards (reception's PickerGrid, components/bricks/voice/VoiceBrick.tsx, made standalone):
//   - « Toutes / Féminine / Masculine » filter, 2 columns, female | male interleaved per row;
//   - the featured voices first, the rest behind « Voir les N voix » (N = every voice); the selected voice
//     always shows;
//   - a radiogroup with roving arrows (mirrored in RTL, Home / End), each card `data-voice-id`;
//   - a small « Écouter » toggle INSIDE each card that has a sample (aria-pressed, named after the voice): one
//     Audio at a time (./sample-player.ts), at the module's previewRate. Listening never touches the draft;
//     picking a card calls onChange({...value, voiceId}, { kind: "voice" }).
// The card is a wrapper holding TWO sibling buttons (the radio, the listen toggle): never a button in a button.
//
// VoiceCardsView is stateless and renders host elements only (the units call it directly and walk its tree);
// VoiceCards holds the filter, the « show all » flag and the player.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { vmText } from "./messages";
import { radioKeyTarget } from "./style-edits";
import { applyPreviewRate, createSamplePlayer, type RateAudio, type SampleAudio, type SamplePlayer } from "./sample-player";
import type { VoiceGender, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceOption } from "./types";

export type GenderFilter = "all" | VoiceGender;

const FOCUS = "focus-visible:focus-ring";

/** Per-gender classes: theme tokens only (voice-module.css). Never colour alone: the second line says the gender. */
const GENDER_TONE = {
  female: {
    card: "border-[var(--vm-female-border)] border-s-[var(--vm-female)] bg-[var(--vm-female-bg)]",
    text: "text-[var(--vm-female-text)]",
    chip: { text: "text-[var(--vm-female-chip)]", dot: "bg-[var(--vm-female)]" },
  },
  male: {
    card: "border-[var(--vm-male-border)] border-s-[var(--vm-male)] bg-[var(--vm-male-bg)]",
    text: "text-[var(--vm-male-text)]",
    chip: { text: "text-[var(--vm-male-chip)]", dot: "bg-[var(--vm-male)]" },
  },
} as const;

// ── Pure rules (unit-tested) ────────────────────────────────────────────

/**
 * The cards on screen (reception's choiceVoices): the featured voices, female | male per row, then, with
 * showAll, the others in their order; the selected voice always shows (when it passes the filter). No voice
 * featured: every voice is the short list (nothing hidden behind « Voir les N voix »).
 */
export function cardVoices(
  voices: readonly VoiceOption[],
  opts: { gender: GenderFilter; showAll: boolean; selected: string | null },
): VoiceOption[] {
  const anyFeatured = voices.some((v) => v.featured);
  const isFeatured = (v: VoiceOption) => !anyFeatured || v.featured === true;
  const inGender = (v: VoiceOption) => opts.gender === "all" || v.gender === opts.gender;
  const featured = voices.filter((v) => isFeatured(v) && inGender(v));
  const f = featured.filter((v) => v.gender === "female");
  const m = featured.filter((v) => v.gender === "male");
  const interleaved: VoiceOption[] = [];
  for (let i = 0; i < Math.max(f.length, m.length); i++) {
    if (f[i]) interleaved.push(f[i]);
    if (m[i]) interleaved.push(m[i]);
  }
  const list = opts.showAll ? [...interleaved, ...voices.filter((v) => !isFeatured(v) && inGender(v))] : interleaved;
  const sel = voices.find((v) => v.id === opts.selected);
  if (sel && !list.includes(sel) && inGender(sel)) list.push(sel);
  return list;
}

/** How many voices « Voir les N voix » would add (reception: every voice minus the unfiltered short list). */
export function hiddenCount(voices: readonly VoiceOption[], selected: string | null): number {
  return voices.length - cardVoices(voices, { gender: "all", showAll: false, selected }).length;
}

/** A card picked: the new draft + the edit kind the site's adapter keys its « only what was edited » rule on. */
export function pickVoice(value: VoiceModuleDraft, voiceId: string): [VoiceModuleDraft, VoiceModuleEdit] {
  return [{ ...value, voiceId }, { kind: "voice" }];
}

/** The card click as VoiceCards wires it: re-picking the selected voice or a disabled module edits nothing. */
export function pickCard(
  value: VoiceModuleDraft,
  voiceId: string,
  onChange: (next: VoiceModuleDraft, edit: VoiceModuleEdit) => void,
  disabled?: boolean,
): void {
  if (disabled || voiceId === value.voiceId) return;
  const [next, edit] = pickVoice(value, voiceId);
  onChange(next, edit);
}

/** The audio the listen toggle drives (an HTMLAudioElement in the browser, a fake in the units). */
export type PreviewAudio = SampleAudio & RateAudio;

/**
 * « Écouter » on a card: toggles that voice's sample through the ONE player (a second click stops it; another
 * card's click stops the first), the new Audio at the preview rate. Keyed by voice id.
 */
export function toggleListen<A extends PreviewAudio>(
  player: SamplePlayer<A>,
  voice: VoiceOption,
  rate: number | undefined,
  make: (url: string) => A,
): void {
  const url = voice.sampleUrl;
  if (!url) return;
  player.toggle(voice.id, () => {
    const a = make(url);
    applyPreviewRate(a, rate);
    return a;
  });
}

// ── The view (stateless) ────────────────────────────────────────────────

export interface VoiceCardsViewProps {
  locale: VoiceModuleLocale;
  labelId: string;
  /** The cards on screen (cardVoices). */
  items: readonly VoiceOption[];
  selected: string | null;
  gender: GenderFilter;
  showAll: boolean;
  /** « Voir les N voix »: N = every voice; the toggle shows only when some are hidden. */
  total: number;
  hidden: number;
  /** The voice whose sample is playing (pending counts), or null. */
  playing: string | null;
  disabled?: boolean;
  onPick(voiceId: string): void;
  onGender(g: GenderFilter): void;
  onShowAll(next: boolean): void;
  onListen(voice: VoiceOption): void;
  onCardKeys?(e: KeyboardEvent<HTMLElement>): void;
  onFilterKeys?(e: KeyboardEvent<HTMLElement>): void;
  /** The current voice when it is not among the cards (VoiceModuleProps.currentVoiceOutsideList). */
  outside?: VoiceOption;
  /** A refused save names the voice: the cards' group is invalid, described by that sentence (its element id). */
  errorId?: string;
  /** Q2: the voice whose sample could not be heard (its « Écouter » says so in one line), or null. */
  failed?: string | null;
}

/** The id the outside voice plays under (never a card id). */
export const OUTSIDE_ID = "__current-outside__";

export function VoiceCardsView(p: VoiceCardsViewProps) {
  const t = (key: Parameters<typeof vmText>[1], vars?: Record<string, string | number>) => vmText(p.locale, key, vars);
  const focusId = p.selected && p.items.some((v) => v.id === p.selected) ? p.selected : p.items[0]?.id;
  const genderWord = (g: VoiceGender) => (g === "female" ? t("genderFemale") : t("genderMale"));
  const filters: Array<{ id: GenderFilter; label: string; accent?: { text: string; dot: string } }> = [
    { id: "all", label: t("genderAll") },
    { id: "female", label: t("genderFemale"), accent: GENDER_TONE.female.chip },
    { id: "male", label: t("genderMale"), accent: GENDER_TONE.male.chip },
  ];

  const failedVoice = p.failed ? (p.items.find((v) => v.id === p.failed) ?? (p.outside && p.outside.id === p.failed ? p.outside : undefined)) : undefined;
  const failedId = failedVoice ? `${p.labelId}-listen-failed` : undefined;
  return (
    <div data-voice-cards>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={p.labelId} className="text-sm font-semibold text-[var(--vm-text)]">
          {t("voiceLabel")}
        </h3>
        <div
          role="radiogroup"
          aria-label={t("genderFilter")}
          onKeyDown={p.onFilterKeys}
          className="vm-filter inline-flex rounded-[var(--vm-radius-card)] bg-[var(--vm-segment-bg)] p-1"
          data-voice-filter
        >
          {filters.map((o) => {
            const active = o.id === p.gender;
            return (
              <button
                key={o.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-id={o.id}
                tabIndex={active ? 0 : -1}
                onClick={() => p.onGender(o.id)}
                className={`inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${FOCUS} ${
                  active ? "bg-[var(--vm-segment-active-bg)] shadow-sm" : "hover:bg-[var(--vm-segment-active-bg)]/60"
                } ${o.accent ? o.accent.text : active ? "text-[var(--vm-text)]" : "text-[var(--vm-muted)] hover:text-[var(--vm-text)]"}`}
              >
                {o.accent && <span aria-hidden className={`h-2 w-2 rounded-full ${o.accent.dot}`} />}
                {o.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        role="radiogroup"
        aria-labelledby={p.labelId}
        aria-invalid={p.errorId ? true : undefined}
        aria-describedby={p.errorId}
        onKeyDown={p.onCardKeys}
        className="mt-3 grid grid-cols-2 gap-2"
      >
        {p.items.map((v) => {
          const active = v.id === p.selected;
          const tone = GENDER_TONE[v.gender];
          const sub = genderWord(v.gender);
          const listening = p.playing === v.id;
          return (
            <div
              key={v.id}
              data-voice-card={v.id}
              className={`vm-card relative flex min-h-12 items-center rounded-[var(--vm-radius-card)] border border-s-4 text-[var(--vm-text)] transition-shadow duration-150 ${tone.card} ${
                active ? "ring-2 ring-[var(--vm-selected)] ring-offset-2 ring-offset-[var(--vm-selected-offset)]" : "hover:shadow-sm"
              }`}
            >
              <button
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${v.name}, ${sub}`}
                data-voice-id={v.id}
                tabIndex={v.id === focusId ? 0 : -1}
                disabled={p.disabled}
                onClick={() => p.onPick(v.id)}
                className={`flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[var(--vm-radius-card)] py-2 ps-3 text-start disabled:cursor-not-allowed ${
                  v.sampleUrl ? "pe-1" : "pe-3"
                } ${FOCUS}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{v.name}</span>
                  <span className={`block truncate text-xs font-medium ${tone.text}`}>{sub}</span>
                </span>
                {/* Selected: one treatment on both tints (dark ring + check). */}
                {active && (
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[var(--vm-selected)]">
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                )}
              </button>
              {v.sampleUrl && (
                <button
                  type="button"
                  aria-pressed={listening}
                  aria-label={t("listenTo", { name: v.name })}
                  aria-describedby={failedVoice?.id === v.id ? failedId : undefined}
                  data-voice-listen={v.id}
                  disabled={p.disabled}
                  onClick={() => p.onListen(v)}
                  className={`vm-listen me-1.5 inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--vm-border)] bg-[var(--vm-surface)] text-[var(--vm-accent)] hover:border-[var(--vm-accent)]/40 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
                >
                  <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5">
                    {listening ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {p.outside && (
        <div className="mt-2 flex min-h-11 items-center gap-2" data-voice-outside>
          <p className="m-0 min-w-0 flex-1 text-sm text-[var(--vm-text)]">
            {t("currentVoice", { name: p.outside.name || t(p.outside.gender === "male" ? "unnamedMale" : "unnamedFemale") })}
          </p>
          {p.outside.sampleUrl && (
            <button
              type="button"
              aria-pressed={p.playing === OUTSIDE_ID}
              aria-label={t("listenTo", { name: p.outside.name })}
              aria-describedby={failedVoice?.id === OUTSIDE_ID ? failedId : undefined}
              data-voice-listen={OUTSIDE_ID}
              disabled={p.disabled}
              onClick={() => p.onListen(p.outside!)}
              className={`inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--vm-border)] bg-[var(--vm-surface)] text-[var(--vm-accent)] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}
            >
              <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5">
                {p.playing === OUTSIDE_ID ? <path d="M7 5h4v14H7zM13 5h4v14h-4z" /> : <path d="M8 5v14l11-7z" />}
              </svg>
            </button>
          )}
        </div>
      )}

      {/* Q2: a sample that could not be heard: one line, tied to its « Écouter » (aria-describedby), announced. */}
      <p role="status" className="m-0 mt-2 text-xs font-semibold text-[var(--vm-danger-text)] empty:hidden" {...(failedId ? { id: failedId, "data-voice-listen-failed": failedVoice!.id } : {})}>
        {failedVoice ? t("listenFailed", { name: failedVoice.name || t(failedVoice.gender === "male" ? "unnamedMale" : "unnamedFemale") }) : null}
      </p>

      {p.hidden > 0 && (
        <button
          type="button"
          onClick={() => p.onShowAll(!p.showAll)}
          aria-expanded={p.showAll}
          data-voice-show-all
          className={`mt-2 min-h-11 cursor-pointer rounded-lg px-1 text-sm font-semibold text-[var(--vm-accent)] underline-offset-4 hover:underline ${FOCUS}`}
        >
          {p.showAll ? t("fewerVoices") : t("allVoices", { count: p.total })}
        </button>
      )}
    </div>
  );
}

// ── The stateful component ──────────────────────────────────────────────

/** Every mounted card list's player: stopVoicePreview() stops them all. */
const LIVE_PLAYERS = new Set<{ stop(): void }>();

/**
 * Stops any « Écouter » sample playing in a mounted voice module (a site calls it when its own bar saves, so no
 * sample keeps playing over the save). Nothing playing → nothing.
 */
export function stopVoicePreview(): void {
  for (const p of LIVE_PLAYERS) p.stop();
}

/** Registers a player for stopVoicePreview(); returns the unregister. */
export function registerVoicePreview(player: { stop(): void }): () => void {
  LIVE_PLAYERS.add(player);
  return () => void LIVE_PLAYERS.delete(player);
}

export interface VoiceCardsProps {
  locale: VoiceModuleLocale;
  voices: readonly VoiceOption[];
  value: VoiceModuleDraft;
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  disabled?: boolean;
  /** The playback rate « Écouter » applies (default 1). */
  previewRate?: number;
  /** The current voice outside the cards (its line + « Écouter »). */
  outside?: { name: string; gender: VoiceGender; sampleUrl?: string };
  /** A refused save names the voice (VoiceCardsViewProps.errorId). */
  errorId?: string;
}

/** Arrow keys on a radiogroup of buttons (roving tabindex); focus follows the pick on the next frame. */
function rovingKeys(ids: readonly string[], current: string, attr: string, onPick: (id: string) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const target = radioKeyTarget(e.key, ids, current, rtl);
    if (target === null) return;
    e.preventDefault();
    onPick(target);
    const group = e.currentTarget;
    requestAnimationFrame(() => group.querySelector<HTMLElement>(`[role="radio"][${attr}="${CSS.escape(target)}"]`)?.focus());
  };
}

export function VoiceCards({ locale, voices, value, onChange, disabled, previewRate, outside, errorId }: VoiceCardsProps) {
  const labelId = useId();
  const [gender, setGender] = useState<GenderFilter>("all");
  const [showAll, setShowAll] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  // Q2: the voice whose sample could not be heard (cleared by the next « Écouter »).
  const [failed, setFailed] = useState<string | null>(null);
  const [player] = useState(() => createSamplePlayer<HTMLAudioElement>({ onChange: setPlaying, onFailed: setFailed }));

  const selected = value.voiceId || null;
  const items = cardVoices(voices, { gender, showAll, selected });
  const ids = items.map((v) => v.id);
  const focusId = selected && ids.includes(selected) ? selected : (ids[0] ?? "");

  // Registered for stopVoicePreview(); unmount: nothing keeps playing out of reach.
  useEffect(() => {
    const unregister = registerVoicePreview(player);
    return () => {
      unregister();
      player.stop();
    };
  }, [player]);
  // The rate moved while a sample plays: the playing sample follows.
  useEffect(() => {
    const a = player.current();
    if (a) applyPreviewRate(a, previewRate);
  }, [player, previewRate]);
  // The playing voice's sample changed or left the list (e.g. another call language): stop it.
  const heard = useRef<{ id: string; url: string | null } | null>(null);
  const currentUrl = playing ? (voices.find((v) => v.id === playing)?.sampleUrl ?? null) : null;
  useEffect(() => {
    const prev = heard.current;
    if (playing && prev && prev.id === playing && prev.url !== currentUrl) player.stop();
    heard.current = playing ? { id: playing, url: currentUrl } : null;
  }, [player, playing, currentUrl]);

  const pick = (id: string) => pickCard(value, id, onChange, disabled);

  return (
    <VoiceCardsView
      locale={locale}
      labelId={labelId}
      items={items}
      selected={selected}
      gender={gender}
      showAll={showAll}
      total={voices.length}
      hidden={hiddenCount(voices, selected)}
      playing={playing}
      disabled={disabled}
      onPick={pick}
      onGender={setGender}
      onShowAll={setShowAll}
      onListen={(v) => {
        setFailed(null);
        toggleListen(player, v, previewRate, (url) => new Audio(url));
      }}
      failed={failed}
      {...(outside ? { outside: { id: OUTSIDE_ID, name: outside.name, gender: outside.gender, ...(outside.sampleUrl ? { sampleUrl: outside.sampleUrl } : {}) } } : {})}
      onCardKeys={disabled ? undefined : rovingKeys(ids, focusId, "data-voice-id", pick)}
      onFilterKeys={rovingKeys(["all", "female", "male"], gender, "data-id", (g) => setGender(g as GenderFilter))}
      {...(errorId ? { errorId } : {})}
    />
  );
}
