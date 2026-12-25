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

/** A language the « Écouter » samples can be recorded in (lib/voice/public.ts SAMPLE_LANGUAGES). */
export type VoiceSampleLanguage = "fr" | "en" | "he";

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

/** « Ton » (./ToneCards.tsx). "default" = the voice as it is. */
export type ToneId = "default" | StylePresetId;
/** "custom" = an older warmth / expressiveness setting, kept until a tone is chosen: read, never picked. */
export type ToneValue = ToneId | "custom";
/** What the site shows for the tone: the cards, or the one sentence saying why there is no choice. */
export type ToneCapability = { offered: readonly ToneId[] } | { closed: "role" | "engine" };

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
  /** « Ton », first in « Plus de réglages ». Absent = nothing of it is in the DOM. */
  tone?: ToneCapability;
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
  /**
   * The voice cards (+ « Écouter », the voice notes, « Voix actuelle », the listen hint). Absent = true (reception,
   * vox's « Tamara mène »). false = none of them is in the DOM, and `voiceChoiceNote` (when given) says why
   * (vox's « Tamara prête sa voix »: the worker speaks every line with one fixed voice, so a voice choice would
   * change nothing audible; VP 16/12 stopgap). The style controls follow their OWN capabilities (the site turns
   * them off too).
   */
  voiceChoice?: boolean;
  // ── « Plus de réglages » fields (reception's VoiceBrick level 2). Each one is its OWN capability: off or
  // absent → that control is not in the DOM and its draft key is never written. Reception: on, as VoiceBrick shows
  // them today (unconditionally); vox: off. Any of them on also renders « Plus de réglages » (./more-fields).
  /** « Patience avant de répondre » (1..5 slider). */
  patience?: boolean;
  /** « L'appelant peut couper la parole » (toggle). */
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
  /** « Ton »: present only when the site offers it. */
  tone?: ToneValue;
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
  | { kind: "tone" }
  /** `clearsExactSpeed`: the draft had an exact speed (dev.speed, « Vitesse exacte »); this touch cleared it (the
   *  next draft's dev.speed is null), as VoiceBrick's slider did. Absent = there was none. */
  | { kind: "pace"; clearsExactSpeed?: true }
  | { kind: "paceReset"; clearsExactSpeed?: true }
  | { kind: "scale"; key: FineScaleKey }
  // « Plus de réglages » fields (one kind per capability).
  | { kind: "patience" }
  | { kind: "bargeIn" }
  | { kind: "languageLock" }
  | { kind: "noise" }
  | { kind: "keyTerms" }
  | { kind: "pronunciations" }
  | VoiceModuleDevEdit
  | VoiceModuleAdminEdit;

/** A running mic test, from the site's own transport. */
export interface VoiceTestSession {
  /**
   * The limit the SERVER enforces for this session (ms), from the session's own answer (its 200's top-level
   * `maxSeconds` × 1000): never a client constant. `null` = the server did not say → the card shows NO
   * countdown (never a guessed number).
   */
  limitMs: number | null;
  /**
   * The test's elapsed time counts against the account's minutes (trial / included). DATA from the site's
   * adapter (tamaraVlad 16/12, from code: every minute counter sums all calls rows, tests included), so
   * « connection lost » can say so ONLY where true. Absent = not metered.
   */
  metered?: boolean;
  /** Subscribe to the conversation lines (the box under the mic card). Returns an unsubscribe. */
  onLine(listener: (line: { who: "agent" | "caller"; text: string }) => void): () => void;
  /** Subscribe to state changes ("connecting" | "live" | "ended" | "error"). Returns an unsubscribe. */
  onState(listener: (state: VoiceTestState, detail?: { reason?: string }) => void): () => void;
  stop(): void;
  /** Mutes / unmutes the caller's microphone. Optional: the card shows its mute toggle ONLY when the session has it. */
  setMuted?(muted: boolean): void;
  /**
   * Q1: who is speaking now, from the room's ACTIVE-SPEAKER signal (received, client-side; nothing is published):
   * "agent" when a remote participant speaks, "caller" when only the local one does, null when nobody does.
   * Optional: absent → the card's pill only ever says « Tamara vous écoute » (a speaking state is never guessed).
   */
  onSpeaking?(listener: (who: VoiceTestSpeaker) => void): () => void;
  /**
   * The test runs on ANOTHER engine than the one it should run on (that one did not start). Display names, from the
   * site's server. Called only when they differ. Optional: absent / never called → no line.
   */
  onOtherEngine?(listener: (names: VoiceTestOtherEngine) => void): () => void;
  /**
   * How many questions the customer's own agent answered, or failed to answer, since the start (running totals from
   * the voice service). 0 / 0 = it was never asked. Optional: absent / never called → no line (never a guess).
   */
  onAgentCount?(listener: (count: VoiceTestAgentCount) => void): () => void;
}

/** Finished questions to the customer's agent: whole numbers, never words. */
export type VoiceTestAgentCount = { answered: number; failed: number };

/** The engine that did not start, and the one the test uses instead (display names). */
export type VoiceTestOtherEngine = { requested: string; used: string };

/** Where an account whose tests are refused can go: its plans (online payment open) or the support contact. */
export type VoiceTestAccountAction = { kind: "billing" | "contact"; href: string };

export type VoiceTestSpeaker = "agent" | "caller" | null;

/**
 * onState's states. "ended" carries detail.reason: "limit" (the server's limit was reached) or "remote" (the other
 * side ended the session); "error" carries a reason key (./test-messages VoiceTestReason, e.g. "connection_lost").
 */
export type VoiceTestState = "connecting" | "live" | "ended" | "error";

/** The phases a site's transport goes through BEFORE startTest() resolves (Q1, a UI-only contract addition). */
export type VoiceTestPhase = "mic" | "connecting";

/** startTest()'s optional second argument. */
export interface VoiceTestStartOptions {
  /**
   * Called by the adapter around its steps: "mic" right before the browser's microphone prompt (getUserMedia, or
   * the room's microphone publish), "connecting" right before the session token / the room connect. Without it the
   * card goes straight to « Connexion… », as before.
   */
  onPhase?: (phase: VoiceTestPhase) => void;
}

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
   * anything else reads as "failed". It receives the module's live `value` (VP « test what you see »): a site whose
   * route takes a profile builds it from that draft; one whose route does not yet ignores it.
   */
  startTest?: (draft: VoiceModuleDraft, options?: VoiceTestStartOptions) => Promise<VoiceTestSession>;
  /**
   * DATA for the test card's honest line when `dirty`: true → the test runs the CURRENT (unsaved) settings
   * (« Vous testez vos réglages actuels, pas encore enregistrés. », vox); false / absent → it runs the SAVED ones
   * (« Le test utilise vos réglages enregistrés, pas vos modifications. » + LiveTest.saveFirst, reception). THE
   * flip: reception sets it to true in the PR that makes its token route take the draft's profile.
   */
  testUsesDraft?: boolean;
  /**
   * VP 18/12: what the test's DRAFT carries (reception: voice + pace; vox: voice, language, engine, pace, style).
   * With testUsesDraft, the honest line then says « all / some / none » of the edits are in the test
   * (./test-coverage.ts). Absent → today's single sentence.
   */
  testCarries?: readonly ("voice" | "language" | "engine" | "pace" | "style" | "tone")[];
  /** The site has unsaved changes (the honest line shows only then). */
  dirty?: boolean;
  /**
   * The link under a test refused for the ACCOUNT's state (trial over, subscription expired), decided by the site's
   * server. Absent / null = none: the card says the fact alone.
   */
  testAccountAction?: VoiceTestAccountAction | null;
  /** The mic card's id, for a link that opens the page at it. */
  testAnchor?: string;
  /**
   * The mic test runs on ANOTHER engine than the one selected on the engine row: the card says so. `name` = the
   * engine it runs on (null = not nameable here). Absent = the test runs on the selected engine.
   */
  testEngine?: { name: string | null };
  /** Disables every control (a save in flight). */
  disabled?: boolean;
  /** Site-only fields rendered INSIDE the module's collapsibles (reception's patience, barge-in…; admin fields). */
  /**
   * DATA for the module's own lines (no site JSX, VP 16/12; the module words them from ./messages.ts in fr / en / he).
   * Each is drawn only when given; reception passes none.
   */
  /** Under the engine row (only when it shows): today's vox EngineSelect lines. */
  engineStatus?: VoiceEngineStatus;
  /**
   * Under the engine row: the engine on screen may misreport the customer's agent's answer. Given (true or false) = a
   * polite live region is held there, so the line is read out when it appears; absent (reception) = nothing at all.
   */
  engineInTest?: boolean;
  /** Under the language row: an engine change cleared the language (« Choisissez une langue pour ce moteur. »). */
  languageNote?: "chooseLanguage";
  /**
   * Under the cards, after a language / engine change: the equivalent voice pre-selected (« …pour cette langue » /
   * « …pour ce moteur », its « Écoutez-la » form only when the SELECTED card has a sample), or « choose a voice ».
   */
  voiceNote?: "closestLanguage" | "closestEngine" | "chooseVoice" | "chooseVoiceEngine";
  /** The voice the calls use now is not among the cards: « Voix actuelle : {name} » + its « Écouter » when it has a sample. */
  currentVoiceOutsideList?: { name: string; gender: VoiceGender; sampleUrl?: string };
  /** « Écouter » fait entendre la voix seule (its mic form with the mic card), shown only when a voice has a sample. */
  listenHint?: boolean;
  /** Fine scales still « en test »: a tag on each + the hint once, shown ONLY when capabilities.admin. */
  testingScales?: readonly FineScaleKey[];
  /** The playback rate « Écouter » applies (the pace's preview), default 1. */
  previewRate?: number;
  /**
   * DATA (Q2, « Écouter » honesty): the ONE language every `sampleUrl` is recorded in, when the site has a single
   * language's samples (reception: the account's language). Absent = the samples follow the call language selected
   * on the language row (vox: each sampleUrl is the DRAFT language's, none when that language has no sample). When
   * given and not the call language on screen, the module says it under the cards (« Les extraits … sont en hébreu. »).
   */
  sampleLanguage?: VoiceSampleLanguage;
  /** In place of the voice cards when capabilities.voiceChoice is false: the module's own line saying why. */
  voiceChoiceNote?: "lendVoice";
  /**
   * A refused save's NEUTRAL field ids (VP Q2 item 1; the site maps its 400's `fields` through its fieldIdOf), as
   * plain strings. Each id whose control is on screen gets its sentence (./field-sentences.ts) ON that control
   * (aria-invalid + aria-describedby), the FIRST one gets the focus (its disclosure opened), and they are
   * announced once (a polite live region). An unknown id or one whose control is not on screen is the SITE's
   * (./field-errors.ts fieldErrorPlacement → its generic sentence, where it shows it today). A new array per
   * refusal; a list that only shrank (remainingFieldErrors after an edit) neither re-focuses nor re-announces.
   */
  fieldErrors?: readonly string[];
}

// ── « Réglages développeur »: the module-owned developer / admin fields ─────────────────────────────────────────
// Ported from reception's VoiceBrick level 3 (developer mode: « our limits » + the exact speed; admins: the voice
// profile fields of VoiceAdminFields that name no supplier). Each control renders ONLY when its own capability is
// on AND `capabilities.developer` is on (it sits inside that disclosure): off → absent from the DOM. A site that
// never sets them (vox) gets none, and its draft never carries `dev`. Declared as interface MERGES so this block
// stays additive (the capabilities, the draft and the props above gain optional members).

/** « our limits », in reception's order (components/bricks/voice/voice-ui.ts OUR_ADVANCED_FIELDS). */
export const DEV_LIMIT_KEYS = ["minInterruptionMs", "idleHangupSec", "maxDurationMin"] as const;
export type DevLimitKey = (typeof DEV_LIMIT_KEYS)[number];

/** A limit's range: the SITE's own validation data (reception: voice-ui.ts ADVANCED_LIMITS), never a module constant. */
export interface DevLimitRange {
  min: number;
  max: number;
  step: number;
  unit: "ms" | "s" | "min";
}

/** The language hint's values (lib/voice-profile.ts LANGUAGE_HINTS, pinned by scripts/tests/voice-module-dev-fields.test.ts). */
export const LANGUAGE_HINT_IDS = ["auto", "fr", "he", "en"] as const;
export type LanguageHintId = (typeof LANGUAGE_HINT_IDS)[number];

export interface VoiceModuleCapabilities {
  /** « our limits »: the three call limits + their hint (reception: developer mode or admin, showLevel3). */
  devLimits?: boolean;
  /** « Vitesse exacte »: the exact speed, empty = follows the pace (reception: showLevel3). */
  devSpeed?: boolean;
  /** « Indice de langue » (admin). */
  adminLanguageHint?: boolean;
  /** « Mots de remplissage » (admin). */
  adminFillers?: boolean;
  /** « Style de parole », free text (admin). */
  adminSpeakingStyle?: boolean;
}

/** The developer fields' values. A field absent = the site has none to show (its control stays absent). */
export interface VoiceModuleDevDraft {
  limits?: Record<DevLimitKey, number>;
  /** The exact speed; null = follows the pace. */
  speed?: number | null;
  languageHint?: LanguageHintId;
  fillers?: boolean;
  speakingStyle?: string;
}

export interface VoiceModuleDraft {
  /** The developer fields (only a site that turns them on fills it). */
  dev?: VoiceModuleDevDraft;
}

export type VoiceModuleDevEdit =
  | { kind: "devLimit"; key: DevLimitKey }
  | { kind: "devSpeed" }
  | { kind: "adminLanguageHint" }
  | { kind: "adminFillers" }
  | { kind: "adminSpeakingStyle" };

/** The site's validation data for the developer fields (required when devLimits / devSpeed is on). */
export interface VoiceModuleDevData {
  limitRanges: Record<DevLimitKey, DevLimitRange>;
  /** The exact speed's clamp (reception: voice-ui.ts SPEED_LIMITS). */
  speedRange: { min: number; max: number };
}

/**
 * How the voice on screen takes the speed: "exact" = a number is honoured; "steps" = the five notches only;
 * "asked" = the notches are an instruction to the voice (the result varies). A site's data; absent = unknown.
 */
export type VoiceSpeedKind = "exact" | "steps" | "asked";

export interface VoiceModuleProps {
  devFields?: VoiceModuleDevData;
  speedKind?: VoiceSpeedKind;
  /**
   * With speedKind "asked": the pace hardly moves this voice, said instead of « the pace is an instruction ». Given
   * (true or false) = the note sits in a polite live region; absent (reception) = the note as it was.
   */
  paceBarely?: boolean;
}

// ── « Réglages développeur »: the DESCRIBED admin fields (VP 16/12, « described admin fields ») ─────────────────
// Reception's admin engine block (engine, its prices and lines, model, voice per engine, engine-dependent selects,
// the voice samples) names suppliers, so neither the module nor reception's always-loaded adapter may spell it. The
// site describes it instead: a CLOSED union of exactly five field types (no custom render, no ReactNode, no HTML
// string), loaded by the site's own `loadAdminFields` (its supplier words travel only in the site's lazy chunk).
// Capability `adminEngine` off → the loader is never called and nothing renders.

export type AdminNoteTone = "warning" | "warningStrong" | "danger";

export type AdminFieldStatusKind = "idle" | "busy" | "done" | "error";

/** `fieldId` (select / text / toggle): the NEUTRAL field id this field edits (e.g. "advanced.model"), so a refused
 *  save naming it shows its sentence on this field (./field-errors.ts). Absent = none. */
export type AdminField =
  | { type: "select"; id: string; label: string; fieldId?: string; value: string; options: Array<{ value: string; label: string }>; hint?: string }
  /** maxLength: the site's own input limit (e.g. 40 for a voice id), kept from today's field. */
  | { type: "text"; id: string; label: string; fieldId?: string; value: string; hint?: string; maxLength?: number }
  | { type: "toggle"; id: string; label: string; fieldId?: string; value: boolean; hint?: string }
  /**
   * A button. `busy` disables it; `done` / `error` / `idle` only show the status (VoiceSamplesAdmin's button stayed
   * clickable after a run). `disabled`: the site's own rule (e.g. no key, all ready before any run).
   * `status.live`: the status line is announced (aria-live).
   */
  | { type: "action"; id: string; label: string; status: { kind: AdminFieldStatusKind; text?: string; live?: "polite" }; disabled?: boolean }
  /**
   * A line of text, optionally followed by ONE same-origin link (a path starting with « / », drawn as a plain <a>;
   * any other href is refused: not drawn) and then `after` (the sentence's end after the link). `live`: announced.
   * `tone` (default: a muted line), each its own token so a site keeps its exact colours:
   *   warning = bold, --vm-warning-text; warningStrong = bold, --vm-warning-strong-text; danger = --vm-status-danger-text.
   * `role`: the line's role (note: an advisory; status: announced as a status).
   */
  | {
      type: "note";
      id: string;
      text: string;
      link?: { href: string; label: string };
      after?: string;
      live?: "polite";
      tone?: AdminNoteTone;
      role?: "note" | "status";
    };

export type AdminFieldType = AdminField["type"];

export interface AdminFieldSet {
  fields: AdminField[];
  /**
   * Fields drawn LAST in the developer panel, after our limits and the exact speed (reception: the voice samples,
   * last today as « maintenance »). Same five types.
   */
  tail?: AdminField[];
}

export interface VoiceModuleCapabilities {
  /** The described admin fields (reception: admins; vox: never). */
  adminEngine?: boolean;
}

export type VoiceModuleAdminEdit = { kind: "adminField"; id: string; value: string | boolean } | { kind: "adminAction"; id: string };

export interface VoiceModuleProps {
  /**
   * Called ONCE, on the developer disclosure's FIRST OPEN (Q3, VP item 9: the admin chunk and its loader wait until
   * the admin opens « Réglages développeur »; before Q3 it ran on mount), and only when capabilities.adminEngine AND
   * capabilities.developer are on. Its result is shown until the site passes `adminFields`.
   */
  loadAdminFields?: () => Promise<AdminFieldSet>;
  /** The site's CURRENT descriptors (after the first load): they win over the loader's result. */
  adminFields?: AdminFieldSet;
}

// ── Q3 (VP item 5): the saved value (« modifié » + per-control « Réinitialiser ») and the engine's hidden controls ──

/** A style control the ENGINE on screen does not set, though another engine does (vox's engine row). */
export type EngineHiddenControl = "pace" | FineScaleKey;

export interface VoiceModuleProps {
  /**
   * DATA: the draft as last SAVED (the site's own saved value, mapped like `value`). Given → each DISCLOSURE whose
   * controls differ from it shows the module's « Modifié » mark, and each changed preset / fine scale / « Plus de
   * réglages » field shows its own « Réinitialiser » (back to THIS saved value). Absent → neither (e.g. a surface
   * that has no saved value to compare with). The pace keeps its own « Réinitialiser » (→ Normal), unchanged.
   */
  saved?: VoiceModuleDraft;
  /**
   * DATA: the style controls the engine on screen does not set while another engine the site offers does (vox's
   * engine row). Each one keeps its place: the module draws one sentence there (« Ce moteur ne règle pas … »)
   * instead of the control, in a slot that holds the control's last height (no jump on an engine change). The
   * control itself stays behind its capability (off here). Absent / [] = none. IGNORED unless capabilities.engineRow
   * is on (the sentence names « ce moteur »: only where an engine row is visible).
   */
  engineHidden?: readonly EngineHiddenControl[];
}
