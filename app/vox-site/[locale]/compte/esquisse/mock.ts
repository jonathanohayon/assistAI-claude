// #725 SKETCH ONLY (throwaway branch sketch/vox-left-rail, never merged): the
// mock account the left-rail sketch draws. No DB, no session: every value
// here is invented (example.com, +33 1 99 00 numbers).
import { voxAgentsView, type VoxAgentsView } from "@/components/vox/agents";
import type { ConnectorsPageView, ConnectorView } from "@/lib/connectors/types";

import { VOX_DEFAULT_TIME_ZONE } from "../../display-zone";

const base: Omit<ConnectorView, "id" | "name" | "numberE164" | "state"> = {
  mode: "voice",
  enabled: true,
  derived: false,
  lastCallAt: null,
  lastTestAt: null,
  lastTestOk: null,
  secretSet: true,
  deletable: true,
  deleteReleasesNumber: true,
};

export const SKETCH_CONNECTORS: ConnectorView[] = [
  { ...base, id: "sk-accueil", name: "Accueil cabinet", numberE164: "+33199000101", state: "online", lastCallAt: "2026-12-14T15:42:00Z", lastTestAt: "2026-12-14T09:10:00Z", lastTestOk: true },
  { ...base, id: "sk-rdv", name: "Prise de rendez-vous", numberE164: "+33199000102", state: "unreachable", mode: "lead", lastCallAt: "2026-12-13T10:05:00Z" },
  { ...base, id: "sk-support", name: "Support technique", numberE164: null, state: "setup_incomplete", setupIssue: "no_number", deleteReleasesNumber: false },
  { ...base, id: "sk-soir", name: "Standard du soir", numberE164: "+33199000104", state: "off", enabled: false },
];

const page: ConnectorsPageView = {
  connectors: SKETCH_CONNECTORS,
  limits: { max: 5, used: SKETCH_CONNECTORS.length, inTrial: true },
  canAdd: { ok: true, price: null },
};

export const SKETCH_VIEW: VoxAgentsView = voxAgentsView(page, { write: true });

export const SKETCH_ACCOUNT = { email: "camille.martin@example.com" } as const;

/** The vox site default zone (display-zone.ts): the sketch names no zone of its own. */
export const SKETCH_TIME_ZONE = VOX_DEFAULT_TIME_ZONE;

/** ?doc=a → Documentation is a sixth destination; anything else → b (a link at the rail's bottom, VP's lean). */
export type DocPlacement = "a" | "b";
export function docPlacementOf(v: string | string[] | undefined): DocPlacement {
  return v === "a" ? "a" : "b";
}

/** ?rail=icons → the rail starts collapsed (for the capture); otherwise the remembered state. */
export function railStartOf(v: string | string[] | undefined): "icons" | null {
  return v === "icons" ? "icons" : null;
}
