// The number offer's size, CLIENT-SAFE (import-free): the server's propose
// (./numbers.ts, through ./offer-token.ts) answers at most this many numbers,
// and the wizard's list (components/vox/NumberList.tsx) never draws more.

/** The most numbers one proposal shows (and one token names). */
export const OFFER_MAX_NUMBERS = 5;
