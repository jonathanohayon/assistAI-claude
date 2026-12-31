// Headless state of the add-agent wizard (V6), framework-free so the tests
// drive it without a DOM; ./use-wizard.ts is the React binding. No markup,
// no copy: kinds only.
//
// THE CREATION PLAN (VP, 30/11: "nobody takes a number before their agent
// has answered a test"), in C3's order:
//   1 "details" Votre agent: name, https address, Tamara's role, the
//               voice. "Continuer" CREATES the connector without a number
//               (POST, ./wizard-requests.ts create); its secret comes back
//               ONCE and is shown on this step, before moving on. Back to
//               this step later edits the SAME connector (PATCH): there is
//               never a second create.
//   2 "test"    Testez: the existing test route; the outcome in words (a
//               pass with this try's time, V10). Continuing without a
//               passing test is allowed. A mode saved after a finished test
//               turns it into "mode_changed" (run it again).
//   3 "number"  Son numéro: propose (search only, for this connector: up to
//               5 numbers + the signed offer token) → claim one of them WITH
//               an idempotencyKey and that token, bought AND attached to this
//               connector in one step. The attach is what lets the agent go
//               online. A number whose purchase failed (purchase_failed) or
//               that is taken (number_taken) is DROPPED from the list and the
//               next one is offered (never the dead number again); a stale
//               offer (offer_stale: > 10 min, or not this proposal) is
//               proposed again automatically (a fresh token), never claimed
//               by itself. "En voir un autre" = propose with every shown
//               number excluded (a fresh token).
// Nothing is created before the step that creates it; back is always
// possible (step 1's back is the list, the caller's link).
//
// The idempotency key: ONE per (attempt, connector, number), generated when
// the claim starts, kept with the connectorId and the number, REUSED when the
// same claim is sent again (a network failure, a twin still buying, a
// double click: a click while a claim is in flight returns that same claim,
// no second request), and dropped after a success or a terminal refusal (the
// next attempt gets a new key). Another number or another connector → a new
// key.
//
// Switches (the server's word, booleans only): `writable` false → every
// action is a no-op HERE (no request is ever sent); `numbersOpen` false →
// step 3 neither proposes nor claims.
// The secret: memory only, shown on step 1 right after the create, dropped
// as soon as the customer leaves step 1. It never comes back.

import { parseContains } from "../number-contains";
import type { ConnectorMode } from "../types";
import { CONNECTOR_NAME_MAX } from "../validate";
import { connectorRequests, storedTestPassed, testAfterChange, voidsTest, type FetchLike, type TestState } from "./connector-requests";
import {
  CLAIM_BLOCKING,
  CLAIM_RETRY_SAME_KEY,
  wizardRequests,
  WIZARD_COUNTRY,
  type ClaimRefusal,
  type CreateBody,
  type CreateRefusal,
  type ProposeRefusal,
  type UpdateBody,
} from "./wizard-requests";
import { refusedAddress, wizardUrlProblem, type RefusedAddress } from "./wizard-url";

/** Claim tries in all while the server says a twin claim is still buying. */
export const CLAIM_IN_PROGRESS_TRIES = 3;

export const WIZARD_STEPS = ["details", "test", "number"] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export type WizardDraft = { name: string; url: string; mode: ConnectorMode; voiceId: string };

/** A problem on step 1, by field: the client check, or the server's refusal. */
export type DetailsProblem =
  | { field: "name"; reason: "empty" | "too_long" }
  | { field: "url"; reason: RefusedAddress }
  | { field: "voice"; reason: "invalid" }
  | { field: "form"; reason: CreateRefusal };

export type NumberState = {
  /** The country searched and claimed in (setCountry). */
  country: string;
  /** Countries the server refused since the page loaded: shown as not offered, never asked for again. */
  closed: readonly string[];
  /** The offered number (E.164, as the API gave it): the one a claim takes (offers[0] unless chooseOffer picked another), or null. */
  offer: string | null;
  /** The current proposal's numbers still claimable (failed / taken ones dropped), the API's order. */
  offers: string[];
  /** The current proposal's signed token, sent with the claim (null = none). */
  offerToken: string | null;
  offerState: "idle" | "loading" | "ready" | "none" | "refused";
  proposeError: ProposeRefusal | null;
  /** Every number shown so far under the current « contient » filter ("En voir un autre" excludes them; a changed filter resets it). */
  shown: string[];
  /** The « contient » field as typed (#722); checked (parseContains) before every proposal. */
  contains: string;
  /** The field was refused on the last search attempt (nothing was sent). */
  containsInvalid: boolean;
  /** The digits the CURRENT result was searched with (null = no filter): the empty line names them. */
  searchedContains: string | null;
  /** The running claim's key, with what it was made for. */
  attempt: { key: string; connectorId: string; e164: string } | null;
  claiming: boolean;
  claimError: ClaimRefusal | null;
  /** A refusal after which no claim button is shown (the line says why). */
  blocked: boolean;
  /** The number bought and attached to this agent. */
  claimed: string | null;
};

export type WizardState = {
  step: WizardStep;
  draft: WizardDraft;
  problem: DetailsProblem | null;
  busy: boolean;
  /** The created connector (step 1's create, or the resumed one). */
  connector: { id: string } | null;
  /** Step 1 as last saved (before the create: as the page opened): what differs is unsaved. */
  base: WizardDraft;
  /** The secret, ONCE, right after the create (step 1 only). */
  secret: string | null;
  /** The address is kept on the server (a resumed agent): an empty field keeps it. */
  urlKept: boolean;
  /** "mode_changed": the mode was saved after a finished test (its time is dropped). */
  test: TestState;
  /**
   * The agent's last test as the SERVER stored it (a resumed agent's row, then
   * each test's answer). The "Testez" step reads as done only from this
   * (wizardTestDone), never from having walked past it.
   */
  lastTest: WizardStoredTest;
  number: NumberState;
};

export type WizardStoredTest = { lastTestAt: string | null; lastTestOk: boolean | null };

/**
 * Something typed on step 1 would be lost by leaving. Before the create, the demo's address or an empty one is only the
 * demo / own choice, not something typed; after it, an empty address means the saved one is kept.
 */
export function wizardUnsaved(s: Pick<WizardState, "draft" | "base" | "connector" | "busy">, demoUrl?: string): boolean {
  const { draft: d, base: b } = s;
  const url = d.url.trim();
  return s.busy || d.name.trim() !== b.name.trim() || d.mode !== b.mode || d.voiceId !== b.voiceId || (url !== "" && url !== b.url.trim() && (!!s.connector || url !== demoUrl));
}

/** The stepper's "Testez" is done ONLY when the server stored a pass for this agent. */
export function wizardTestDone(s: Pick<WizardState, "lastTest">): boolean {
  return storedTestPassed(s.lastTest);
}

/**
 * A SUCCESSFUL test for step 2's button hierarchy (VP 14/12): this session's
 * test answered "ok", or the server stored a pass for this agent. A failure,
 * a refusal, a test in flight with no stored pass, or a mode saved after the
 * test (both cleared) → false.
 */
export function wizardTestSucceeded(s: Pick<WizardState, "test" | "lastTest">): boolean {
  const t = s.test;
  return (t !== null && typeof t === "object" && t.kind === "ok") || storedTestPassed(s.lastTest);
}

export type WizardInput = {
  writable: boolean;
  numbersOpen: boolean;
  /** lib/net/safe-url.ts ALLOWED_PORTS, handed over by the server page. */
  allowedPorts: readonly number[];
  /** The voices the customer may pick (the first is the default). */
  voiceIds: readonly string[];
  /** The voice the account's calls use now (the server's voiceChoice.current); null = none in the list. */
  initialVoiceId?: string | null;
  /** A NEW agent's address on arrival (the demo agent's, chosen in advance); a resumed agent keeps its own. Absent = empty. */
  initialUrl?: string;
  /** The demo agent's address: an agent created on it goes straight to the test, its secret is not shown. */
  demoUrl?: string;
  fetchImpl: FetchLike;
  /** A new idempotency key (default: crypto.randomUUID). */
  newKey?: () => string;
  /** The pause before an automatic retry of a claim still in progress (default 1500 ms; tests pass 0). */
  retryDelayMs?: number;
  /** Resume an agent left before its number: straight to step 3. */
  /** `url`: B7's saved address, shown in the field (absent = kept, not read). */
  /** `lastTestAt` / `lastTestOk`: the agent's stored last test (absent = none). */
  resume?: WizardResume;
  /**
   * VP 14/12: the claim gate's refusal, computed on the SERVER at page load
   * (lib/connectors/number-cost.ts numberClaimGate): step 3 starts BLOCKED
   * with that refusal's own claim sentence, and no proposal is ever sent. A
   * courtesy only: the claim's 409 stays the authority (an entitled account
   * whose state changes is still blocked by the claim's answer, as before).
   * null / absent = not known to be refused.
   */
  numberRefusal?: ClaimRefusal | null;
  /** Step 1 as typed before the visitor left the page, over this same empty form: put back, still unsaved. Never with `resume`. */
  restore?: WizardDraft | null;
  /** The country chosen at first (the server's default); absent = WIZARD_COUNTRY. */
  country?: string;
  /**
   * After EVERY successful write: the create (« Continuer »), a step-1 change (PATCH), a test the
   * server stored, a number claimed: the app shell's rail re-reads (components/vox/rail-refresh.ts).
   * Never after a refusal. Read once (the store is made once per mount): pass a stable function.
   */
  onChanged?: () => void;
};

/** `enabled: false` only for an agent its owner switched off. */
export type WizardResume = { id: string; name: string; mode: ConnectorMode; url?: string; lastTestAt?: string | null; lastTestOk?: boolean | null; enabled?: false };

const freshNumber = (country: string, closed: readonly string[] = []): NumberState => ({
  country,
  closed,
  offer: null,
  offers: [],
  offerToken: null,
  offerState: "idle",
  proposeError: null,
  shown: [],
  contains: "",
  containsInvalid: false,
  searchedContains: null,
  attempt: null,
  claiming: false,
  claimError: null,
  blocked: false,
  claimed: null,
});

/** Step 1's client check (the server checks again). */
export function detailsProblem(d: WizardDraft, o: { allowedPorts: readonly number[]; voiceIds: readonly string[]; urlKept: boolean }): DetailsProblem | null {
  const n = d.name.trim();
  if (!n) return { field: "name", reason: "empty" };
  if (n.length > CONNECTOR_NAME_MAX) return { field: "name", reason: "too_long" };
  if (!(o.urlKept && d.url.trim() === "")) {
    const u = wizardUrlProblem(d.url, o.allowedPorts);
    if (u) return { field: "url", reason: u };
  }
  // "" = no pick: the agent keeps the account's voice.
  if (d.voiceId !== "" && !o.voiceIds.includes(d.voiceId)) return { field: "voice", reason: "invalid" };
  return null;
}

/** The create body; the voice only when it differs from the account's current one. */
const bodyOf = (d: WizardDraft, initialVoiceId = ""): CreateBody => ({
  name: d.name.trim(),
  url: d.url.trim(),
  mode: d.mode,
  ...(d.voiceId && d.voiceId !== initialVoiceId ? { voiceConfig: { voiceId: d.voiceId } } : {}),
});

/** Only what changed since the last write; null = nothing to send. */
export function updateBodyOf(saved: CreateBody, d: WizardDraft, initialVoiceId = ""): UpdateBody | null {
  const next = bodyOf(d, initialVoiceId);
  const body: UpdateBody = {};
  if (next.name !== saved.name) body.name = next.name;
  if (next.url !== "" && next.url !== saved.url) body.url = next.url;
  if (next.mode !== saved.mode) body.mode = next.mode;
  const savedVoice = saved.voiceConfig?.voiceId ?? initialVoiceId;
  if (d.voiceId && d.voiceId !== savedVoice) body.voiceConfig = { voiceId: d.voiceId };
  return Object.keys(body).length ? body : null;
}

const formProblem = (refused: CreateRefusal, fields: string[], url: string, allowedPorts: readonly number[]): DetailsProblem => {
  if (refused === "unsafe_url") return { field: "url", reason: refusedAddress(url, allowedPorts) };
  if (refused === "voice") return { field: "voice", reason: "invalid" };
  if (refused === "invalid" && fields.includes("name")) return { field: "name", reason: "empty" };
  if (refused === "invalid" && fields.includes("url")) return { field: "url", reason: "invalid" };
  return { field: "form", reason: refused };
};

export function createWizard(input: WizardInput) {
  const { writable, numbersOpen, allowedPorts, voiceIds } = input;
  // The account's current voice: the base a pick is compared with (only a
  // different pick is sent). The preselected radio: that voice when the
  // picker lists it, else the first listed one (VP: never an empty pick).
  const initialVoiceId = input.initialVoiceId ?? "";
  const preselected = voiceIds.includes(initialVoiceId) ? initialVoiceId : (voiceIds[0] ?? "");
  const req = wizardRequests(input.fetchImpl);
  const tests = connectorRequests(input.fetchImpl);
  const newKey = input.newKey ?? (() => crypto.randomUUID());
  const retryDelayMs = input.retryDelayMs ?? 1500;
  const resume = input.resume;
  const country = input.country ?? WIZARD_COUNTRY;
  // A resumed agent: the server hands its own voiceChoice (initialVoiceId =
  // its current voice); only a CHANGE is sent.
  let saved: CreateBody | null = resume ? { name: resume.name, url: resume.url ?? "", mode: resume.mode } : null;
  /** This set-up has shown the agent's secret: it is not made again. */
  let secretShown = false;
  const opened: WizardDraft = { name: resume?.name ?? "", url: resume ? (resume.url ?? "") : (input.initialUrl ?? ""), mode: resume?.mode ?? "lead", voiceId: preselected };
  let state: WizardState = {
    step: resume ? "number" : "details",
    draft: resume ? opened : (input.restore ?? opened),
    base: opened,
    problem: null,
    busy: false,
    connector: resume ? { id: resume.id } : null,
    secret: null,
    urlKept: !!resume && !resume.url,
    test: null,
    lastTest: { lastTestAt: resume?.lastTestAt ?? null, lastTestOk: resume?.lastTestOk ?? null },
    number: input.numberRefusal ? { ...freshNumber(country), blocked: true, claimError: input.numberRefusal } : freshNumber(country),
  };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<WizardState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const setNumber = (patch: Partial<NumberState>) => set({ number: { ...state.number, ...patch } });
  const change = (patch: Partial<WizardDraft>) => set({ draft: { ...state.draft, ...patch }, problem: null });
  /** Leaving step 1 drops the one-time secret for good. */
  const goTo = (step: WizardStep) => set({ step, secret: step === "details" ? state.secret : null, problem: null });

  let claimInFlight: Promise<void> | null = null;
  /** The latest search: an older one's answer (the country changed meanwhile) is dropped. */
  let search = 0;
  /** Counts the changes that void a test: a test started before one is dropped when it lands. */
  let tested = 0;

  /** keepClaimError: the automatic re-proposal after a stale offer keeps its line. */
  const proposeNow = async (keepClaimError = false) => {
    if (!writable || !numbersOpen || !state.connector || state.number.offerState === "loading" || state.number.claimed || state.number.blocked) return;
    // The « contient » field is checked first: a refused one sends nothing (the line under the field says why).
    const filter = parseContains(state.number.contains);
    if (!filter.ok) return setNumber({ containsInvalid: true });
    setNumber({ offerState: "loading", proposeError: null, containsInvalid: false, claimError: state.number.blocked || keepClaimError ? state.number.claimError : null });
    // A CHANGED filter starts a fresh exclude list: the numbers shown under the
    // previous filter must not hide new matches (a false « none matches »).
    const base = filter.digits === state.number.searchedContains ? state.number.shown : [];
    const mine = ++search;
    const r = await req.propose(state.connector.id, base, filter.digits, state.number.country);
    if (mine !== search) return;
    const none = { offer: null, offers: [], offerToken: null, searchedContains: filter.digits, shown: base };
    if (!r.ok) return setNumber({ offerState: "refused", proposeError: r.refused, ...none, ...(r.refused === "country_unavailable" ? { closed: [...state.number.closed, state.number.country] } : {}) });
    if (!r.numbers.length) return setNumber({ offerState: "none", ...none, shown: [] }); // « Réessayer »: every number again, the ones already shown too
    const shown = [...base, ...r.numbers.filter((e) => !base.includes(e))];
    setNumber({ offerState: "ready", offers: r.numbers, offer: r.numbers[0], offerToken: r.offerToken, shown, searchedContains: filter.digits });
  };
  const propose = () => proposeNow(false);

  /** Drops a dead number from the proposal and offers the next one (none left → "idle": the customer asks for more). */
  const dropOffer = (e164: string): Partial<NumberState> => {
    const offers = state.number.offers.filter((e) => e !== e164);
    return offers.length ? { offers, offer: offers[0], offerState: "ready" } : { offers, offer: null, offerState: "idle" };
  };

  const claimOnce = async () => {
    const connector = state.connector;
    const offer = state.number.offer;
    if (!connector || !offer) return;
    const a = state.number.attempt;
    const attempt = a && a.connectorId === connector.id && a.e164 === offer ? a : { key: newKey(), connectorId: connector.id, e164: offer };
    setNumber({ attempt, claiming: true, claimError: null });
    const offerToken = state.number.offerToken ?? "";
    const attemptCountry = state.number.country;
    const send = () => req.claim({ connectorId: attempt.connectorId, e164: attempt.e164, country: attemptCountry, idempotencyKey: attempt.key, offerToken });
    // A twin request still buying: a few short automatic retries with the SAME
    // key (the server then answers the twin's result), then the sentence.
    let r = await send();
    for (let i = 1; i < CLAIM_IN_PROGRESS_TRIES && !r.ok && r.refused === "claim_in_progress"; i++) {
      await new Promise((res) => setTimeout(res, retryDelayMs));
      r = await send();
    }
    if (r.ok) {
      setNumber({ claiming: false, attempt: null, claimed: r.e164, claimError: null });
      // The number is bought AND attached: the agent's state changes, the rail's mark follows.
      input.onChanged?.();
      return;
    }
    // The country closed since its numbers were proposed: none of them can be taken, the proposal's own sentence says so.
    if (r.refused === "country_unavailable") {
      return setNumber({ claiming: false, attempt: null, offers: [], offer: null, offerToken: null, offerState: "refused", proposeError: r.refused, closed: [...state.number.closed, attemptCountry] });
    }
    const keep = CLAIM_RETRY_SAME_KEY.includes(r.refused);
    const blocked = CLAIM_BLOCKING.includes(r.refused);
    // A taken number, or one whose purchase failed: never offered again, the next one is.
    const dead = r.refused === "number_taken" || r.refused === "purchase_failed";
    const stale = r.refused === "offer_stale";
    setNumber({
      claiming: false,
      claimError: r.refused,
      attempt: keep ? attempt : null,
      blocked,
      ...(dead ? dropOffer(attempt.e164) : {}),
      // A stale offer: this proposal's numbers may still be free; ask again for them (a fresh token).
      ...(stale ? { offers: [], offer: null, offerToken: null, offerState: "idle" as const, shown: state.number.shown.filter((e) => !state.number.offers.includes(e)) } : {}),
    });
    if (stale) await proposeNow(true);
  };

  return {
    get: () => state,
    subscribe: (l: () => void) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    /** Step 1 as the page opened; nothing once the agent exists. */
    startOver() {
      if (!state.connector && !state.busy) change(state.base);
    },
    setName: (name: string) => change({ name }),
    setUrl: (url: string) => change({ url }),
    setMode: (mode: ConnectorMode) => change({ mode }),
    setVoice: (voiceId: string) => change({ voiceId }),

    /**
     * Step 1's "Continuer". No connector yet → the create (the secret then
     * shows on this step; a second call moves on). A connector already →
     * the changes as a PATCH, then step 2.
     */
    async submitDetails() {
      if (!writable || state.busy) return;
      const problem = detailsProblem(state.draft, { allowedPorts, voiceIds, urlKept: state.urlKept });
      if (problem) return set({ problem });
      if (!state.connector) {
        set({ busy: true, problem: null });
        const sent = state.draft;
        const body = bodyOf(sent, initialVoiceId);
        const r = await req.create(body);
        if (!r.ok) return set({ busy: false, problem: formProblem(r.refused, r.fields, state.draft.url, allowedPorts) });
        if (!r.connector) return set({ busy: false, problem: { field: "form", reason: "generic" } });
        saved = body;
        // On the demo the secret is of no use to the customer: not shown, not kept, straight to the test. Their own
        // address, put in its place later, comes with a new one (below), here or in a set-up opened again.
        const onDemo = body.url === input.demoUrl;
        const secret = onDemo ? null : r.generatedSecret;
        secretShown = !!secret;
        set({ busy: false, base: sent, connector: { id: r.connector.id }, secret });
        input.onChanged?.();
        // With no secret to show, nothing holds the customer on this step.
        if (!state.secret) goTo("test");
        return;
      }
      const changes = saved ? updateBodyOf(saved, state.draft, initialVoiceId) : null;
      if (changes) {
        // Their own address replaces the demo's, whose secret they never saw: a new one, in the same write.
        const body = changes.url !== undefined && saved?.url === input.demoUrl && !secretShown ? { ...changes, rotateSecret: true as const } : changes;
        const sent = state.draft;
        set({ busy: true, problem: null });
        const r = await req.update(state.connector.id, body);
        if (!r.ok) return set({ busy: false, problem: formProblem(r.refused, r.fields, state.draft.url, allowedPorts) });
        input.onChanged?.();
        set({ base: sent });
        saved = { ...saved!, ...changes, url: body.url ?? saved!.url, ...(body.voiceConfig ?? saved!.voiceConfig ? { voiceConfig: body.voiceConfig ?? saved!.voiceConfig } : {}) };
        // Another address or mode voids the last test, as on the server (last_test_at / last_test_ok): the step follows.
        if (voidsTest(body)) {
          tested++;
          set({ busy: false, test: testAfterChange(state.test, body), lastTest: { lastTestAt: null, lastTestOk: null } });
        } else set({ busy: false });
        if (r.generatedSecret) {
          // Shown now, once, as after a create.
          secretShown = true;
          set({ secret: r.generatedSecret, problem: null });
          return;
        }
      }
      goTo("test");
    },
    async runTest(language?: string) {
      if (!writable || !state.connector || state.test === "running") return;
      set({ test: "running" });
      const mine = tested;
      const r = await tests.testRecorded(state.connector.id, language);
      // The address or the mode changed meanwhile: this answer is about the old one.
      if (mine !== tested) return;
      // A pass counts for the stepper only once the server stored it (its lastTestAt).
      set({ test: r.outcome, ...(r.stored ? { lastTest: r.stored } : {}) });
      // A stored result can move the agent's state: the rail's mark follows.
      if (r.stored) input.onChanged?.();
    },
    /** Step 2 → 3 (a passing test is not required). */
    async toNumber() {
      if (!writable || !state.connector || state.step !== "test") return;
      goTo("number");
      if (state.number.offerState === "idle" && !state.number.claimed) await propose();
    },
    /** "En voir un autre" (or the first proposal on a resumed agent): every shown number excluded, a fresh token. The « contient » field applies. */
    propose,
    /** Another country: the digits filter and everything shown so far are dropped, then its numbers are searched. */
    async setCountry(code: string) {
      const n = state.number;
      if (code === n.country || n.closed.includes(code) || n.claiming || n.claimed || n.blocked) return;
      search++;
      setNumber(freshNumber(code, n.closed));
      await propose();
    },
    /** The « contient » field (#722): typed text only; nothing is sent until the next proposal. */
    setContains(text: string) {
      if (state.number.claiming) return;
      setNumber({ contains: text, containsInvalid: false });
    },
    /** Picks another number of the current proposal (the list UI); anything else is ignored. */
    chooseOffer(e164: string) {
      if (state.number.claiming || !state.number.offers.includes(e164)) return;
      setNumber({ offer: e164 });
    },
    /** "Prendre ce numéro": a click while a claim is in flight returns that claim. */
    claim(): Promise<void> {
      if (!writable || !numbersOpen || state.number.claimed || state.number.blocked) return Promise.resolve();
      if (claimInFlight) return claimInFlight;
      if (!state.connector || !state.number.offer) return Promise.resolve();
      claimInFlight = claimOnce().finally(() => {
        claimInFlight = null;
      });
      return claimInFlight;
    },
    back() {
      if (state.step === "number" && !state.number.claimed) goTo("test");
      else if (state.step === "test") goTo("details");
    },
  };
}

export type Wizard = ReturnType<typeof createWizard>;
