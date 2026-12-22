// Can a PAID account buy an extra number (a 2nd agent's, on top of the included
// one)? Not built yet: the number rule (lib/connectors/number-rule.ts, the claim's) refuses it with
// extra_number_unavailable, and the public pages tag the extra agent's price
// « Bientôt » (app/vox-site/[locale]/pricing-source.ts extraAgentOrderable).
// Both read THIS constant, so the page and the refusal cannot disagree.
// Turn it true ONLY in the change that builds the paid purchase: on its own it
// would let claimNumber go past its refusal with nothing charged.
export const PAID_EXTRA_NUMBER_BUILT: boolean = false;
