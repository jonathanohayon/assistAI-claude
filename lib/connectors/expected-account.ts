// The account a page was opened with, sent with every agent write it makes (x-tamara-account), and checked by the settings
// writes too (password, time zone, account deletion). A second tab may have
// signed in to another account since: the write is refused, never made there. A guard against a MISTAKE, not a security
// check: the session alone decides who may write, and to which account. Compared with the account WRITTEN TO (an
// admin's ?asUserId sends the viewed account's id). No header (reception, a page opened before) = no check.
// Client-safe.
export const EXPECTED_ACCOUNT_HEADER = "x-tamara-account";
export const ACCOUNT_CHANGED = "account_changed";

/** true = the page belongs to another account than the one this write would go to. */
export function accountChanged(expected: string | null, userId: string): boolean {
  return expected !== null && expected !== userId;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** The page's fetch for its agent requests: the same call, naming the page's account. */
export function accountFetch(accountId: string | null | undefined, base: FetchLike = (u, i) => fetch(u, i)): FetchLike {
  if (!accountId) return base;
  return (url, init) => base(url, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), [EXPECTED_ACCOUNT_HEADER]: accountId } });
}
