// A tiny hook runtime for tests: runs REAL React hooks (useState, useEffect,
// useMemo, useCallback, useRef, a context's default) outside a DOM, through React's own dispatcher slot, so a
// headless hook can be driven like a mounted component: render, effects with
// their deps and cleanups, batched re-renders after a state change.
// Only the hooks the headless connector hooks use are implemented; any other
// hook throws (a hook added later fails loudly, never silently).
// Instances render top-down in mount order, like a parent then its children;
// effects run once the whole tree rendered (children first), like a commit,
// so a ref the parent hands to a child's container is set when they run.

import * as React from "react";

type Internals = { H: unknown };
const INTERNALS = (React as unknown as { __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE: Internals })
  .__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;

type EffectCell = { kind: "effect"; deps: readonly unknown[] | undefined; cleanup: (() => void) | void };
type MemoCell = { kind: "memo"; deps: readonly unknown[]; value: unknown };
type StateCell = { kind: "state"; value: unknown; set: (v: unknown) => void };
type RefCell = { kind: "ref"; ref: { current: unknown } };
type Cell = EffectCell | MemoCell | StateCell | RefCell;

const same = (a: readonly unknown[] | undefined, b: readonly unknown[] | undefined) =>
  !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));

export type Mounted<R> = { readonly result: R; unmount: () => void; readonly mounted: boolean };

/** One tree of hook instances sharing a scheduler (a state change re-renders the whole tree once). */
export function createRuntime(onRender: () => void) {
  let scheduled = false;
  let flushQueued = false;
  let rendering = false;
  const instances: { flush: () => void }[] = [];
  // The commit: every pending effect, children (mounted later) first.
  const flush = () => {
    flushQueued = false;
    for (const i of [...instances].reverse()) i.flush();
  };
  const queueFlush = () => {
    if (flushQueued) return;
    flushQueued = true;
    queueMicrotask(flush);
  };
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      onRender();
      flush();
    });
  };

  function mount<P, R>(hook: (p: P) => R, props: () => P): Mounted<R> & { render: () => void } {
    const cells: Cell[] = [];
    let result: R;
    let alive = true;
    let pending: { i: number; fn: () => (() => void) | void; deps: readonly unknown[] | undefined }[] = [];
    let idx = 0;
    const take = <C extends Cell>(kind: C["kind"], make: () => C): C => {
      const i = idx++;
      if (!cells[i]) cells[i] = make();
      if (cells[i].kind !== kind) throw new Error(`hook order changed at ${i}: ${cells[i].kind} → ${kind}`);
      return cells[i] as C;
    };
    const dispatcher = {
      useState(init: unknown) {
        const c = take<StateCell>("state", () => {
          const cell: StateCell = {
            kind: "state",
            value: typeof init === "function" ? (init as () => unknown)() : init,
            set: (v: unknown) => {
              if (!alive) return;
              const next = typeof v === "function" ? (v as (p: unknown) => unknown)(cell.value) : v;
              if (Object.is(next, cell.value)) return;
              cell.value = next;
              schedule();
            },
          };
          return cell;
        });
        return [c.value, c.set];
      },
      useRef(init: unknown) {
        return take<RefCell>("ref", () => ({ kind: "ref", ref: { current: init } })).ref;
      },
      useMemo(fn: () => unknown, deps: readonly unknown[]) {
        const i = idx;
        const c = take<MemoCell>("memo", () => ({ kind: "memo", deps: [Symbol("unset")], value: undefined }));
        if (!same(c.deps, deps)) cells[i] = { kind: "memo", deps, value: fn() };
        return (cells[i] as MemoCell).value;
      },
      useCallback(fn: unknown, deps: readonly unknown[]) {
        return dispatcher.useMemo(() => fn, deps);
      },
      // No provider in a headless tree: a context reads as its default.
      useContext(context: { _currentValue: unknown }) {
        return context._currentValue;
      },
      useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
        const i = idx;
        const c = take<EffectCell>("effect", () => ({ kind: "effect", deps: [Symbol("unset")], cleanup: undefined }));
        if (deps && same(c.deps, deps)) return;
        pending.push({ i, fn, deps });
      },
    };
    const unsupported = new Proxy(dispatcher, {
      get(t, k) {
        if (k in t) return t[k as keyof typeof t];
        throw new Error(`hook-runtime: ${String(k)} is not implemented`);
      },
    });
    const render = () => {
      if (!alive) return;
      if (rendering) throw new Error("re-entrant render");
      rendering = true;
      const prev = INTERNALS.H;
      INTERNALS.H = unsupported;
      idx = 0;
      pending = [];
      try {
        result = hook(props());
      } finally {
        INTERNALS.H = prev;
        rendering = false;
      }
      queueFlush();
    };
    const runEffects = () => {
      const todo = pending;
      pending = [];
      if (!alive) return;
      for (const e of todo) {
        const c = cells[e.i] as EffectCell;
        if (typeof c.cleanup === "function") c.cleanup();
        cells[e.i] = { kind: "effect", deps: e.deps, cleanup: e.fn() };
      }
    };
    instances.push({ flush: runEffects });
    render();
    return {
      get result() {
        return result;
      },
      get mounted() {
        return alive;
      },
      render,
      unmount() {
        if (!alive) return;
        alive = false;
        for (const c of cells) if (c?.kind === "effect" && typeof c.cleanup === "function") c.cleanup();
      },
    };
  }
  return { mount };
}

/** Lets every pending promise, microtask and 0 ms timer run. */
export async function settle(rounds = 30) {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setTimeout(r, 0));
}
