// The vox motion layer (J2), DOM part: finds the data-vx-* hooks the server
// rendered and animates them with the Web Animations API (through vxAnimate:
// transform / opacity only), IntersectionObserver and ONE canvas. No library.
//
// Guarantees (test-enforced in scripts/tests/vox-motion.test.ts):
//   - prefers-reduced-motion: reduce → nothing is created; the page stays the
//     server render (its final frame). A live change cancels everything
//     (back to the server render) or starts the motion;
//   - an element already on screen when the motion starts keeps its final
//     frame (never a blank first paint above the fold); an entry's start
//     state is applied only when the element is about to enter the viewport;
//   - every looping part is paused off-screen and while document.hidden;
//   - stop() cancels every animation, timer, observer and listener, and puts
//     back the meeting's speaker as rendered;
//   - no style is written: WAAPI effects only (cancel = the CSS again).
import {
  barMotion,
  bubbleFrames,
  CHECK_DRAW,
  convoPlan,
  clamp01,
  cursorAt,
  cursorFrames,
  DRAW_X,
  DRAW_Y,
  ENGINE_CSS_TOKENS,
  FADE_IN,
  holdFrames,
  LIFT_TARGETS,
  liftFrames,
  limitPlan,
  MOTION_TOKENS,
  parseMs,
  pathPlan,
  PULSE_RING,
  PULSE_W,
  pulseFrames,
  pulseShare,
  railProgress,
  readLiftTokens,
  readMotionTokens,
  revealPlan,
  riseFrames,
  scrollProgress,
  tickFrames,
  turnOrder,
  typingPlan,
  vxAnimate,
  waveAmp,
  waveColumns,
  waveFrame,
  wavePitch,
  type Frame,
  type MotionTokens,
  type RevealStep,
} from "./plan";

export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** A scroll-linked animation's span: its currentTime is the progress × this (it never plays on its own). */
const SCROLL_SPAN = 1000;
/** Resize debounce of the canvas (not a motion duration). */
const RESIZE_DEBOUNCE_MS = 150;

/** The window the engine runs on (the browser's, or a test's fake). */
export type MotionWindow = Window & Pick<typeof globalThis, "IntersectionObserver"> & Partial<Pick<typeof globalThis, "ResizeObserver">>;

/** A looping part: plays only while on screen and the page is visible. */
type Part = { el: Element; play(): void; pause(): void; cancel(): void };

/** Starts the motion for `win`'s document; returns stop(). */
export function startVoxMotion(win: MotionWindow): () => void {
  const mq = win.matchMedia(REDUCED_MOTION);
  let stopSession: (() => void) | null = null;
  const apply = () => {
    stopSession?.();
    stopSession = mq.matches ? null : runSession(win);
  };
  apply();
  mq.addEventListener?.("change", apply);
  return () => {
    mq.removeEventListener?.("change", apply);
    stopSession?.();
    stopSession = null;
  };
}

function runSession(win: MotionWindow): (() => void) | null {
  const doc = win.document;
  const rootStyle = win.getComputedStyle(doc.documentElement);
  const t = readMotionTokens((n) => rootStyle.getPropertyValue(n));
  if (!t || typeof doc.documentElement.animate !== "function" || typeof win.IntersectionObserver !== "function") return null;

  const cleanups: (() => void)[] = [];
  const all = (sel: string, from: ParentNode = doc) => Array.from(from.querySelectorAll<HTMLElement>(sel));
  const vh = () => win.innerHeight;

  // ── looping parts: paused off-screen and while hidden ─────────────────────
  const parts: Part[] = [];
  const onScreen = new Set<Element>();
  const sync = (p: Part) => (onScreen.has(p.el) && !doc.hidden ? p.play() : p.pause());
  const loopIO = new win.IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) onScreen.add(e.target);
      else onScreen.delete(e.target);
    }
    parts.forEach(sync);
  });
  const addPart = (p: Part) => {
    parts.push(p);
    p.pause();
    loopIO.observe(p.el);
  };
  const onVisibility = () => parts.forEach(sync);
  doc.addEventListener("visibilitychange", onVisibility);
  cleanups.push(() => {
    doc.removeEventListener("visibilitychange", onVisibility);
    loopIO.disconnect();
    parts.forEach((p) => p.cancel());
  });
  /** A part made of WAAPI animations (all paused until visible). */
  const animParts = (el: Element, anims: Animation[], extra?: Partial<Part>): Part => ({
    el,
    play: () => {
      anims.forEach((a) => a.play());
      extra?.play?.();
    },
    pause: () => {
      anims.forEach((a) => a.pause());
      extra?.pause?.();
    },
    cancel: () => {
      anims.forEach((a) => a.cancel());
      extra?.cancel?.();
    },
  });

  // ── entries: start state only when about to enter; elements on screen keep their final frame ──
  type Entry = { trigger: Element; build: () => Animation[] };
  const entries: Entry[] = [];
  const armed = new Map<Element, Animation[]>();
  const live: Animation[] = [];
  const entryVisible = new Set<Element>();
  const syncEntries = () => {
    for (const [el, anims] of armed) {
      const go = entryVisible.has(el) && !doc.hidden;
      for (const a of anims) {
        if (go && a.playState === "paused") a.play();
        else if (!go && a.playState === "running") a.pause();
      }
    }
  };
  const entryIn = new win.IntersectionObserver(
    (es) => {
      for (const e of es) {
        if (e.isIntersecting) entryVisible.add(e.target);
        else entryVisible.delete(e.target);
      }
      syncEntries();
    },
    { rootMargin: "0% 0% -8% 0%" },
  );
  const entryNear = new win.IntersectionObserver(
    (es) => {
      for (const e of es) {
        if (!e.isIntersecting) continue;
        entryNear.unobserve(e.target);
        const entry = entries.find((x) => x.trigger === e.target);
        if (!entry) continue;
        const anims = entry.build();
        anims.forEach((a) => {
          a.pause(); // the start state shows (fill: backwards) while it is still below the fold
          live.push(a);
          a.finished.then(
            () => a.cancel(), // back to the CSS: the final frame IS the server render
            () => undefined,
          );
        });
        armed.set(e.target, anims);
        entryIn.observe(e.target);
      }
    },
    { rootMargin: "0% 0% 25% 0%" },
  );
  doc.addEventListener("visibilitychange", syncEntries);
  cleanups.push(() => {
    doc.removeEventListener("visibilitychange", syncEntries);
    entryNear.disconnect();
    entryIn.disconnect();
    live.forEach((a) => a.cancel());
  });
  const addEntry = (trigger: Element, build: () => Animation[]) => {
    // On screen (or above it) now: keep the server's final frame.
    if (trigger.getBoundingClientRect().top < vh()) return;
    entries.push({ trigger, build });
    entryNear.observe(trigger);
  };
  const staggered = (els: readonly Element[], steps: readonly RevealStep[], frames: Frame[], extra: KeyframeAnimationOptions = {}) =>
    steps.filter((s) => els[s.index]).map((s) => vxAnimate(els[s.index], frames, { duration: s.duration, delay: s.delay, easing: t.ease, fill: "backwards", ...extra }));

  // headings line by line (the hero's h1 carries data-vx-line spans)
  const lineGroups = new Map<Element, HTMLElement[]>();
  for (const l of all("[data-vx-line]")) {
    const g = l.parentElement ?? l;
    lineGroups.set(g, [...(lineGroups.get(g) ?? []), l]);
  }
  for (const [g, lines] of lineGroups) addEntry(g, () => staggered(lines, revealPlan(lines.length, t), riseFrames(t.rise)));
  // headings and blocks
  for (const el of all("[data-vx-reveal]")) addEntry(el, () => staggered([el], revealPlan(1, t), riseFrames(t.rise)));
  // direction C: a group's cards rise into place one stagger apart, once
  for (const group of all("[data-vx-cards]")) {
    const cards = all("[data-vx-card]", group);
    if (cards.length) addEntry(group, () => staggered(cards, revealPlan(cards.length, t), riseFrames(t.riseCard)));
  }
  // self-drawing hairlines (the rule is the element's ::before)
  for (const el of all("[data-vx-hair]")) {
    addEntry(el, () => [vxAnimate(el, DRAW_X, { duration: t.draw, easing: t.ease, fill: "backwards", pseudoElement: "::before" })]);
  }
  // the phone's contacts appear one by one
  const contacts = all("[data-vx-contact]");
  if (contacts[0]?.parentElement) addEntry(contacts[0].parentElement, () => staggered(contacts, revealPlan(contacts.length, t), riseFrames(t.rise)));
  // the contract request types itself, its signature header last
  for (const pre of all("[data-vx-code]")) {
    const lines = all("[data-vx-code-line]", pre);
    const plan = typingPlan(
      lines.map((l) => l.textContent ?? ""),
      pre.dataset.vxCode ?? "",
      t,
    );
    addEntry(pre, () => staggered(lines, plan, FADE_IN, { easing: "linear" }));
  }

  // ── voice bars (deterministic levels), when their speaker is speaking ─────
  const barAnims = (bars: Element, seed: number) =>
    Array.from(bars.children).map((bar, i) => {
      const m = barMotion(seed, i);
      return vxAnimate(bar, [{ transform: `scaleY(${m.low})` }, { transform: `scaleY(${m.high})` }], {
        duration: t.bar,
        delay: -m.phase * t.bar,
        iterations: Infinity,
        direction: "alternate",
        easing: t.easeInOut,
      });
    });
  const speaking = (bars: Element) => {
    const contact = bars.closest("[data-vx-state]");
    if (contact) return contact.getAttribute("data-vx-state") === "live";
    return !bars.closest("[data-vx-speaker]");
  };
  all("[data-vx-bars]").forEach((bars, k) => {
    // "driven": a component plays them while something is live (voiceBarsLoop below).
    if (bars.getAttribute("data-vx-bars") === "driven") return;
    if (speaking(bars)) addPart(animParts(bars, barAnims(bars, k + 1)));
  });

  // ── direction C: the hero conversation, one loop (bubbles in, hold, out) ──
  for (const convo of all("[data-vx-convo]")) {
    const bubbles = all("[data-vx-bubble]", convo);
    if (!bubbles.length) continue;
    const plan = convoPlan(bubbles.length, t);
    // It starts INSIDE the hold (every bubble shown, as the server rendered them): no blank first frame.
    const opts = { duration: plan.cycle, delay: -Math.round(plan.holdFrom * plan.cycle), iterations: Infinity, easing: "linear" } as const;
    addPart(animParts(convo, bubbles.map((b, i) => vxAnimate(b, bubbleFrames(plan.starts[i], plan.inShare, t.riseCard), opts))));
  }
  // ── direction C: a status dot's slow pulse ring (its ::after) ─────────────
  for (const dot of all("[data-vx-dot]")) {
    addPart(animParts(dot, [vxAnimate(dot, PULSE_RING, { duration: t.pulse, iterations: Infinity, easing: t.ease, pseudoElement: "::after" })]));
  }

  // ── the meeting: the agents take turns (the static render = one speaker on) ──
  for (const scene of all('[data-vx-scene="meeting"]')) {
    const tiles = all("[data-vx-speaker]", scene);
    const turns = all("[data-vx-turn]", scene);
    if (tiles.length < 2) continue;
    const names = tiles.map((x) => x.dataset.vxSpeaker ?? "");
    const first = tiles.find((x) => x.hasAttribute("data-vx-on"))?.dataset.vxSpeaker ?? names[0];
    const order = turnOrder(names, first);
    let k = -1;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let bars: Animation[] = [];
    const speakerBars = (who: string) => {
      const b = tiles.find((x) => x.dataset.vxSpeaker === who)?.querySelector("[data-vx-bars]");
      return b ? barAnims(b, names.indexOf(who) + 7) : [];
    };
    const setOn = (who: string, withBars: boolean) => {
      for (const el of [...tiles, ...turns]) {
        const mine = (el.dataset.vxSpeaker ?? el.dataset.vxTurn) === who;
        if (mine) el.setAttribute("data-vx-on", "");
        else el.removeAttribute("data-vx-on");
      }
      bars.forEach((a) => a.cancel());
      bars = withBars ? speakerBars(who) : [];
    };
    bars = speakerBars(first);
    const next = () => {
      k = (k + 1) % order.length;
      setOn(order[k], true);
      timer = setTimeout(next, t.turn);
    };
    const stopTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };
    addPart({
      el: scene,
      play: () => {
        bars.forEach((a) => a.play());
        if (timer === null) timer = setTimeout(next, t.turn);
      },
      pause: () => {
        bars.forEach((a) => a.pause());
        stopTimer();
      },
      cancel: () => {
        stopTimer();
        setOn(first, false); // back to the server render's speaker, still
      },
    });
  }

  // ── the signal path: a pulse travels each stage in turn ──────────────────
  for (const path of all("[data-vx-path]")) {
    const stages = all("[data-vx-stage]", path);
    const plan = pathPlan(stages.length, t);
    const pathStyle = win.getComputedStyle(path);
    const dir: 1 | -1 = pathStyle.direction === "rtl" ? -1 : 1;
    // The pulse's width (a share of its wire) is the CSS token: unusable → no pulse (numbers still tick).
    const share = pulseShare(pathStyle.getPropertyValue(PULSE_W));
    const opts = { duration: plan.cycle, iterations: Infinity, easing: "linear" } as const;
    const anims: Animation[] = [];
    stages.forEach((s, i) => {
      const pulse = s.querySelector("[data-vx-pulse]");
      const n = s.querySelector("[data-vx-n]");
      if (pulse && share !== null) anims.push(vxAnimate(pulse, pulseFrames(plan.windows[i], dir, share), opts));
      if (n) anims.push(vxAnimate(n, tickFrames(plan.windows[i].end, plan.windows[i].end - plan.windows[i].start), opts));
    });
    addPart(animParts(path, anims));
  }

  // ── the limits: a live timing diagram + the ONE canvas waveform ──────────
  for (const rule of all("[data-vx-limits]")) {
    const marks = all("[data-vx-at]", rule).map((el) => ({ el, kind: el.dataset.vxMark ?? "hold", at: Number(el.dataset.vxAt) }));
    const plan = limitPlan(marks, t);
    const opts = { duration: plan.cycle, iterations: Infinity, easing: "linear" } as const;
    const anims: Animation[] = [];
    const cursor = rule.querySelector("[data-vx-cursor]");
    if (cursor) anims.push(vxAnimate(cursor, cursorFrames(plan.sweepEnd), opts));
    marks.forEach((m, i) => {
      const at = plan.hits[i]?.offset ?? 0;
      if (m.el.hasAttribute("data-vx-hold")) anims.push(vxAnimate(m.el, holdFrames(at, 0.45), opts));
      else anims.push(vxAnimate(m.el, tickFrames(at, 0.03, "scaleY"), opts));
    });
    const holdAt = marks.find((m) => m.el.hasAttribute("data-vx-hold"))?.at ?? 0;
    const max = Math.max(0, ...marks.map((m) => m.at));
    const canvas = rule.querySelector<HTMLCanvasElement>("canvas[data-vx-wave]");
    const clock = () => (anims[0]?.currentTime == null ? 0 : Number(anims[0].currentTime));
    const wave = canvas && max > 0 ? waveDrawer(win, canvas, holdAt / max, clock, { ...plan, cadence: t.type }) : null;
    addPart(animParts(rule, anims, { play: () => wave?.play(), pause: () => wave?.pause(), cancel: () => wave?.cancel() }));
  }

  // ── scroll-linked rules: page progress, the steps' drawn line ────────────
  const scrollAnims: { a: Animation; progress: () => number }[] = [];
  const fill = doc.querySelector("[data-vx-progress]");
  if (fill) {
    const a = vxAnimate(fill, DRAW_X, { duration: SCROLL_SPAN, fill: "both", easing: "linear" });
    a.pause();
    scrollAnims.push({ a, progress: () => scrollProgress(win.scrollY, doc.documentElement.scrollHeight, vh()) });
  }
  for (const rail of all("[data-vx-rail]")) {
    const list = rail.parentElement?.parentElement ?? rail;
    addEntry(list, () => {
      const a = vxAnimate(rail, DRAW_Y, { duration: SCROLL_SPAN, fill: "both", easing: "linear" });
      a.pause();
      const progress = () => {
        const r = list.getBoundingClientRect();
        return railProgress(r.top, r.height, vh());
      };
      scrollAnims.push({ a, progress });
      a.currentTime = progress() * SCROLL_SPAN;
      // Not an entry animation: it follows the scroll, and is cancelled on stop.
      return [];
    });
  }
  let ticking = 0;
  const onScroll = () => {
    if (ticking) return;
    ticking = win.requestAnimationFrame(() => {
      ticking = 0;
      for (const s of scrollAnims) s.a.currentTime = clamp01(s.progress()) * SCROLL_SPAN;
    });
  };
  onScroll();
  win.addEventListener("scroll", onScroll, { passive: true });
  win.addEventListener("resize", onScroll);
  cleanups.push(() => {
    win.removeEventListener("scroll", onScroll);
    win.removeEventListener("resize", onScroll);
    if (ticking) win.cancelAnimationFrame(ticking);
    scrollAnims.forEach((s) => s.a.cancel());
  });

  return () => cleanups.reverse().forEach((f) => f());
}

/**
 * The ONE canvas: a voice waveform in the hold zone (Tamara's holding line),
 * drawn behind the cursor. devicePixelRatio-aware, sized by its reserved box
 * (CSS), redrawn on resize (debounced); colours are the role tokens; the
 * pattern is seeded (waveAmp), so a frame is a function of the cursor time.
 */
function waveDrawer(win: MotionWindow, canvas: HTMLCanvasElement, holdFrom: number, time: () => number, plan: { cycle: number; sweepEnd: number; cadence: number }) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  let raf = 0;
  let resizeTimer: ReturnType<typeof setTimeout> | null = null;
  let W = 0;
  let H = 0;
  const size = () => {
    const dpr = Math.min(2, win.devicePixelRatio || 1);
    W = canvas.clientWidth;
    H = canvas.clientHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const style = () => win.getComputedStyle(canvas);
  // Colour and bar geometry come from the role / size tokens (no literal here).
  const ink = () => style().getPropertyValue(ENGINE_CSS_TOKENS.ink).trim();
  const geometry = () => wavePitch(style().getPropertyValue(ENGINE_CSS_TOKENS.barW), style().getPropertyValue(ENGINE_CSS_TOKENS.hairW));
  const draw = () => {
    if (!W || !H) return;
    ctx.clearRect(0, 0, W, H);
    const tm = time();
    const head = cursorAt(tm, plan.cycle, plan.sweepEnd) * W;
    const { bar, pitch } = geometry();
    if (!(pitch > 0)) return;
    const frame = waveFrame(tm, plan.cadence);
    ctx.fillStyle = ink();
    const mid = H / 2;
    for (const [k, x] of waveColumns(holdFrom * W, Math.min(head, W), pitch).entries()) {
      const h = waveAmp(3, k, frame) * mid * 0.8;
      ctx.fillRect(x, mid - h, bar, h * 2);
    }
  };
  const loop = () => {
    draw();
    raf = win.requestAnimationFrame(loop);
  };
  const onResize = () => {
    if (resizeTimer !== null) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      size();
      draw();
    }, RESIZE_DEBOUNCE_MS);
  };
  const ro = typeof win.ResizeObserver === "function" ? new win.ResizeObserver(onResize) : null;
  ro?.observe(canvas);
  size();
  return {
    play: () => {
      if (!raf) raf = win.requestAnimationFrame(loop);
    },
    pause: () => {
      if (raf) win.cancelAnimationFrame(raf);
      raf = 0;
    },
    cancel: () => {
      if (raf) win.cancelAnimationFrame(raf);
      raf = 0;
      if (resizeTimer !== null) clearTimeout(resizeTimer);
      ro?.disconnect();
      ctx.clearRect(0, 0, canvas.width, canvas.height); // back to the server render: an empty, transparent box
    },
  };
}

// ── Direction C (13/12): hover lifts on every vox page ─────────────────────
/** The window the hover lifts run on (the browser's, or a test's fake). */
export type HoverWindow = Pick<Window, "document" | "matchMedia" | "getComputedStyle">;

/**
 * Starts the hover lifts for `win`'s document; returns stop(). Buttons and
 * choice rows rise by --vx-lift-sm, a card that is a link by --vx-lift-card,
 * over --vx-motion-hover (WAAPI, transform only); pressing one brings it back
 * down. The CSS only deepens the shadow on :hover. Same guarantees as the J2
 * motion: reduced motion → no listener, no animation (a live change cancels
 * everything); a missing token → nothing; touch never lifts; no style write.
 */
export function startVoxHover(win: HoverWindow): () => void {
  const mq = win.matchMedia(REDUCED_MOTION);
  let stopLifts: (() => void) | null = null;
  const apply = () => {
    stopLifts?.();
    stopLifts = mq.matches ? null : runLifts(win);
  };
  apply();
  mq.addEventListener?.("change", apply);
  return () => {
    mq.removeEventListener?.("change", apply);
    stopLifts?.();
    stopLifts = null;
  };
}

function runLifts(win: HoverWindow): (() => void) | null {
  const doc = win.document;
  const rootStyle = win.getComputedStyle(doc.documentElement);
  const t = readLiftTokens((n) => rootStyle.getPropertyValue(n));
  if (!t || typeof doc.documentElement.animate !== "function") return null;

  const up = new Map<Element, Animation>();
  const settling = new Set<Animation>();
  const find = (target: EventTarget | null): { el: Element; d: string } | null => {
    const node = target as Element | null;
    if (!node || typeof node.closest !== "function") return null;
    for (const x of LIFT_TARGETS) {
      const el = node.closest(x.sel);
      if (el) return { el, d: x.size === "card" ? t.card : t.sm };
    }
    return null;
  };
  // A disabled control never lifts; a selected choice row is already lifted by its CSS.
  const still = (el: Element) =>
    el.hasAttribute("disabled") || el.getAttribute("aria-disabled") === "true" || (el.querySelector("input") as HTMLInputElement | null)?.checked === true;
  const lower = (el: Element, d: string) => {
    const a = up.get(el);
    if (!a) return;
    up.delete(el);
    a.cancel();
    if (still(el)) return; // e.g. just selected: its CSS holds it where the lift left it
    const back = vxAnimate(el, liftFrames(d, "down"), { duration: t.hover, easing: t.ease });
    settling.add(back);
    back.finished.then(
      () => {
        settling.delete(back);
        back.cancel(); // back to the CSS
      },
      () => settling.delete(back),
    );
  };
  const onOver = (e: Event) => {
    if ((e as PointerEvent).pointerType === "touch") return;
    const hit = find(e.target);
    if (!hit || up.has(hit.el) || still(hit.el)) return;
    up.set(hit.el, vxAnimate(hit.el, liftFrames(hit.d, "up"), { duration: t.hover, easing: t.ease, fill: "forwards" }));
  };
  const onOut = (e: Event) => {
    const hit = find(e.target);
    if (!hit) return;
    const into = (e as PointerEvent).relatedTarget as Node | null;
    if (into && typeof hit.el.contains === "function" && hit.el.contains(into)) return;
    lower(hit.el, hit.d);
  };
  // Active returns: pressing brings it back down.
  const onDown = (e: Event) => {
    const hit = find(e.target);
    if (hit) lower(hit.el, hit.d);
  };
  doc.addEventListener("pointerover", onOver);
  doc.addEventListener("pointerout", onOut);
  doc.addEventListener("pointerdown", onDown);
  return () => {
    doc.removeEventListener("pointerover", onOver);
    doc.removeEventListener("pointerout", onOut);
    doc.removeEventListener("pointerdown", onDown);
    up.forEach((a) => a.cancel());
    up.clear();
    settling.forEach((a) => a.cancel());
    settling.clear();
  };
}

/**
 * A check glyph's path draws itself (stroke-dashoffset 1 → 0) over
 * --vx-motion-draw, then hands back to the CSS (drawn in full). Reduced
 * motion or a missing token → nothing (the glyph stays drawn). Returns cancel.
 */
export function drawCheck(win: HoverWindow, path: Element): (() => void) | null {
  if (win.matchMedia(REDUCED_MOTION).matches) return null;
  const style = win.getComputedStyle(win.document.documentElement);
  const duration = parseMs(style.getPropertyValue(MOTION_TOKENS.draw) ?? "");
  const easing = (style.getPropertyValue(MOTION_TOKENS.ease) ?? "").trim();
  if (!duration || !easing || typeof path.animate !== "function") return null;
  const a = vxAnimate(path, CHECK_DRAW, { duration, easing, fill: "backwards" });
  a.finished.then(
    () => a.cancel(),
    () => undefined,
  );
  return () => a.cancel();
}

/**
 * Voice bars a component DRIVES (data-vx-bars="driven": the session leaves
 * them alone): a scaleY loop while something is live, started and stopped by
 * that component. At rest they are the CSS's low, still bars. Same rules as
 * the session: reduced motion → nothing; a live switch to reduce cancels the
 * loop, a switch back restarts it; a missing token → nothing. Returns stop().
 */
export function voiceBarsLoop(win: HoverWindow, bars: Element, seed = 5): () => void {
  const mq = win.matchMedia(REDUCED_MOTION);
  let anims: Animation[] = [];
  const cancel = () => {
    anims.forEach((a) => a.cancel());
    anims = [];
  };
  const apply = () => {
    cancel();
    if (mq.matches) return;
    const style = win.getComputedStyle(win.document.documentElement);
    const t = readMotionTokens((n) => style.getPropertyValue(n));
    if (!t || typeof (bars as Element & { animate?: unknown }).animate !== "function") return;
    anims = Array.from(bars.children).map((bar, i) => {
      const m = barMotion(seed, i);
      return vxAnimate(bar, [{ transform: `scaleY(${m.low})` }, { transform: `scaleY(${m.high})` }], {
        duration: t.bar,
        delay: -m.phase * t.bar,
        iterations: Infinity,
        direction: "alternate",
        easing: t.easeInOut,
      });
    });
  };
  apply();
  mq.addEventListener?.("change", apply);
  return () => {
    mq.removeEventListener?.("change", apply);
    cancel();
  };
}

export type { MotionTokens };

/**
 * A status dot a component DRIVES (the agent page's header, VP 14/12): its
 * ::after pulse ring loops while the component says so (an online agent with
 * a success), the same beat as the page session's [data-vx-dot]. Same rules
 * as voiceBarsLoop: reduced motion → nothing; a live switch to reduce cancels
 * it, a switch back restarts it; a missing token → nothing. Returns stop().
 */
export function dotPulse(win: HoverWindow, dot: Element): () => void {
  const mq = win.matchMedia(REDUCED_MOTION);
  let anim: Animation | null = null;
  const cancel = () => {
    anim?.cancel();
    anim = null;
  };
  const apply = () => {
    cancel();
    if (mq.matches) return;
    const style = win.getComputedStyle(win.document.documentElement);
    const t = readMotionTokens((n) => style.getPropertyValue(n));
    if (!t || typeof (dot as Element & { animate?: unknown }).animate !== "function") return;
    anim = vxAnimate(dot, PULSE_RING, { duration: t.pulse, iterations: Infinity, easing: t.ease, pseudoElement: "::after" });
  };
  apply();
  mq.addEventListener?.("change", apply);
  return () => {
    mq.removeEventListener?.("change", apply);
    cancel();
  };
}
