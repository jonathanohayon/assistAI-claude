// ADMIN-ONLY « Agent de démo » (Jonathan 23/12): ONE text, a try beside it, « Publier », « Revenir à la version
// précédente ». The rules and the requests, no React (./DemoAgentForm.tsx draws them). The server's exchange
// (/api/admin/demo-agent, agreed with the back end 23/12):
//   GET            → DemoAgentRead
//   PUT  draft     { text, rev } → { savedAt, rev }        409 draft_changed
//   POST ask       { question, text } → { answer, known }  (the text on screen, never an older save)
//   POST prepare   { rev } → { preparedId, summary }       409 draft_changed; not_enough + missing
//   POST publish   { preparedId } → { published }          409 draft_changed / prepare_expired: exactly what was shown
//   POST back      { rev } → { published }                 409 draft_changed; the text comes back too;
//                                                          published null = the demo of origin is online again
//   POST original  → { published: null }                    the demo of origin online again; the draft is not touched
// The typed text is never lost: a refused save keeps it on screen and says so.

export const DEMO_AGENT_API = "/api/admin/demo-agent";
export const SAVE_AFTER_MS = 1000;

export type Language = "fr" | "en";
export type Exchange = { question: string; answer: string };
export type DemoSummary = { name: string; names?: string[]; greeting: Record<Language, string>; questions: Record<Language, Exchange[]> };
export type DemoAgentRead = {
  draft: { text: string; savedAt: string | null; rev: number | string };
  published: { at: string } | null;
  changed: boolean;
  /** { original: true } = the demo of origin (the coffee shop): no date, no summary. null = nothing was ever published. */
  previous: { at: string; summary: DemoSummary } | { original: true } | null;
  /** answerMsMax: a call waits no longer than this for an answer. Absent = the server doesn't say yet. */
  limits: { textMax: number; questionMax: number; answerMsMax?: number };
  spend?: { todayUsd: number; capUsd: number };
};

/** A refusal: the server's code, or ours ("network"; "failed" = an answer we don't know). */
export type Refusal = { code: string; missing: string[] };
export type TryState = { state: "idle" } | { state: "asking" } | { state: "answered"; answer: string; known: boolean; tooSlow: boolean } | { state: "refused"; refusal: Refusal };

export type DemoAgentState = {
  phase: "loading" | "ready" | "failed";
  text: string;
  /** "conflict": another tab saved in between; the typed text stays, nothing is saved until the person chooses. */
  save: "saved" | "waiting" | "saving" | "refused" | "conflict";
  savedAt: string | null;
  saveRefusal: Refusal | null;
  published: { at: string } | null;
  previous: DemoAgentRead["previous"];
  /** The text on screen differs from what the site shows. */
  changed: boolean;
  limits: DemoAgentRead["limits"];
  spend: DemoAgentRead["spend"] | null;
  question: string;
  tried: TryState;
  /** What runs: one action at a time (the save apart). */
  busy: null | "prepare" | "publish" | "back" | "original";
  confirm: null | { kind: "publish"; preparedId: string; summary: DemoSummary } | { kind: "back"; at: string; summary: DemoSummary; loses: boolean } | { kind: "original" } | { kind: "other" };
  refusal: Refusal | null;
  done: null | "published" | "back" | "original";
};

type Reply<T> = { ok: true; data: T } | { ok: false; refusal: Refusal };

/** On a call, an answer this slow is not waited for. Either figure missing → nothing is said. */
export const tooSlow = (ms: number | undefined, max: number | undefined): boolean => typeof ms === "number" && typeof max === "number" && ms >= max;

export function createDemoAgent(input: { fetchImpl: typeof fetch; setTimer?: (f: () => void, ms: number) => unknown; clearTimer?: (t: unknown) => void }) {
  const setTimer = input.setTimer ?? ((f, ms) => setTimeout(f, ms));
  const clearTimer = input.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  let state: DemoAgentState = {
    phase: "loading",
    text: "",
    save: "saved",
    savedAt: null,
    saveRefusal: null,
    published: null,
    previous: null,
    changed: false,
    limits: { textMax: 20000, questionMax: 300 },
    spend: null,
    question: "",
    tried: { state: "idle" },
    busy: null,
    confirm: null,
    refusal: null,
    done: null,
  };
  let rev: number | string = 0;
  /** The text the server holds, and the text the site shows (null = not known: it differs). */
  let stored = "";
  let live: string | null = null;
  /** The previous version's text, when this page saw it online (null = not known). */
  let prior: string | null = null;
  let timer: unknown = null;
  let saving: Promise<boolean> | null = null;
  let asked = 0;

  /** Blanks around the text don't count: the server drops them. */
  const differs = (text: string) => live === null || text.trim() !== live.trim();

  const listeners = new Set<() => void>();
  const set = (patch: Partial<DemoAgentState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };

  async function send<T>(method: string, path: string, body?: unknown): Promise<Reply<T>> {
    let res: Response;
    try {
      res = await input.fetchImpl(`${DEMO_AGENT_API}${path}`, {
        method,
        cache: "no-store",
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
    } catch {
      return { ok: false, refusal: { code: "network", missing: [] } };
    }
    const data = (await res.json().catch(() => null)) as (T & { error?: unknown; missing?: unknown }) | null;
    if (res.ok && data) return { ok: true, data };
    const missing = Array.isArray(data?.missing) ? data.missing.filter((m): m is string => typeof m === "string") : [];
    return { ok: false, refusal: { code: typeof data?.error === "string" ? data.error : "failed", missing } };
  }

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const take = (r: DemoAgentRead, keepText: boolean) => {
    rev = r.draft.rev;
    stored = r.draft.text;
    live = r.changed ? null : r.draft.text;
    const text = keepText ? state.text : r.draft.text;
    set({
      phase: "ready",
      text,
      save: "saved",
      savedAt: r.draft.savedAt,
      saveRefusal: null,
      published: r.published,
      previous: r.previous,
      changed: differs(text),
      limits: r.limits,
      spend: r.spend ?? null,
    });
  };

  async function load(keepText = false): Promise<boolean> {
    const r = await send<DemoAgentRead>("GET", "");
    if (!r.ok) {
      if (state.phase !== "ready") set({ phase: "failed" });
      else set({ refusal: r.refusal });
      return false;
    }
    take(r.data, keepText);
    return true;
  }

  /** Writes what is on screen, once at a time, until the server holds it. true = it does. */
  async function save(): Promise<boolean> {
    stopTimer();
    if (state.phase !== "ready" || state.save === "conflict") return false;
    if (saving) {
      await saving;
      return save();
    }
    if (state.text === stored) {
      if (state.save !== "saved") set({ save: "saved", saveRefusal: null });
      return true;
    }
    const text = state.text;
    set({ save: "saving", saveRefusal: null });
    saving = (async () => {
      const r = await send<{ savedAt: string; rev: number | string }>("PUT", "/draft", { text, rev });
      if (!r.ok) {
        set(r.refusal.code === "draft_changed" ? { save: "conflict" } : { save: "refused", saveRefusal: r.refusal });
        return false;
      }
      rev = r.data.rev;
      stored = text;
      set({ save: state.text === text ? "saved" : "waiting", savedAt: r.data.savedAt });
      return true;
    })();
    const ok = await saving;
    saving = null;
    return ok && state.text !== stored ? save() : ok;
  }

  /** After a refusal of publish / back: a draft changed elsewhere is a conflict, anything else is said. */
  const refuse = (refusal: Refusal) => set(refusal.code === "draft_changed" ? { busy: null, confirm: null, save: "conflict" } : { busy: null, confirm: null, refusal });

  return {
    get: () => state,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    load: () => load(),
    save,
    setText(text: string) {
      if (state.phase !== "ready" || state.busy) return;
      set({ text, changed: differs(text), done: null, refusal: null, ...(state.save === "conflict" ? {} : { save: "waiting" as const }) });
      stopTimer();
      if (state.save !== "conflict") timer = setTimer(() => void save(), SAVE_AFTER_MS);
    },
    setQuestion: (question: string) => set({ question }),
    /** One question, one answer, from the text on screen. An older answer never replaces a newer one. */
    async ask() {
      const question = state.question.trim();
      if (state.phase !== "ready" || !question || state.tried.state === "asking") return;
      const mine = ++asked;
      set({ tried: { state: "asking" } });
      const r = await send<{ answer: string; known: boolean; ms?: number }>("POST", "/ask", { question, text: state.text });
      if (mine !== asked) return;
      set({ tried: r.ok ? { state: "answered", answer: r.data.answer, known: r.data.known, tooSlow: tooSlow(r.data.ms, state.limits.answerMsMax) } : { state: "refused", refusal: r.refusal } });
    },
    /** « Publier »: the text saved, then read by Tamara; the confirmation shows what she understood. Nothing is online yet. */
    async prepare() {
      if (state.phase !== "ready" || state.busy || state.save === "conflict") return;
      set({ busy: "prepare", refusal: null, done: null });
      if (!(await save())) return set({ busy: null });
      const r = await send<{ preparedId: string; summary: DemoSummary }>("POST", "/prepare", { rev });
      if (!r.ok) return refuse(r.refusal);
      set({ busy: null, confirm: { kind: "publish", ...r.data } });
    },
    async publish() {
      if (state.busy || state.confirm?.kind !== "publish") return;
      set({ busy: "publish" });
      const r = await send<{ published: { at: string } }>("POST", "/publish", { preparedId: state.confirm.preparedId });
      if (!r.ok) return refuse(r.refusal);
      prior = live;
      live = state.text;
      set({ busy: null, confirm: null, published: r.data.published, changed: false, done: "published" });
      await load();
    },
    askBack() {
      // To the demo of origin, the way is askOriginal: it keeps the text.
      if (state.phase !== "ready" || state.busy || !state.previous || "original" in state.previous || state.save === "conflict") return;
      set({ confirm: { kind: "back", ...state.previous, loses: state.changed && state.text.trim() !== prior?.trim() }, refusal: null, done: null });
    },
    async back() {
      if (state.busy || state.confirm?.kind !== "back") return;
      set({ busy: "back" });
      if (!(await save())) return set({ busy: null, confirm: null });
      const r = await send<{ published: { at: string } | null }>("POST", "/back", { rev });
      if (!r.ok) return refuse(r.refusal);
      prior = live;
      set({ busy: null, confirm: null, published: r.data.published, done: "back" });
      await load();
    },
    askOriginal() {
      if (state.phase !== "ready" || state.busy || !state.published || state.save === "conflict") return;
      set({ confirm: { kind: "original" }, refusal: null, done: null });
    },
    /** The demo of origin online again. The text on screen stays, saved, one click from being published again. */
    async original() {
      if (state.busy || state.confirm?.kind !== "original") return;
      set({ busy: "original" });
      if (!(await save())) return set({ busy: null, confirm: null });
      const r = await send<{ published: null }>("POST", "/original", {});
      if (!r.ok) return refuse(r.refusal);
      prior = live;
      live = null;
      set({ busy: null, confirm: null, published: null, changed: true, done: "original" });
      await load(true);
    },
    closeConfirm() {
      if (!state.busy) set({ confirm: null });
    },
    /** The conflict's two ways out: my text over the other one, or the other one instead of mine. */
    async keepMine() {
      if (state.save !== "conflict") return;
      if (await load(true)) await save();
    },
    /** The other text erases what is typed here: asked once more first. */
    askOther() {
      if (state.save === "conflict") set({ confirm: { kind: "other" } });
    },
    async takeOther() {
      if (state.save !== "conflict" || state.confirm?.kind !== "other") return;
      set({ confirm: null });
      await load();
    },
    /** The screen closes: what is typed is saved now. */
    leave: () => (state.save === "waiting" ? save() : Promise.resolve(true)),
  };
}
