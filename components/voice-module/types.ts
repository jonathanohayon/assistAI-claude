// The ONE voice module's contract (Jonathan 16/12: « everything should be common, it is only one module
// standalone, even the test microphone, the dev collapsable »). Mounted WHOLE by reception and by vox.
//
// STANDALONE: nothing in components/voice-module/ imports from app/, components/vox/, components/bricks/ or a
// site's messages (scripts/tests/voice-module-boundary.test.ts). Each site passes DATA + CAPABILITIES + two
// callbacks (onChange, startTest) and maps the draft to its OWN existing save body (no contract change in step 1).
//
// LAYOUT, final from day one (VP 16/12; step 2, tamaraVlad, changes data, not layout), top to bottom:
//   engine row · call-language row (when their capability is on)
//   voice cards, 2 columns by gender + « Toutes / Féminine / Masculine » + « Voir les N voix », « Écouter » per card
//   style PRESET chips (Chaleureux / Professionnel / Dynamique / Posé) + « Rythme de parole » slider (+ Réinitialiser)
//   « Plus de réglages » (collapsible): the fine scales (warmth, emotion) the engine's hidden-control rule allows,
//       then the site's own extra fields (slot)
//   « Réglages développeur » (collapsible, its capability): the site's developer / admin fields (slot)
//   the mic test card + its conversation box (beside the panel on desktop, under it at 390)
// NO save button: each site saves with its own existing bar (reception: the config form's dock; vox: the agent
// editor's dirty / save bar).

export type VoiceModuleLocale = "fr" | "en" | "he";

export type VoiceGender = "female" | "male";

/** One voice card. */
export interface VoiceOption {
  id: string;
  /** The voice's display name (« Liat »). */
  name: string;
  gender: VoiceGender;
  /** A same-origin sample for « Écouter »; absent → no listen button on that card. */
  sampleUrl?: string;
  /** Shown first, before « Voir les N voix ». */
  featured?: boolean;
}

/** Today's vox engine lines (EngineSelect), as data. Engine names are display labels (the bundle guard's cut-out). */
export interface VoiceEngineStatus {
  /** « Comme le compte » is selected: the engine a call in the draft language uses now. */
  autoMeans?: string;
  /** The saved language is not spoken by the selected engine (legacy): that language's label + what calls use. */
  storedMismatch?: { language: string; engine: string };
  /** The selected option is an admin's pin: the « (réglage administrateur) » tag under the select. */
  adminPinned?: boolean;
}

/** A select option (engine, call language). */
export interface ModuleOption {
  id: string;
  label: string;
  /** Shown only to an admin (the capability `admin`); never offered to an owner otherwise. */
  adminOnly?: boolean;
}

/** The fine scales the engine's hidden-control rule may show (tamara-voice ui-core voice-style). */
export type FineScaleKey = "warmth" | "emotion";

export const STYLE_PRESET_IDS = ["warm", "professional", "dynamic", "calm"] as const;
export type StylePresetId = (typeof STYLE_PRESET_IDS)[number];

/**
 * What THIS site / viewer / engine may see. Computed by the site from its own rules (the hidden-per-engine
 * rule, the admin gating, the plan), never inside the module: a control is shown only when its flag is true,
 * so the module can never open a control a site didn't allow.
 */
export interface VoiceModuleCapabilities {
  engineRow: boolean;
  languageRow: boolean;
  /** The preset chips (reception step 1: admin only, as today; vox: step 2). */
  presets: boolean;
  /** The chips are shown ONLY because the viewer is an admin (reception step 1): they carry the admin badge. */
  presetsAdminOnly?: boolean;
  /** « Rythme de parole ». */
  pace: boolean;
  /** The fine scales the engine allows for this viewer; [] → none. */
  fineScales: readonly FineScaleKey[];
  /** « Plus de réglages » is rendered (it holds the fine scales and / or the site's extra-fields slot). It also
   *  renders whenever a fine scale or one of the « Plus de réglages » field capabilities below is on. */
  moreSettings: boolean;
  /** « Réglages développeur » is rendered (developer mode or admin, the site decides). */
  developer: boolean;
  /** The viewer is an admin (adminOnly options, the admin badge). */
  admin: boolean;
  /** The mic test card is shown. */
  micTest: boolean;
  // ── « Plus de réglages » fields (reception's VoiceBrick level 2). Each one is its OWN capability: off or
  // absent → that control is not in the DOM and its draft key is never written. Reception: on, as VoiceBrick shows
  // them today (unconditionally); vox: off. Any of them on also renders « Plus de réglages » (./more-fields).
  /** « Patience avant de répondre » (1..5 slider). */
  patience?: boolean;
  /** « Le client peut couper la parole » (toggle). */
  bargeIn?: boolean;
  /** « Rester dans la langue par défaut » (toggle). */
  languageLock?: boolean;
  /** « Réduction du bruit de fond » (1..10 slider). */
  noise?: boolean;
  /** « Mots à bien reconnaître » (a list, 50 × 40 chars). */
  keyTerms?: boolean;
  /** « Prononciations » (term → say-as, 50 × 40 / 80 chars). */
  pronunciations?: boolean;
}

/** One « Prononciations » entry. */
export interface VoicePronunciation {
  term: string;
  sayAs: string;
}

/** The editable state. `null` = « not set » (the stored default applies). */
export interface VoiceModuleDraft {
  engineId: string | null;
  language: string | null;
  voiceId: string;
  preset: StylePresetId | null;
  /** 0..4, the slider's notch; 2 = normal. */
  pace: number | null;
  scales: Partial<Record<FineScaleKey, number>>;
  // ── « Plus de réglages » fields: present only when the site turns their capability on (absent = not offered).
  /** 1..5 AS SHOWN: 1 = answers quickly … 5 = waits longest (the site maps its own stored scale). */
  patience?: number;
  bargeIn?: boolean;
  languageLock?: boolean;
  /** 1..10, higher filters more. */
  noiseReduction?: number;
  keyTerms?: readonly string[];
  pronunciations?: readonly VoicePronunciation[];
}

/** Which control the user just edited: the site's adapter keeps the « only what was edited » rule with it. */
export type VoiceModuleEdit =
  | { kind: "engine" }
  | { kind: "language" }
  | { kind: "voice" }
  | { kind: "preset" }
  | { kind: "pace" }
  | { kind: "paceReset" }
  | { kind: "scale"; key: FineScaleKey }
  // « Plus de réglages » fields (one kind per capability).
  | { kind: "patience" }
  | { kind: "bargeIn" }
  | { kind: "languageLock" }
  | { kind: "noise" }
  | { kind: "keyTerms" }
  | { kind: "pronunciations" };

/** A running mic test, from the site's own transport. */
export interface VoiceTestSession {
  /**
   * The limit the SERVER enforces for this session (ms), from the session's own answer (its 200's top-level
   * `maxSeconds` × 1000): never a client constant. `null` = the server did not say → the card shows NO
   * countdown (never a guessed number).
   */
  limitMs: number | null;
  /** Subscribe to the conversation lines (the box under the mic card). Returns an unsubscribe. */
  onLine(listener: (line: { who: "agent" | "caller"; text: string }) => void): () => void;
  /** Subscribe to state changes ("connecting" | "live" | "ended" | "error"). Returns an unsubscribe. */
  onState(listener: (state: VoiceTestState, detail?: { reason?: string }) => void): () => void;
  stop(): void;
  /** Mutes / unmutes the caller's microphone. Optional: the card shows its mute toggle ONLY when the session has it. */
  setMuted?(muted: boolean): void;
}

export type VoiceTestState = "connecting" | "live" | "ended" | "error";

export interface VoiceModuleProps {
  locale: VoiceModuleLocale;
  capabilities: VoiceModuleCapabilities;
  voices: readonly VoiceOption[];
  /** The engine row's options (capability engineRow). */
  engines?: readonly ModuleOption[];
  /** The call-language row's options (capability languageRow). */
  languages?: readonly ModuleOption[];
  value: VoiceModuleDraft;
  /** Every edit: the new draft + which control changed. No save here. */
  onChange(next: VoiceModuleDraft, edit: VoiceModuleEdit): void;
  /**
   * Starts a mic test with the site's own transport (capability micTest). Resolves once the session is LIVE.
   * Rejects with a VoiceTestError (./test-messages: a reason key the module words itself) or a bare reason key;
   * anything else reads as "failed".
   */
  startTest?: () => Promise<VoiceTestSession>;
  /** Disables every control (a save in flight). */
  disabled?: boolean;
  /** Site-only fields rendered INSIDE the module's collapsibles (reception's patience, barge-in…; admin fields). */
  /**
   * DATA for the module's own lines (no site JSX, VP 16/12; the module words them from ./messages.ts in fr / en / he).
   * Each is drawn only when given; reception passes none.
   */
  /** Under the engine row (only when it shows): today's vox EngineSelect lines. */
  engineStatus?: VoiceEngineStatus;
  /** Under the language row: an engine change cleared the language (« Choisissez une langue pour ce moteur. »). */
  languageNote?: "chooseLanguage";
  /**
   * Under the cards, after a language / engine change: the equivalent voice pre-selected (« …pour cette langue » /
   * « …pour ce moteur », its « Écoutez-la » form only when the SELECTED card has a sample), or « choose a voice ».
   */
  voiceNote?: "closestLanguage" | "closestEngine" | "chooseVoice";
  /** The voice the calls use now is not among the cards: « Voix actuelle : {name} » + its « Écouter » when it has a sample. */
  currentVoiceOutsideList?: { name: string; gender: VoiceGender; sampleUrl?: string };
  /** « Écouter » fait entendre la voix seule (its mic form with the mic card), shown only when a voice has a sample. */
  listenHint?: boolean;
  /** Fine scales still « en test »: a tag on each + the hint once, shown ONLY when capabilities.admin. */
  testingScales?: readonly FineScaleKey[];
  /** The playback rate « Écouter » applies (the pace's preview), default 1. */
  previewRate?: number;
}
