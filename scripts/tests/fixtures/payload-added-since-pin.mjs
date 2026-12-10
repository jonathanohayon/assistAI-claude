// Keys ADDED to the worker payloads after a suite's pinned "main" commit by a
// later reviewed change. A pinned main never serves them, so a main-vs-branch
// payload comparison would report them on every case that carries them. Each
// one is removed from the BRANCH body only, only on an object where the main
// body lacks it, and only after its own check passes:
//   canDeliverOwnerRecap (the owner recap's unconfirmed-write line,
//     lib/owner-recap-gates.ts canDeliverOwnerRecap): a boolean, equal to
//     hasOwnerChannel on the same object (same gates).
// Any other difference is left in place for the suite to report. A failed
// check throws (the suite fails).
const obj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

export const ADDED_SINCE_PIN = {
  canDeliverOwnerRecap: (o) => typeof o.canDeliverOwnerRecap === "boolean" && o.canDeliverOwnerRecap === o.hasOwnerChannel,
};

/** The branch body without the keys main never had (checked first); main is untouched. */
export function dropAddedSincePin(main, branch) {
  if (Array.isArray(main) && Array.isArray(branch) && main.length === branch.length) {
    return branch.map((v, i) => dropAddedSincePin(main[i], v));
  }
  if (!obj(main) || !obj(branch)) return branch;
  const out = {};
  for (const [k, v] of Object.entries(branch)) {
    const check = ADDED_SINCE_PIN[k];
    if (check && !(k in main)) {
      if (!check(branch)) throw new Error(`payload key ${k} added since the pin fails its check: ${JSON.stringify({ [k]: v, hasOwnerChannel: branch.hasOwnerChannel })}`);
      continue;
    }
    out[k] = k in main ? dropAddedSincePin(main[k], v) : v;
  }
  return out;
}
