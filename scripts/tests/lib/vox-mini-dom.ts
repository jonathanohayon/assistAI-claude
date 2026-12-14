// A minimal DOM + window for the J2 motion engine tests (no jsdom in the
// repo): parses the well-formed markup renderToStaticMarkup emits into
// elements with attributes, dataset, children, querySelectorAll / closest
// over SIMPLE selectors (tag, [attr], [attr="v"], [attr~="word"], and a
// tag+attrs compound),
// and records every element.animate() call as a fake Animation. The window
// gives matchMedia, IntersectionObserver, ResizeObserver, getComputedStyle
// (tokens from a map), requestAnimationFrame (manual) and events, all
// controllable by the test. Not a browser: layout is whatever the test says.
const VOID = new Set(["img", "source", "input", "br", "meta", "link", "hr", "wbr", "area", "col", "embed", "track"]);

export type AnimCall = { el: FakeEl; frames: Record<string, unknown>[]; options: Record<string, unknown> };

export class FakeAnimation {
  playState: "running" | "paused" | "finished" | "idle" = "running";
  currentTime: number | null = 0;
  cancelled = false;
  private resolve!: () => void;
  private reject!: (e: unknown) => void;
  finished: Promise<void>;
  constructor(public call: AnimCall) {
    this.finished = new Promise<void>((res, rej) => {
      this.resolve = res;
      this.reject = rej;
    });
    this.finished.catch(() => undefined);
  }
  play() {
    if (!this.cancelled) this.playState = "running";
  }
  pause() {
    if (!this.cancelled) this.playState = "paused";
  }
  cancel() {
    if (this.cancelled) return;
    this.cancelled = true;
    this.playState = "idle";
    this.reject(new Error("AbortError"));
  }
  /** Test helper: the animation runs to its end. */
  finish() {
    this.playState = "finished";
    this.resolve();
  }
}

export class FakeCtx {
  calls: string[] = [];
  fillStyle = "";
  setTransform(...a: number[]) {
    this.calls.push(`setTransform(${a.join(",")})`);
  }
  clearRect(...a: number[]) {
    this.calls.push(`clearRect(${a.join(",")})`);
  }
  fillRect(...a: number[]) {
    this.calls.push(`fillRect(${a.map((x) => Math.round(x * 100) / 100).join(",")}|${this.fillStyle})`);
  }
}

export class FakeEl {
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  text: string[] = [];
  parentElement: FakeEl | null = null;
  rectTop = 0;
  rectHeight = 100;
  clientWidth = 400;
  clientHeight = 30;
  width = 300;
  height = 150;
  ctx: FakeCtx | null = null;
  constructor(
    public tagName: string,
    private dom: MiniDom,
  ) {}
  get dataset(): Record<string, string | undefined> {
    const out: Record<string, string> = {};
    for (const [k, v] of this.attrs) if (k.startsWith("data-")) out[k.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = v;
    return out;
  }
  get textContent(): string {
    return this.text.join("") + this.children.map((c) => c.textContent).join("");
  }
  getAttribute(n: string) {
    return this.attrs.get(n) ?? null;
  }
  setAttribute(n: string, v: string) {
    this.attrs.set(n, v);
  }
  removeAttribute(n: string) {
    this.attrs.delete(n);
  }
  hasAttribute(n: string) {
    return this.attrs.has(n);
  }
  matches(sel: string): boolean {
    return sel.split(",").some((s) => matchSimple(this, s.trim()));
  }
  contains(other: FakeEl | null): boolean {
    for (let e = other; e; e = e.parentElement) if (e === this) return true;
    return false;
  }
  closest(sel: string): FakeEl | null {
    if (this.matches(sel)) return this;
    return this.parentElement ? this.parentElement.closest(sel) : null;
  }
  querySelectorAll(sel: string): FakeEl[] {
    const out: FakeEl[] = [];
    const walk = (e: FakeEl) => {
      for (const c of e.children) {
        if (c.matches(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): FakeEl | null {
    return this.querySelectorAll(sel)[0] ?? null;
  }
  getBoundingClientRect() {
    return { top: this.rectTop, height: this.rectHeight };
  }
  animate(frames: Record<string, unknown>[], options: Record<string, unknown>) {
    const a = new FakeAnimation({ el: this, frames, options });
    this.dom.animations.push(a);
    return a;
  }
  getContext(kind: string) {
    if (this.tagName !== "canvas" || kind !== "2d") return null;
    this.ctx ??= new FakeCtx();
    return this.ctx;
  }
}

function matchSimple(el: FakeEl, sel: string): boolean {
  if (sel === "*") return true;
  const m = sel.match(/^([a-z0-9]*)((?:\[[^\]]+\])*)$/i);
  if (!m) throw new Error(`mini-dom: unsupported selector ${sel}`);
  if (m[1] && el.tagName !== m[1].toLowerCase()) return false;
  const conds = [...m[2].matchAll(/\[([a-z0-9-]+)(?:(~?)="([^"]*)")?\]/gi)];
  if (conds.map((a) => a[0]).join("") !== m[2]) throw new Error(`mini-dom: unsupported selector ${sel}`);
  for (const a of conds) {
    if (!el.attrs.has(a[1])) return false;
    if (a[3] === undefined) continue;
    const v = el.attrs.get(a[1]) ?? "";
    if (a[2] === "~" ? !v.split(/\s+/).includes(a[3]) : v !== a[3]) return false;
  }
  return true;
}

const decode = (s: string) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

export class MiniDom {
  animations: FakeAnimation[] = [];
  root: FakeEl;
  constructor(html: string) {
    this.root = new FakeEl("#root", this);
    const stack: FakeEl[] = [this.root];
    for (const tok of html.matchAll(/<\/([a-z0-9]+)>|<([a-z0-9]+)((?:\s+[a-zA-Z:-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi)) {
      if (tok[1]) {
        stack.pop();
      } else if (tok[2]) {
        const el = new FakeEl(tok[2].toLowerCase(), this);
        for (const a of (tok[3] ?? "").matchAll(/([a-zA-Z:-]+)(?:="([^"]*)")?/g)) el.attrs.set(a[1], decode(a[2] ?? ""));
        const parent = stack[stack.length - 1];
        el.parentElement = parent === this.root ? null : parent;
        parent.children.push(el);
        if (!VOID.has(el.tagName) && !/\/>$/.test(tok[0])) stack.push(el);
      } else if (tok[4]) {
        stack[stack.length - 1].text.push(decode(tok[4]));
      }
    }
  }
  all(sel: string) {
    return this.root.querySelectorAll(sel);
  }
}

type Listener = () => void;
/** A window / document listener: called with the event a test fires (or nothing). */
type EvListener = (e?: unknown) => void;

export class FakeMediaQuery {
  listeners = new Set<Listener>();
  constructor(public matches: boolean) {}
  addEventListener(_: string, f: Listener) {
    this.listeners.add(f);
  }
  removeEventListener(_: string, f: Listener) {
    this.listeners.delete(f);
  }
  set(v: boolean) {
    this.matches = v;
    this.listeners.forEach((f) => f());
  }
}

export class FakeIO {
  static all: FakeIO[] = [];
  targets = new Set<FakeEl>();
  disconnected = false;
  constructor(
    public cb: (entries: { target: FakeEl; isIntersecting: boolean }[], io: FakeIO) => void,
    public options: Record<string, unknown> = {},
  ) {
    FakeIO.all.push(this);
  }
  observe(el: FakeEl) {
    this.targets.add(el);
  }
  unobserve(el: FakeEl) {
    this.targets.delete(el);
  }
  disconnect() {
    this.disconnected = true;
    this.targets.clear();
  }
  /** Test helper: report these targets (if observed) as (not) intersecting. */
  fire(els: readonly FakeEl[], isIntersecting: boolean) {
    const entries = els.filter((e) => this.targets.has(e)).map((target) => ({ target, isIntersecting }));
    if (entries.length) this.cb(entries, this);
  }
}

export class FakeRO {
  static all: FakeRO[] = [];
  constructor(public cb: () => void) {
    FakeRO.all.push(this);
  }
  observe() {}
  disconnect() {}
}

export function fakeWindow(dom: MiniDom, opts: { reduced: boolean; tokens: Record<string, string>; innerHeight?: number }) {
  FakeIO.all = [];
  FakeRO.all = [];
  const mq = new FakeMediaQuery(opts.reduced);
  const winListeners = new Map<string, Set<EvListener>>();
  const docListeners = new Map<string, Set<EvListener>>();
  const frames = new Map<number, () => void>();
  let rafId = 0;
  const html = new FakeEl("html", dom);
  const doc = {
    hidden: false,
    documentElement: Object.assign(html, { scrollHeight: 5000 }),
    querySelectorAll: (s: string) => dom.all(s),
    querySelector: (s: string) => dom.all(s)[0] ?? null,
    addEventListener: (n: string, f: EvListener) => docListeners.set(n, new Set([...(docListeners.get(n) ?? []), f])),
    removeEventListener: (n: string, f: EvListener) => docListeners.get(n)?.delete(f),
  };
  const win = {
    document: doc,
    innerHeight: opts.innerHeight ?? 800,
    scrollY: 0,
    devicePixelRatio: 2,
    matchMedia: () => mq,
    IntersectionObserver: FakeIO,
    ResizeObserver: FakeRO,
    getComputedStyle: () => ({ getPropertyValue: (n: string) => opts.tokens[n] ?? "", direction: "ltr" }),
    requestAnimationFrame: (f: () => void) => {
      frames.set(++rafId, f);
      return rafId;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
    addEventListener: (n: string, f: EvListener) => winListeners.set(n, new Set([...(winListeners.get(n) ?? []), f])),
    removeEventListener: (n: string, f: EvListener) => winListeners.get(n)?.delete(f),
  };
  return {
    win,
    doc,
    mq,
    /** Runs the queued animation frames once. */
    tick() {
      const due = [...frames.values()];
      frames.clear();
      due.forEach((f) => f());
    },
    pendingFrames: () => frames.size,
    listenerCount: () => [...winListeners.values(), ...docListeners.values()].reduce((n, s) => n + s.size, 0) + mq.listeners.size,
    /** Fires a document event (e.g. pointerover) at its listeners. */
    fire(name: string, event: Record<string, unknown>) {
      docListeners.get(name)?.forEach((f) => f(event));
    },
    /** The document listeners registered for one event name. */
    docListenerCount: (name: string) => docListeners.get(name)?.size ?? 0,
    setHidden(h: boolean) {
      doc.hidden = h;
      docListeners.get("visibilitychange")?.forEach((f) => f());
    },
  };
}
