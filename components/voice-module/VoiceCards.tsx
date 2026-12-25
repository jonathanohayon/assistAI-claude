"use client";

// The voice cards (reception's PickerGrid, components/bricks/voice/VoiceBrick.tsx, made standalone):
//   - « Toutes / Féminine / Masculine » filter, 2 columns (1 when two cards do not fit), female | male interleaved per row;
//   - the featured voices first, the rest behind « Voir les N voix » (Q2, VP: N = the voices of the CURRENT filter,
//     the toggle shows only when that filter hides some); the selected voice always shows, and expanding scrolls it
//     into view ({ block: "nearest" }) — on that click only, never on mount (suite 91 counts the scroll writes);
//   - a radiogroup (Q2, VP « arrows move, space selects »): ONE tab stop (the roving card: the selected one, else the
//     first); the arrows (mirrored in RTL, wrapping) and Home / End MOVE THE FOCUS only, never the selection; Space /
//     Enter (the card button's own activation, a click) SELECT: a selection is a draft edit, so it is deliberate;
//   - « Écouter » per card that has a sample: a SIBLING button (never a button in a button), roving with the cards:
//     only the focused card's toggle is a tab stop (Tab from the card lands on it), every other one is tabindex -1.
//     Named « Écouter {name} » idle and « Arrêter {name} » while loading / playing (no aria-pressed: a changing name
//     and a pressed state would be read twice); while playing, a ring shows the progress (aria-hidden, visual only).
//     One Audio at a time (./sample-player.ts), at the module's previewRate. Listening never touches the draft.
//     Q3 (VP item 9): the player module is fetched with import() on the FIRST « Écouter » (nothing of it loads with
//     the module); that click shows « loading » at once and plays when it arrives (a second click meanwhile stops
//     it, another card's takes over: the click counts from the moment it happens);
//   - the samples' language (data, VoiceCardsProps.sampleLanguage): when the site's samples are in one language that
//     is not the call language on screen, one line under the cards says which, and every toggle is described by it.
// The card is a wrapper holding TWO sibling buttons (the radio, the listen toggle): never a button in a button.
//
// VoiceCardsView is stateless and renders host elements only (the units call it directly and walk its tree);
// VoiceCards holds the filter, the « show all » flag, the roving focus, the player and its progress.

import { useEffect, useId, useRef, useState, type FocusEvent, type KeyboardEvent } from "react";

import { vmText, type VoiceModuleMessages } from "./messages";
import { radioKeyTarget } from "./style-edits";
import type { PreviewAudio, SamplePlayer } from "./sample-player";
import type { VoiceGender, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceOption, VoiceSampleLanguage } from "./types";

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

const inFilter = (v: VoiceOption, gender: GenderFilter) => gender === "all" || v.gender === gender;

/**
 * The cards on screen (reception's choiceVoices): the featured voices, female | male per row, then, with
 * showAll, the others in their order; the selected voice always shows (when it passes the filter), even when it
 * is one of the voices behind « Voir les N voix ». No voice featured: every voice is the short list (nothing hidden).
 */
export function cardVoices(
  voices: readonly VoiceOption[],
  opts: { gender: GenderFilter; showAll: boolean; selected: string | null },
): VoiceOption[] {
  const anyFeatured = voices.some((v) => v.featured);
  const isFeatured = (v: VoiceOption) => !anyFeatured || v.featured === true;
  const inGender = (v: VoiceOption) => inFilter(v, opts.gender);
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

/** « Voir les N voix »'s N (Q2, VP): every voice that passes the CURRENT filter. */
export function filterCount(voices: readonly VoiceOption[], gender: GenderFilter = "all"): number {
  return voices.filter((v) => inFilter(v, gender)).length;
}

/** How many voices of the CURRENT filter « Voir les N voix » would add (0 → no toggle). */
export function hiddenCount(voices: readonly VoiceOption[], selected: string | null, gender: GenderFilter = "all"): number {
  return filterCount(voices, gender) - cardVoices(voices, { gender, showAll: false, selected }).length;
}

/** The show-all toggle's words: the current filter's own form (« Voir les 4 voix féminines »), or « Voir moins ». */
export function showAllKey(gender: GenderFilter, showAll: boolean): keyof VoiceModuleMessages {
  if (showAll) return "fewerVoices";
  return gender === "female" ? "allVoicesFemale" : gender === "male" ? "allVoicesMale" : "allVoices";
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

/** The card that holds the roving focus (the one tab stop): the focused one, else the selected one, else the first. */
export function rovingCard(ids: readonly string[], focused: string | null, selected: string | null): string | null {
  if (focused && ids.includes(focused)) return focused;
  if (selected && ids.includes(selected)) return selected;
  return ids[0] ?? null;
}

/**
 * The cards' keyboard (Q2, VP « arrows move, space selects »): an arrow / Home / End MOVES the focus to the target
 * card (onMove + focus), never onPick; every other key (Space, Enter: the button's own activation → its click → the
 * pick) is left to the browser. Hook-free: the units drive it with a fake event.
 */
export function cardKeys(ids: readonly string[], current: string | null, onMove: (id: string) => void) {
  return (e: KeyboardEvent<HTMLElement>) => {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const target = radioKeyTarget(e.key, ids, current, rtl);
    if (target === null) return;
    e.preventDefault();
    onMove(target);
    e.currentTarget.querySelector<HTMLElement>(`[role="radio"][data-voice-id="${CSS.escape(target)}"]`)?.focus();
  };
}

/**
 * The samples' language line (Q2 « Écouter » honesty): shown when the site says its samples are in ONE language
 * (data) and that language is not the call language selected on the visible language row. null = no line.
 */
export function sampleLanguageLine(
  locale: VoiceModuleLocale,
  sampleLanguage: VoiceSampleLanguage | undefined,
  callLanguage: string | null | undefined,
): string | null {
  if (!sampleLanguage || sampleLanguage === callLanguage) return null;
  const name = vmText(locale, sampleLanguage === "he" ? "langHe" : sampleLanguage === "en" ? "langEn" : "langFr");
  return vmText(locale, "sampleLanguage", { language: name });
}

/** Moved to ./sample-player.ts (its own chunk, Q3): re-exported as TYPES only, never a value import here. */
export type { PreviewAudio };

/** A sample's progress 0..1 from its Audio (no / unknown duration → 0). */
export function sampleProgress(a: { currentTime?: number; duration?: number }): number {
  const d = a.duration;
  const t = a.currentTime ?? 0;
  if (typeof d !== "number" || !Number.isFinite(d) || d <= 0) return 0;
  return Math.min(1, Math.max(0, t / d));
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
  /** « Voir les N voix »: N = the voices of the current filter (filterCount); the toggle shows only when some are hidden. */
  total: number;
  hidden: number;
  /** The card that holds the roving focus (rovingCard); default: the selected one, else the first. */
  focusId?: string | null;
  /** The voice whose sample is loading or playing, or null. */
  playing: string | null;
  /** The playing sample's progress 0..1; null while it loads. */
  progress?: number | null;
  /** The samples' language line (sampleLanguageLine), or null. */
  languageLine?: string | null;
  disabled?: boolean;
  onPick(voiceId: string): void;
  onGender(g: GenderFilter): void;
  /** `from`: the toggle (VoiceCards scrolls the selected card into view from there on expand). */
  onShowAll(next: boolean, from?: HTMLElement): void;
  onListen(voice: VoiceOption): void;
  onCardKeys?(e: KeyboardEvent<HTMLElement>): void;
  onCardFocus?(voiceId: string): void;
  onCardsBlur?(e: FocusEvent<HTMLElement>): void;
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

const LISTEN_BASE = `vm-listen relative inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full border disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;

/**
 * The listen toggle's three looks: idle (play), loading (stop in a turning arc), playing (stop + the progress ring).
 * A plain function returning host elements (called, not mounted: the view stays host elements only).
 */
function listenToggle(p: {
  id: string;
  name: string;
  locale: VoiceModuleLocale;
  state: "idle" | "loading" | "playing";
  progress: number;
  tabIndex?: number;
  describedBy?: string;
  disabled?: boolean;
  className?: string;
  onClick(): void;
}) {
  const busy = p.state !== "idle";
  // The ring: r = 20 in a 44 box; the dash offset leaves the unplayed part.
  const C = 2 * Math.PI * 20;
  return (
    <button
      type="button"
      aria-label={vmText(p.locale, busy ? "stopListen" : "listenTo", { name: p.name })}
      {...(p.describedBy ? { "aria-describedby": p.describedBy } : {})}
      data-voice-listen={p.id}
      data-state={p.state}
      {...(p.tabIndex !== undefined ? { tabIndex: p.tabIndex } : {})}
      disabled={p.disabled}
      onClick={p.onClick}
      className={`${LISTEN_BASE} ${
        p.state === "playing"
          ? "border-[var(--vm-accent)] bg-[var(--vm-accent)] text-[var(--vm-accent-ink)]"
          : "border-[var(--vm-border)] bg-[var(--vm-surface)] text-[var(--vm-accent)] hover:border-[var(--vm-accent)]/40"
      } ${p.className ?? ""}`}
    >
      {p.state === "loading" && (
        <svg aria-hidden viewBox="0 0 44 44" fill="none" className="pointer-events-none absolute inset-0 h-full w-full motion-safe:animate-spin" data-vm-listen-arc>
          <circle cx="22" cy="22" r="20" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={`${C / 4} ${C}`} />
        </svg>
      )}
      {p.state === "playing" && (
        // Progress from the top, clockwise; mirrored in right-to-left. Steps with timeupdate, no transition.
        <svg aria-hidden viewBox="0 0 44 44" fill="none" className="pointer-events-none absolute inset-0 h-full w-full -rotate-90 rtl:-scale-y-100" data-vm-listen-progress={Math.round(p.progress * 100)}>
          <circle cx="22" cy="22" r="20" stroke="var(--vm-accent-ink)" strokeOpacity="0.35" strokeWidth="2.5" />
          <circle cx="22" cy="22" r="20" stroke="var(--vm-accent-ink)" strokeWidth="2.5" strokeDasharray={C} strokeDashoffset={C * (1 - p.progress)} />
        </svg>
      )}
      <svg aria-hidden viewBox="0 0 24 24" fill="currentColor" className="h-3.5 w-3.5">
        {busy ? <path d="M6 6h12v12H6z" /> : <path d="M8 5v14l11-7z" />}
      </svg>
    </button>
  );
}

export function VoiceCardsView(p: VoiceCardsViewProps) {
  const t = (key: keyof VoiceModuleMessages, vars?: Record<string, string | number>) => vmText(p.locale, key, vars);
  const focusId = rovingCard(p.items.map((v) => v.id), p.focusId ?? null, p.selected);
  const genderWord = (g: VoiceGender) => (g === "female" ? t("genderFemale") : t("genderMale"));
  const languageId = `${p.labelId}-sample-language`;
  const describedBy = p.languageLine ? languageId : undefined;
  const listenState = (id: string): "idle" | "loading" | "playing" => (p.playing !== id ? "idle" : p.progress == null ? "loading" : "playing");
  const filters: Array<{ id: GenderFilter; label: string; accent?: { text: string; dot: string } }> = [
    { id: "all", label: t("genderAll") },
    { id: "female", label: t("genderFemale"), accent: GENDER_TONE.female.chip },
    { id: "male", label: t("genderMale"), accent: GENDER_TONE.male.chip },
  ];

  const failedVoice = p.failed ? (p.items.find((v) => v.id === p.failed) ?? (p.outside && p.outside.id === p.failed ? p.outside : undefined)) : undefined;
  const failedId = failedVoice ? `${p.labelId}-listen-failed` : undefined;
  // A toggle's description: the samples' language line AND (only that voice's) its load failure, one list.
  const listenDescribedBy = (id: string): string | undefined => [describedBy, failedVoice?.id === id ? failedId : undefined].filter(Boolean).join(" ") || undefined;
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
                className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${FOCUS} ${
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
        data-vm-invalid={p.errorId ? "" : undefined}
        aria-describedby={p.errorId}
        onKeyDown={p.onCardKeys}
        onBlur={p.onCardsBlur}
        className="mt-3 grid grid-cols-2 gap-2 @max-[18rem]:grid-cols-1"
        data-voice-card-group
      >
        {p.items.map((v) => {
          const active = v.id === p.selected;
          const roving = v.id === focusId;
          const tone = GENDER_TONE[v.gender];
          const sub = genderWord(v.gender);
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
                tabIndex={roving ? 0 : -1}
                disabled={p.disabled}
                onClick={() => p.onPick(v.id)}
                onFocus={() => p.onCardFocus?.(v.id)}
                className={`flex min-h-12 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[var(--vm-radius-card)] py-2 ps-3 text-start @max-xs:gap-1 @max-xs:ps-2 @max-xs:pe-0 disabled:cursor-not-allowed ${
                  v.sampleUrl ? "pe-1" : "pe-3"
                } ${FOCUS}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{v.name}</span>
                  <span className={`block truncate text-xs font-medium ${tone.text}`}>{sub}</span>
                </span>
                {/* Selected: one treatment on both tints (dark ring + check): readable without colour. */}
                {active && (
                  <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[var(--vm-selected)]" data-vm-check>
                    <path d="M20 6 9 17l-5-5" />
                  </svg>
                )}
              </button>
              {v.sampleUrl && (
                listenToggle({
                  id: v.id,
                  name: v.name,
                  locale: p.locale,
                  state: listenState(v.id),
                  progress: p.progress ?? 0,
                  tabIndex: roving ? 0 : -1,
                  describedBy: listenDescribedBy(v.id),
                  disabled: p.disabled,
                  className: "me-1",
                  onClick: () => p.onListen(v),
                })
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
            listenToggle({
              id: OUTSIDE_ID,
              name: p.outside.name,
              locale: p.locale,
              state: listenState(OUTSIDE_ID),
              progress: p.progress ?? 0,
              describedBy: listenDescribedBy(OUTSIDE_ID),
              disabled: p.disabled,
              onClick: () => p.onListen(p.outside!),
            })
          )}
        </div>
      )}

      {p.languageLine && (p.items.some((v) => v.sampleUrl) || p.outside?.sampleUrl) ? (
        <p id={languageId} className="m-0 mt-2 text-xs text-[var(--vm-muted)]" data-voice-sample-language>
          {p.languageLine}
        </p>
      ) : null}

      {/* Q2: a sample that could not be heard: one line, tied to its « Écouter » (aria-describedby), announced. */}
      <p role="status" className="m-0 mt-2 text-xs font-semibold text-[var(--vm-danger-text)] empty:hidden" {...(failedId ? { id: failedId, "data-voice-listen-failed": failedVoice!.id } : {})}>
        {failedVoice ? t("listenFailed", { name: failedVoice.name || t(failedVoice.gender === "male" ? "unnamedMale" : "unnamedFemale") }) : null}
      </p>

      {p.hidden > 0 && (
        <button
          type="button"
          onClick={(e) => p.onShowAll(!p.showAll, e.currentTarget)}
          aria-expanded={p.showAll}
          data-voice-show-all
          className={`mt-2 min-h-11 cursor-pointer rounded-lg px-1 text-sm font-semibold text-[var(--vm-accent)] underline-offset-4 hover:underline ${FOCUS}`}
        >
          {t(showAllKey(p.gender, p.showAll), { count: p.total })}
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
  /** VoiceModuleProps.sampleLanguage: the ONE language the site's samples are in (data). */
  sampleLanguage?: VoiceSampleLanguage;
  /** The call language selected on the module's visible language row (none shown → undefined). */
  callLanguage?: string | null;
}

/** Arrow keys on the gender filter (roving tabindex): arrows move AND select (a filter is not a draft edit). */
function filterKeys(current: GenderFilter, onPick: (g: GenderFilter) => void) {
  const ids: GenderFilter[] = ["all", "female", "male"];
  return (e: KeyboardEvent<HTMLElement>) => {
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const target = radioKeyTarget(e.key, ids, current, rtl);
    if (target === null) return;
    e.preventDefault();
    onPick(target);
    const group = e.currentTarget;
    requestAnimationFrame(() => group.querySelector<HTMLElement>(`[role="radio"][data-id="${CSS.escape(target)}"]`)?.focus());
  };
}

/** The listen toggle's Audio events (an HTMLAudioElement; a unit's fake may lack them). */
type ProgressAudio = { currentTime?: number; duration?: number; addEventListener?(t: string, f: () => void): void; removeEventListener?(t: string, f: () => void): void };

export function VoiceCards({ locale, voices, value, onChange, disabled, previewRate, outside, sampleLanguage, callLanguage, errorId }: VoiceCardsProps) {
  const labelId = useId();
  const [gender, setGender] = useState<GenderFilter>("all");
  const [showAll, setShowAll] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ audio: unknown; at: number } | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  // Q2: the voice whose sample could not be heard (cleared by the next « Écouter »).
  const [failed, setFailed] = useState<string | null>(null);
  // Q3: the player module arrives with the first « Écouter » (import()); until then `lib` is null and a click waits
  // in `pending` (shown as « loading » at once).
  const lib = useRef<{ mod: typeof import("./sample-player"); player: SamplePlayer<HTMLAudioElement> } | null>(null);
  const pending = useRef<VoiceOption | null>(null);
  // The player's live Audio (pending or playing), as state: what the progress ring is checked against.
  const [audio, setAudio] = useState<HTMLAudioElement | null>(null);

  const selected = value.voiceId || null;
  const items = cardVoices(voices, { gender, showAll, selected });
  const ids = items.map((v) => v.id);
  const focusId = rovingCard(ids, focused, selected);

  const rate = useRef(previewRate);
  useEffect(() => {
    rate.current = previewRate;
  });
  // Registered for stopVoicePreview(); unmount: nothing keeps playing out of reach (a waiting click is dropped too).
  useEffect(() => {
    const stop = () => {
      if (pending.current) {
        pending.current = null;
        setPlaying(null);
      }
      lib.current?.player.stop();
    };
    const unregister = registerVoicePreview({ stop });
    return () => {
      unregister();
      stop();
    };
  }, []);
  // The rate moved while a sample plays: the playing sample follows. ONLY on a rate change (as before Q3): a new
  // sample gets its rate once, when its Audio is made (toggleListen); re-applying it on each play state would write the
  // rate again after play() (suite 10's presence forces 1 in play(): it went blind when Q3 keyed this on `playing`).
  useEffect(() => {
    const a = lib.current?.player.current();
    if (a) lib.current!.mod.applyPreviewRate(a, previewRate);
  }, [previewRate]);
  // The playing sample's progress: null (loading) until it plays, then currentTime / duration at each timeupdate.
  // Keyed by the Audio itself: a new play (even of the same voice) starts at « loading ».
  useEffect(() => {
    const a = (playing ? audio : null) as ProgressAudio | null;
    if (!a?.addEventListener) return;
    const tick = () => setProgress({ audio: a, at: sampleProgress(a) });
    a.addEventListener("playing", tick);
    a.addEventListener("timeupdate", tick);
    return () => {
      a.removeEventListener?.("playing", tick);
      a.removeEventListener?.("timeupdate", tick);
    };
  }, [playing, audio]);
  // The playing voice's sample changed or left the list (e.g. another call language): stop it.
  const heard = useRef<{ id: string; url: string | null } | null>(null);
  const currentUrl = playing ? (voices.find((v) => v.id === playing)?.sampleUrl ?? null) : null;
  useEffect(() => {
    const prev = heard.current;
    if (playing && prev && prev.id === playing && prev.url !== currentUrl) {
      pending.current = null;
      if (lib.current) lib.current.player.stop();
      else setPlaying(null);
    }
    heard.current = playing ? { id: playing, url: currentUrl } : null;
  }, [playing, currentUrl]);
  const listen = (v: VoiceOption) => {
    setFailed(null);
    if (lib.current) {
      lib.current.mod.toggleListen(lib.current.player, v, rate.current, (url) => new Audio(url));
      return;
    }
    // The first « Écouter »: fetch the player. A click on the waiting voice cancels; another voice takes over.
    if (pending.current?.id === v.id) {
      pending.current = null;
      setPlaying(null);
      return;
    }
    const first = pending.current === null;
    pending.current = v;
    setPlaying(v.id);
    if (!first) return;
    void import("./sample-player").then(
      (mod) => {
        if (!lib.current) {
          const player = mod.createSamplePlayer<HTMLAudioElement>({
            onChange: (sample) => {
              setPlaying(sample);
              setAudio(player.current());
            },
            onFailed: setFailed,
          });
          lib.current = { mod, player };
        }
        const waiting = pending.current;
        pending.current = null;
        if (waiting) mod.toggleListen(lib.current.player, waiting, rate.current, (url) => new Audio(url));
      },
      () => {
        const waiting = pending.current;
        pending.current = null;
        setPlaying(null);
        if (waiting) setFailed(waiting.id);
      },
    );
  };

  const pick = (id: string) => pickCard(value, id, onChange, disabled);

  return (
    <VoiceCardsView
      locale={locale}
      labelId={labelId}
      items={items}
      selected={selected}
      gender={gender}
      showAll={showAll}
      total={filterCount(voices, gender)}
      hidden={hiddenCount(voices, selected, gender)}
      focusId={focusId}
      playing={playing}
      progress={playing && progress && progress.audio === audio ? progress.at : null}
      languageLine={sampleLanguageLine(locale, sampleLanguage, callLanguage)}
      disabled={disabled}
      onPick={pick}
      onGender={setGender}
      onShowAll={(next, from) => {
        setShowAll(next);
        // A user's expand only (never on mount): the selected card stays in view.
        if (!next || !selected || !from) return;
        const cards = from.closest("[data-voice-cards]");
        requestAnimationFrame(() => cards?.querySelector(`[data-voice-card="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" }));
      }}
      onListen={listen}
      failed={failed}
      {...(outside ? { outside: { id: OUTSIDE_ID, name: outside.name, gender: outside.gender, ...(outside.sampleUrl ? { sampleUrl: outside.sampleUrl } : {}) } } : {})}
      onCardKeys={disabled ? undefined : cardKeys(ids, focusId, setFocused)}
      onCardFocus={setFocused}
      onCardsBlur={(e) => {
        // Focus left the cards (not to a card's own « Écouter »): the tab stop goes back to the selected card.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(null);
      }}
      onFilterKeys={filterKeys(gender, setGender)}
      {...(errorId ? { errorId } : {})}
    />
  );
}
