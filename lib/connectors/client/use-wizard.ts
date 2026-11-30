"use client";

// The React binding of ./wizard-store.ts (the add-agent wizard, V6): the
// store is made once per mount, the component re-renders on each change.
// All the rules live in the store.
import { useState, useSyncExternalStore } from "react";

import type { FetchLike } from "./connector-requests";
import { createWizard, type WizardInput, type WizardState } from "./wizard-store";

export type UseWizardInput = Omit<WizardInput, "fetchImpl"> & { fetchImpl?: FetchLike };

export function useWizard(input: UseWizardInput) {
  const [store] = useState(() => createWizard({ ...input, fetchImpl: input.fetchImpl ?? ((u, i) => fetch(u, i)) }));
  const state: WizardState = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { ...state, ...store };
}

export type UseWizard = ReturnType<typeof useWizard>;
