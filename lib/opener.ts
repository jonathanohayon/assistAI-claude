// Construit le TEXTE de l'opener pré-généré (accueil prononcé à l'ouverture
// d'appel) et son hash de cache. Pur : pas d'I/O, testable unitairement.
//
// Règle : si le greeting du tenant n'invite pas à parler (ne finit pas par
// "?"), on append une question d'ouverture localisée — c'est ce que le modèle
// faisait déjà après le greeting verbatim, donc zéro régression de comportement.

import { createHash } from "node:crypto";

import { withOpeningQuestion } from "@/lib/opening-question";

/**
 * Texte de l'opener prononcé à l'accueil. Greeting vide → "" (pas de
 * pré-render, fallback modèle).
 */
export function buildOpenerText(greeting: string, locale: string): string {
  return withOpeningQuestion(greeting ?? "", locale);
}

/** Hash stable du texte d'opener — clé de cache. */
export function openerHash(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 32);
}
