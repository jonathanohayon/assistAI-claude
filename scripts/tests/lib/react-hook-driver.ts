// Test helper: "react" as one client component sees it, so a test can drive
// that component through its steps without a DOM. While `driver.store` is
// null every hook is React's own; while it is set, useState keeps its slots
// in the store (they survive between renderToStaticMarkup calls, so a
// setState from a handler shows on the next render) and useEffect is a no-op
// (or, with `driver.effects` set, recorded there for the test to run).
// The test resolves "react" to this module for the driven component only
// (Module._resolveFilename, by the importing file). Mock data only.
import * as React from "react";

import { driver } from "./react-hook-driver-state";

// React's own hooks, under names that are not hook names: this module is a
// stand-in for "react", not a component.
const { useState: reactState, useEffect: reactEffect } = React;

function drivenState<S>(init: S | (() => S)): [S, (v: S | ((prev: S) => S)) => void] {
  if (!driver.store) return reactState(init);
  const store = driver.store;
  const i = driver.cursor++;
  if (!(i in store)) store[i] = typeof init === "function" ? (init as () => S)() : init;
  return [
    store[i] as S,
    (v) => {
      store[i] = typeof v === "function" ? (v as (prev: S) => S)(store[i] as S) : v;
    },
  ];
}

function drivenEffect(effect: React.EffectCallback, deps?: React.DependencyList): void {
  if (!driver.store) reactEffect(effect, deps);
  else if (driver.effects) driver.effects.push(effect as () => void | (() => void));
}

// Everything else is React's: the module's exports are React's with the two driven hooks.
module.exports = { ...React, useState: drivenState, useEffect: drivenEffect };
