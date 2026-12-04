// The purchase whose OUTCOME is unknown (VP 04/12): the request to buy a
// number timed out, the connection dropped, the provider answered a 5xx, or
// its success body could not be read. The number MAY have been bought: the
// caller must not treat it as "nothing bought". The connector claim records it
// as "unknown" and the cleanup looks it up at the provider by its friendly
// name (lib/connectors/numbers.ts). ZERO imports (the dry provider and the
// test fakes may import it).

export class PurchaseUnknownError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PurchaseUnknownError";
  }
}

/** Whether `e` is a purchase whose outcome is unknown (by name: survives module duplication). */
export function isPurchaseUnknown(e: unknown): boolean {
  return e instanceof Error && e.name === "PurchaseUnknownError";
}
