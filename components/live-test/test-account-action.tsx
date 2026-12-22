"use client";
// The link a refused live test offers (the trial over, the subscription expired), decided on the SERVER by the
// dashboard layout (is online payment open, is there a support contact) for the signed-in account. Outside that provider (an admin
// looking at a tenant's page) it is null: the sentence alone, never a link to the admin's own billing.
import { createContext, useContext, type ReactNode } from "react";

import type { VoiceTestAccountAction } from "../voice-module/types";

const TestAccountActionContext = createContext<VoiceTestAccountAction | null>(null);

export function TestAccountActionProvider({ action, children }: { action: VoiceTestAccountAction | null; children: ReactNode }) {
  return <TestAccountActionContext.Provider value={action}>{children}</TestAccountActionContext.Provider>;
}

export const useTestAccountAction = () => useContext(TestAccountActionContext);
