// What a text said on a call may hold: one rule for a save and for a call. Pure.

/** One character that shows: not a space, a format mark or a blank letter. */
const VISIBLE = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{C}\p{M}\u2800]/u;

/** The company name to say, or null: something visible, one line, no quotation marks. */
export function companyNameToSay(stored: unknown): string | null {
  if (typeof stored !== "string") return null;
  const name = stored.trim();
  return VISIBLE.test(name) && !/[\p{Cc}\u2028\u2029\u00AB\u00BB"\u201C\u201D]/u.test(name) ? name : null;
}

/** What a greeting may hold: no triple quotation marks, no control character but line breaks and tabs. */
export const isSpokenGreeting = (text: string) => !/"""|(?!\r\n)[^\P{Cc}\n\t]/u.test(text);
