// #725 SKETCH ONLY: the shell's NEW words (fr + en), kept here so the sketch
// never touches messages/vox. Existing words (the five destinations, the pill
// states, « Se déconnecter », the skip link) are read from messages/vox by the
// page and passed in. A real build moves these into messages/vox/<locale>.json.
import type { VoxLocale } from "@/components/vox/locales";

const COPY = {
  fr: {
    homeLabel: "Vox Tamara, Mes agents",
    agentsList: "Vos agents",
    newAgent: "Nouvel agent",
    collapse: "Réduire le menu",
    expand: "Déplier le menu",
    menu: "Menu",
    menuTitle: "Menu de votre espace",
    close: "Fermer le menu",
    plan: "Essai gratuit · 9 jours restants",
    account: "Votre compte",
    statePrefix: "état :",
  },
  en: {
    homeLabel: "Vox Tamara, My agents",
    agentsList: "Your agents",
    newAgent: "New agent",
    collapse: "Collapse the menu",
    expand: "Expand the menu",
    menu: "Menu",
    menuTitle: "Your space's menu",
    close: "Close the menu",
    plan: "Free trial · 9 days left",
    account: "Your account",
    statePrefix: "state:",
  },
} as const satisfies Record<VoxLocale, Record<string, string>>;

export type SketchCopy = (typeof COPY)["fr"] | (typeof COPY)["en"];

export function sketchCopy(locale: VoxLocale): SketchCopy {
  return COPY[locale];
}
