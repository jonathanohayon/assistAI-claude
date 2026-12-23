// The address HYP sends the customer back to, read as HYP wrote it.
// PURE (no network, no lib/db): lib/hyp.ts forwards it to VERIFY and reads the
// payment's own figures from it (scripts/tests/hyp-return.test.ts).
// https://developers.hyp.co.il/pay/security/transaction-validation

/** Names only we set in the VERIFY request. */
const RESERVED = new Set(["action", "what", "key", "passp", "masof"]);
/** Names our own return address carries (lib/order-create.ts), not HYP's. */
const OURS = new Set(["locale", "cancelled"]);
/** One value each: a repeated one is ambiguous, so the return is not read. */
const SINGLE = new Set(["ccode", "amount", "order", "id", "sign", "coin"]);
/**
 * The only fields used or stored: the payment and the card's display, no
 * customer detail. VERIFY needs every parameter HYP sent, so the others are
 * forwarded to it, and nothing else is done with them.
 */
const KEPT = ["CCode", "Amount", "Order", "Id", "Coin", "ACode", "Token", "token", "Tokef", "TokenExp", "tokef", "L4digit", "Brand", "CardComp", "CardType"];
const MAX_LENGTH = 8_192;

export type HypReturn = {
  /** The parameters to send back to HYP: its order, its encoding. */
  forwarded: string;
  fields: Record<string, string>;
};

// URLSearchParams never throws, whatever the encoding.
const decode = (raw: string): string => new URLSearchParams(`v=${raw}`).get("v") ?? "";

/** null = not a signed HYP return (missing, repeated or oversized fields). */
export function readHypReturn(search: string): HypReturn | null {
  if (search.length > MAX_LENGTH) return null;
  const all = new Map<string, string>();
  const seen = new Set<string>();
  const forwarded: string[] = [];
  for (const part of search.replace(/^\?/, "").split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const name = decode(eq === -1 ? part : part.slice(0, eq));
    // HYP's names are plain words; anything else is not its return.
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)) return null;
    const plain = name.toLowerCase();
    if (RESERVED.has(plain) || OURS.has(plain)) continue;
    if (SINGLE.has(plain)) {
      if (seen.has(plain)) return null;
      seen.add(plain);
    }
    if (!all.has(name)) all.set(name, eq === -1 ? "" : decode(part.slice(eq + 1)));
    // A "#" would end the request's query early.
    forwarded.push(part.replace(/#/g, "%23"));
  }
  if (!["CCode", "Amount", "Order", "Id", "Sign"].every((k) => all.get(k))) return null;
  const fields: Record<string, string> = {};
  for (const k of KEPT) {
    const v = all.get(k);
    if (v) fields[k] = v;
  }
  return { forwarded: forwarded.join("&"), fields };
}
