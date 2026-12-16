// A minimal DOM for react-dom/client (no jsdom in the repo), for the voice STATES unit: enough for React 19 to
// mount, commit, run effects and dispatch click / input / change / keydown / pointerup / focusout through its root
// listeners, so a state that only exists after an effect or an interaction (developer mode loaded, the samples
// listed, « Arrêter » while a sample plays, a run's status line, the invalid-merge alert) renders the way a browser
// draws it. Not a browser: no layout, no CSS, no maxLength enforcement (a test reads the attribute instead).
// Install it BEFORE react-dom/client is imported (installDom()), then render with renderClient(). Mock data only.

const VOID = new Set(["img", "input", "br", "meta", "link", "hr", "wbr", "area", "col", "embed", "source", "track"]);

type Listener = { fn: (e: FakeEvent) => void; capture: boolean };

export class FakeEvent {
  target: FakeNode | null = null;
  currentTarget: FakeNode | null = null;
  defaultPrevented = false;
  propagationStopped = false;
  eventPhase = 0;
  timeStamp = Date.now();
  isTrusted = true;
  button = 0;
  constructor(
    public type: string,
    init: Record<string, unknown> = {},
  ) {
    Object.assign(this, { bubbles: true, cancelable: true }, init);
  }
  preventDefault() {
    this.defaultPrevented = true;
  }
  stopPropagation() {
    this.propagationStopped = true;
  }
  stopImmediatePropagation() {
    this.propagationStopped = true;
  }
  get returnValue() {
    return !this.defaultPrevented;
  }
}

export class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  listeners = new Map<string, Listener[]>();
  constructor(
    public nodeType: number,
    public nodeName: string,
    public ownerDocument: FakeDocument | null,
  ) {}
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode && this.parentNode.nodeType === 1 ? (this.parentNode as FakeElement) : null;
  }
  get nextSibling(): FakeNode | null {
    const p = this.parentNode;
    if (!p) return null;
    return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null;
  }
  get previousSibling(): FakeNode | null {
    const p = this.parentNode;
    if (!p) return null;
    return p.childNodes[p.childNodes.indexOf(this) - 1] ?? null;
  }
  appendChild<T extends FakeNode>(c: T): T {
    return this.insertBefore(c, null);
  }
  insertBefore<T extends FakeNode>(c: T, ref: FakeNode | null): T {
    if (c.nodeType === 11) {
      for (const k of [...c.childNodes]) this.insertBefore(k, ref);
      return c;
    }
    c.parentNode?.removeChild(c);
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(c);
    else this.childNodes.splice(i, 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild<T extends FakeNode>(c: T): T {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  contains(n: FakeNode | null): boolean {
    for (let x = n; x; x = x.parentNode) if (x === this) return true;
    return false;
  }
  get textContent(): string {
    return this.childNodes.map((c) => (c.nodeType === 8 ? "" : c.textContent)).join("");
  }
  set textContent(v: string) {
    for (const c of [...this.childNodes]) this.removeChild(c);
    if (v) this.appendChild(new FakeText(String(v), this.ownerDocument));
  }
  addEventListener(type: string, fn: (e: FakeEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === "boolean" ? opts : opts?.capture === true;
    const l = this.listeners.get(type) ?? [];
    l.push({ fn, capture });
    this.listeners.set(type, l);
  }
  removeEventListener(type: string, fn: (e: FakeEvent) => void, opts?: boolean | { capture?: boolean }) {
    const capture = typeof opts === "boolean" ? opts : opts?.capture === true;
    const l = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      l.filter((x) => x.fn !== fn || x.capture !== capture),
    );
  }
  /** Capture down the path, then bubble up (React listens on the root for both). */
  dispatchEvent(e: FakeEvent): boolean {
    e.target = this;
    const path: FakeNode[] = [];
    path.push(this);
    for (let x = this.parentNode; x; x = x.parentNode) path.push(x);
    const doc = this.ownerDocument;
    if (doc && path[path.length - 1] !== doc) path.push(doc);
    for (const n of [...path].reverse()) {
      if (e.propagationStopped) break;
      e.currentTarget = n;
      e.eventPhase = n === this ? 2 : 1;
      for (const l of n.listeners.get(e.type) ?? []) if (l.capture) l.fn(e);
    }
    const bubbles = (e as unknown as { bubbles: boolean }).bubbles;
    for (const n of bubbles ? path : [this]) {
      if (e.propagationStopped) break;
      e.currentTarget = n;
      e.eventPhase = n === this ? 2 : 3;
      for (const l of n.listeners.get(e.type) ?? []) if (!l.capture) l.fn(e);
    }
    return !e.defaultPrevented;
  }
}

export class FakeText extends FakeNode {
  constructor(
    public data: string,
    doc: FakeDocument | null,
  ) {
    super(3, "#text", doc);
  }
  get nodeValue() {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = v;
  }
  get textContent() {
    return this.data;
  }
  set textContent(v: string) {
    this.data = v;
  }
}

export class FakeComment extends FakeNode {
  constructor(
    public data: string,
    doc: FakeDocument | null,
  ) {
    super(8, "#comment", doc);
  }
  get nodeValue() {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = v;
  }
}

export class FakeElement extends FakeNode {
  attrs = new Map<string, string>();
  dataset: Record<string, string | undefined>;
  style: Record<string, unknown> & { setProperty(k: string, v: string): void; removeProperty(k: string): void };
  // Plain instance fields (NOT prototype accessors): React then installs no value tracker, so a test's
  // `el.value = …` + an input event reads as a user edit (a browser's native setter bypasses the tracker too).
  value: string | undefined;
  checked = false;
  selectionStart = 0;
  selectionEnd = 0;
  constructor(
    public tagName: string,
    public namespaceURI: string,
    doc: FakeDocument | null,
  ) {
    super(1, tagName.toUpperCase(), doc);
    const style = {} as FakeElement["style"];
    Object.defineProperty(style, "setProperty", { value: (k: string, v: string) => ((style as Record<string, unknown>)[k] = v) });
    Object.defineProperty(style, "removeProperty", { value: (k: string) => delete (style as Record<string, unknown>)[k] });
    this.style = style;
    // `el.dataset` as a browser gives it: data-* attributes, camelCase keys (the module's pace slider marks its
    // gesture there). Without it a handler reading dataset threw, and React reported the error nowhere (see
    // installDom: reportError).
    const attrOf = (k: string) => `data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    this.dataset = new Proxy({} as Record<string, string>, {
      get: (_t, k) => (typeof k === "string" ? (this.attrs.get(attrOf(k)) ?? undefined) : undefined),
      set: (_t, k, v) => {
        if (typeof k === "string") this.attrs.set(attrOf(k), String(v));
        return true;
      },
      deleteProperty: (_t, k) => {
        if (typeof k === "string") this.attrs.delete(attrOf(k));
        return true;
      },
      has: (_t, k) => typeof k === "string" && this.attrs.has(attrOf(k)),
    });
    if (tagName === "option") {
      // An option's value: what React set, else its value attribute, else its text (as a browser).
      let own: string | undefined;
      Object.defineProperty(this, "value", {
        get: () => own ?? this.attrs.get("value") ?? this.textContent,
        set: (v: string) => (own = String(v)),
        enumerable: true,
      });
      let selected: boolean | undefined;
      Object.defineProperty(this, "selected", {
        get: () => selected ?? this.attrs.has("selected"),
        set: (v: boolean) => (selected = Boolean(v)),
      });
      Object.defineProperty(this, "defaultSelected", { get: () => this.attrs.has("selected"), set: () => {} });
    }
    if (tagName === "select") {
      Object.defineProperty(this, "options", { get: () => this.all().filter((e) => e.tagName === "option") });
      Object.defineProperty(this, "value", {
        get: () => {
          const opts = this.all().filter((e) => e.tagName === "option") as Array<FakeElement & { selected: boolean }>;
          return (opts.find((o) => o.selected) ?? opts[0])?.value ?? "";
        },
        set: (v: string) => {
          for (const o of this.all().filter((e) => e.tagName === "option") as Array<FakeElement & { selected: boolean }>) o.selected = o.value === String(v);
        },
        enumerable: true,
      });
    }
  }
  get localName() {
    return this.tagName;
  }
  get id() {
    return this.attrs.get("id") ?? "";
  }
  get type() {
    return this.attrs.get("type") ?? (this.tagName === "input" ? "text" : "");
  }
  set type(v: string) {
    this.attrs.set("type", String(v));
  }
  setAttribute(k: string, v: unknown) {
    this.attrs.set(k.toLowerCase() === k ? k : k, String(v));
  }
  setAttributeNS(_ns: string | null, k: string, v: unknown) {
    this.setAttribute(k, v);
  }
  getAttribute(k: string) {
    return this.attrs.has(k) ? this.attrs.get(k)! : null;
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  removeAttributeNS(_ns: string | null, k: string) {
    this.attrs.delete(k);
  }
  focus() {}
  blur() {}
  click() {
    this.dispatchEvent(new FakeEvent("click"));
  }
  scrollIntoView() {}
  get children() {
    return this.childNodes.filter((c) => c.nodeType === 1) as FakeElement[];
  }
  /** Every descendant element, document order. */
  all(): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (n: FakeNode) => {
      for (const c of n.childNodes)
        if (c.nodeType === 1) {
          out.push(c as FakeElement);
          walk(c);
        }
    };
    walk(this);
    return out;
  }
  querySelector(sel: string): FakeElement | null {
    return this.all().find((e) => e.matches(sel)) ?? null;
  }
  querySelectorAll(sel: string): FakeElement[] {
    return this.all().filter((e) => e.matches(sel));
  }
  /** Simple selectors only: tag, [attr], [attr="v"], compounds of them. */
  matches(sel: string): boolean {
    const m = /^([a-z0-9]*)((?:\[[^\]]+\])*)$/i.exec(sel.trim());
    if (!m) return false;
    if (m[1] && m[1].toLowerCase() !== this.tagName) return false;
    for (const a of m[2].matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)) {
      if (!this.attrs.has(a[1])) return false;
      if (a[2] !== undefined && this.attrs.get(a[1]) !== a[2]) return false;
    }
    return true;
  }
  closest(sel: string): FakeElement | null {
    if (this.matches(sel)) return this;
    for (let x = this.parentNode; x; x = x.parentNode) if (x.nodeType === 1 && (x as FakeElement).matches(sel)) return x as FakeElement;
    return null;
  }
  getBoundingClientRect() {
    return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
  get outerHTML(): string {
    const attrs = [...this.attrs].map(([k, v]) => ` ${k}="${v.replace(/"/g, "&quot;")}"`).join("");
    if (VOID.has(this.tagName)) return `<${this.tagName}${attrs}>`;
    return `<${this.tagName}${attrs}>${this.childNodes.map((c) => (c.nodeType === 1 ? (c as FakeElement).outerHTML : c.nodeType === 3 ? (c as FakeText).data : "")).join("")}</${this.tagName}>`;
  }
}

export class FakeDocument extends FakeNode {
  documentElement: FakeElement;
  body: FakeElement;
  head: FakeElement;
  defaultView: unknown = null;
  oninput = null;
  activeElement: FakeElement | null = null;
  constructor() {
    super(9, "#document", null);
    this.ownerDocument = null;
    this.documentElement = new FakeElement("html", HTML_NS, this);
    this.head = new FakeElement("head", HTML_NS, this);
    this.body = new FakeElement("body", HTML_NS, this);
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
  }
  createElement(tag: string) {
    return new FakeElement(tag.toLowerCase(), HTML_NS, this);
  }
  createElementNS(ns: string, tag: string) {
    return new FakeElement(tag, ns, this);
  }
  createTextNode(t: string) {
    return new FakeText(t, this);
  }
  createComment(t: string) {
    return new FakeComment(t, this);
  }
  getElementById(id: string) {
    return this.documentElement.all().find((e) => e.id === id) ?? null;
  }
  querySelector(sel: string) {
    return this.documentElement.querySelector(sel);
  }
  querySelectorAll(sel: string) {
    return this.documentElement.querySelectorAll(sel);
  }
}

const HTML_NS = "http://www.w3.org/1999/xhtml";

/** A fake HTMLAudioElement: play() resolves, records what was played. */
export class FakeAudio {
  static played: string[] = [];
  paused = true;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  preservesPitch = true;
  currentTime = 0;
  private handlers = new Map<string, Array<() => void>>();
  constructor(public src: string) {}
  play() {
    this.paused = false;
    FakeAudio.played.push(this.src);
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  addEventListener(t: string, fn: () => void) {
    this.handlers.set(t, [...(this.handlers.get(t) ?? []), fn]);
  }
  removeEventListener(t: string, fn: () => void) {
    this.handlers.set(
      t,
      (this.handlers.get(t) ?? []).filter((f) => f !== fn),
    );
  }
  set onended(_f: unknown) {}
  set onerror(_f: unknown) {}
}

let installed: FakeDocument | null = null;

/**
 * Errors thrown inside event handlers / effects that React reports through the global reportError (a browser
 * logs them). Without a reportError in Node, react-dom fell back to process.emit("uncaughtException") with no
 * listener: a throwing handler was SILENT. A test asserts this list stays empty.
 */
export const DOM_ERRORS: unknown[] = [];

/** Installs window / document / Audio / rAF globals (idempotent). Call BEFORE importing react-dom/client. */
export function installDom(): FakeDocument {
  if (installed) return installed;
  const doc = new FakeDocument();
  const g = globalThis as Record<string, unknown>;
  class HTMLIFrameElement {}
  const win: Record<string, unknown> = {
    document: doc,
    HTMLIFrameElement,
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ direction: "ltr", getPropertyValue: () => "" }),
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    requestAnimationFrame: (f: (t: number) => void) => setTimeout(() => f(Date.now()), 0),
    cancelAnimationFrame: (h: ReturnType<typeof setTimeout>) => clearTimeout(h),
    location: { href: "http://localhost/", origin: "http://localhost", pathname: "/" },
    Audio: FakeAudio,
    HTMLElement: FakeElement,
    Element: FakeElement,
    Node: FakeNode,
  };
  doc.defaultView = win;
  for (const [k, v] of Object.entries(win)) if (!(k in g) || k === "document") g[k] = v;
  g.window = g;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  // react-dom reads reportError at load: installDom() runs before it is required.
  g.reportError = (e: unknown) => DOM_ERRORS.push(e);
  g.CSS = { escape: (s: string) => s };
  installed = doc;
  return doc;
}

/** Fires an event of `type` on `el` (bubbling). */
export function fire(el: FakeElement, type: string, init: Record<string, unknown> = {}) {
  el.dispatchEvent(new FakeEvent(type, init));
}
