// The browser side of « Supprimer le compte » on "/compte/parametres", pure
// over injected I/O so the unit suite drives every branch
// (scripts/tests/vox-delete-account.test.ts). IMPORT-FREE: the suite also
// loads mutated copies of this source.
//
// The ONE server route: POST /api/dashboard/delete-account { confirmEmail }
// (the session's account, never a body id). The retyped address must match
// the account's (400 otherwise); an admin account is refused (403); no
// session → 401. On 200 the account is deleted and the session is gone, so
// the page leaves with a FULL navigation to the vox home.

export const DELETE_ACCOUNT_PATH = "/api/dashboard/delete-account";

export type DeleteAccountFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What the server answered. Every outcome but "ok" keeps the confirm open with its sentence.
 *  "account_changed": another account is open in this browser, nothing was deleted;
 *  "generic": another 4xx, or the deletion undone: NOTHING was deleted;
 *  "unconfirmed": a 5xx, a non-4xx oddity, a network error or a timeout: the
 *  server may have deleted the account and the answer was lost. */
export type DeleteAccountOutcome = "ok" | "mismatch" | "forbidden" | "session" | "account_changed" | "generic" | "unconfirmed";

/** The sentences the confirm can show, one key each (Vox.account.settings.delete.errors.*). */
export type DeleteAccountError = Exclude<DeleteAccountOutcome, "ok">;

/** The request body: exactly { confirmEmail }, the typed address trimmed. */
export function deleteAccountBody(typed: string): { confirmEmail: string } {
  return { confirmEmail: typed.trim() };
}

/** « Supprimer définitivement » waits for an address (and for the request in flight). */
export function deleteConfirmDisabled(typed: string, pending: boolean): boolean {
  return pending || typed.trim() === "";
}

/** Where the page goes once the account is deleted: the vox home of the locale. */
export function accountDeletedHref(locale: string): string {
  return `/${locale}`;
}

/** The page's outcome for a delete-account answer. */
export function deleteAccountOutcome(status: number, body: Record<string, unknown>): DeleteAccountOutcome {
  if (status === 200 && body.ok === true) return "ok";
  if (status === 400) return "mismatch";
  if (status === 403) return "forbidden";
  if (status === 401) return "session";
  if (status === 409 && body.error === "account_changed") return "account_changed";
  // The server says the database undid it: nothing was deleted.
  if (body.error === "deletion_undone") return "generic";
  // Else only a 4xx PROVES nothing was deleted; anything else may hide a deletion.
  if (status >= 400 && status < 500) return "generic";
  return "unconfirmed";
}

const readJson = async (res: Response): Promise<Record<string, unknown>> => {
  try {
    const body = (await res.json()) as unknown;
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

/** POST the deletion. A network failure or an abort is "unconfirmed": the deletion may have happened. */
export async function deleteAccount(typed: string, deps: { fetch: DeleteAccountFetch }): Promise<DeleteAccountOutcome> {
  try {
    const res = await deps.fetch(DELETE_ACCOUNT_PATH, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(deleteAccountBody(typed)),
    });
    return deleteAccountOutcome(res.status, await readJson(res));
  } catch {
    return "unconfirmed";
  }
}

/** The whole click: POST, then on "ok" a full navigation home (the session is gone). Returns the outcome. */
export async function runDeleteAccount(
  typed: string,
  locale: string,
  deps: { fetch: DeleteAccountFetch; navigate: (href: string) => void },
): Promise<DeleteAccountOutcome> {
  const outcome = await deleteAccount(typed, deps);
  if (outcome === "ok") deps.navigate(accountDeletedHref(locale));
  return outcome;
}
