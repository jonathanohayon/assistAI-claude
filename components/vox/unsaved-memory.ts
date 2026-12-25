// What was typed and not saved, kept while the visitor is elsewhere in the app: the browser's Back leaves an agent's
// page, or its set-up, without a page load and without a question, and the text used to be gone on return. THIS PAGE'S MEMORY ONLY:
// never the browser's storage, never sent; a reload or a closed tab empties it. The one-time secret is not a draft and
// never comes here (scripts/tests/vox-unsaved-memory.test.ts).
//   - one entry per account and per thing edited, with the saved version it was typed over (`base`): that version has
//     changed since → the entry is dropped, never put back over newer values;
//   - emptied after a save, « Quitter », a deletion, « Les annuler »; ALL of it on a sign-out (./SignOutForm.tsx) or as
//     soon as another account's page keeps or asks for something.
// Written from effects only, so the server never holds an entry.

type Entry = { account: string; base: string; value: unknown };
const kept = new Map<string, Entry>();

/** `account` null = the page does not know its account: nothing is kept. */
export type UnsavedKey = { account: string | null | undefined; of: string };

/** An agent's own fields, and its « Voix et style ». */
export const agentUnsavedOf = (id: string): string => `agent:${id}`;
export const voiceUnsavedOf = (id: string): string => `voice:${id}`;
/** The set-up's first step, before its agent exists. */
export const SETUP_UNSAVED = "setup";

const only = (account: string) => {
  for (const [k, e] of kept) if (e.account !== account) kept.delete(k);
};
const id = (account: string, of: string) => JSON.stringify([account, of]);

export function keepUnsaved(key: UnsavedKey, base: string, value: unknown): void {
  if (!key.account) return;
  only(key.account);
  kept.set(id(key.account, key.of), { account: key.account, base, value });
}

/** What was kept over this same saved version, else null (and an outdated entry goes). */
export function unsavedFor<T>(key: UnsavedKey, base: string): T | null {
  if (!key.account) return null;
  const k = id(key.account, key.of);
  const e = kept.get(k);
  if (!e) return null;
  if (e.base === base) return e.value as T;
  kept.delete(k);
  return null;
}

export function forgetUnsaved(key: UnsavedKey): void {
  if (key.account) kept.delete(id(key.account, key.of));
}

export function forgetAllUnsaved(): void {
  kept.clear();
}

/** Tests: everything kept, as text. */
export const unsavedText = (): string => JSON.stringify([...kept]);
