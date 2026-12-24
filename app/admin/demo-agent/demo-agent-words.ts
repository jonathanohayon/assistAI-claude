// The « Agent de démo » screen's sentences for a refusal (admin, French only).
import type { Refusal } from "./demo-agent-store";

/** An action without a clear answer, and the state can't be read again. */
export const SITE_UNKNOWN = "Nous ne savons pas si le site a changé. Rechargez la page.";

/** The server refuses to publish for now. */
export const PUBLISH_CLOSED = "La publication n'est pas encore ouverte. Vous pouvez écrire et essayer votre texte : le site ne change pas.";

const LINES: Record<string, string> = {
  network: "Pas de connexion. Vérifiez votre réseau, puis réessayez.",
  site_unknown: SITE_UNKNOWN,
  text_empty: "Le texte est vide : écrivez ce que Tamara doit savoir.",
  text_too_long: "Le texte est trop long : raccourcissez-le.",
  daily_limit: "Limite du jour atteinte : jusqu'à demain, la démo ne répond qu'aux 3 questions préparées.",
  rate_limited: "Trop d'essais à la suite : réessayez dans quelques minutes.",
  unavailable: "Tamara ne répond pas pour le moment. Réessayez dans un instant.",
  publish_closed: PUBLISH_CLOSED,
  prepare_expired: "Cette vérification date de plus d'une heure : cliquez de nouveau sur « Publier ».",
};

export function refusalLine(r: Refusal): string {
  if (r.code === "not_enough") {
    const name = r.missing.includes("name");
    const questions = r.missing.includes("questions");
    if (name && !questions) return "Tamara n'a pas trouvé le nom de l'entreprise : ajoutez-le dans le texte.";
    if (questions && !name) return "Tamara n'a pas trouvé trois questions auxquelles répondre : ajoutez des informations dans le texte.";
    return "Le texte ne suffit pas encore : ajoutez le nom de l'entreprise et ce qu'elle propose.";
  }
  return LINES[r.code] ?? "Cela n'a pas marché. Réessayez.";
}
