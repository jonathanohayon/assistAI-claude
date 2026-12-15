// The admin's fresh-trial button, its words: PURE and zero-import (the
// client control imports it). The route: POST /api/admin/users/[userId]/fresh-trial
// → 200 { ok, trialEndsAt } | 404 user_not_found | 409 not_a_trial_account.

/** A date the same in every time zone (the admin compares it with the logs). */
export function adminInstant(d: Date | null): string {
  return d ? `${d.toISOString().slice(0, 16).replace("T", " ")} UTC` : "—";
}

/** The confirm step: what the restart does, trial minutes included. */
export function freshTrialConfirmText(siteName: string): string {
  return (
    `L'essai de ce compte repart de zéro, avec la durée d'essai d'aujourd'hui du site ${siteName} : ` +
    "les minutes d'essai sont de nouveau comptées depuis maintenant (toutes les minutes reviennent), " +
    "et le compte peut prendre un numéro de plus. Les essais par produit repartent aussi. " +
    "L'adresse e-mail reste enregistrée comme ayant déjà eu un essai."
  );
}

/** The outcome line after the POST: the new trial end, or the route's refusal in words. */
export function freshTrialOutcomeText(status: number | null, body: unknown, endLabel: (iso: string) => string): string {
  const b = (body && typeof body === "object" ? body : {}) as { trialEndsAt?: unknown; error?: unknown };
  if (status === null) return "Échec : la connexion a été interrompue. Rien n'indique que l'essai a été relancé : rechargez la page.";
  if (status === 200 && typeof b.trialEndsAt === "string") return `Essai relancé : il se termine le ${endLabel(b.trialEndsAt)}.`;
  if (b.error === "user_not_found") return "Échec : ce compte n'existe plus.";
  if (b.error === "not_a_trial_account") {
    return "Refusé : ce n'est pas un compte d'essai (compte admin, abonnement payant ou arrêté, ou site inconnu). Rien n'a changé.";
  }
  if (status === 401 || status === 403) return "Refusé : votre session admin a expiré. Reconnectez-vous.";
  return `Échec : erreur ${status}${typeof b.error === "string" ? ` (${b.error})` : ""}.`;
}
