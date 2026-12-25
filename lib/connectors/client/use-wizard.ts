"use client";

// The React binding of ./wizard-store.ts (the add-agent wizard, V6): the
// store is made once per mount, the component re-renders on each change.
// All the rules live in the store.
import { useState, useSyncExternalStore } from "react";

import { accountFetch } from "../expected-account";
import type { FetchLike } from "./connector-requests";
import { createWizard, type WizardInput, type WizardState } from "./wizard-store";

export type UseWizardInput = Omit<WizardInput, "fetchImpl"> & { fetchImpl?: FetchLike; /** The account the page was rendered for (../expected-account.ts). */ accountId?: string | null };

export function useWizard(input: UseWizardInput) {
  const [store] = useState(() => createWizard({ ...input, fetchImpl: accountFetch(input.accountId, input.fetchImpl) }));
  const state: WizardState = useSyncExternalStore(store.subscribe, store.get, store.get);
  return { ...state, ...store };
}

export type UseWizard = ReturnType<typeof useWizard>;
