// Voice release v2 (web, spec 2026-12-16): the payload changes a suite's
// PINNED "main" (a commit before v2) can never serve. A main-vs-branch
// payload comparison sets them aside ONLY on their documented path, each
// after its own check (a failed check throws: the suite fails):
//   1. the LANGUAGE BLOCK of any `instructions` text:
//      - the receptionist's: the header line « LANGUE PAR DÉFAUT DU TENANT : … »
//        is kept; what follows it is main's old rule (« - Utilise cette
//        langue … » / « - LANGUES PARLÉES … ») and, on the branch,
//        tamara-voice languageRule (« Langue : … » + its « - » lines);
//      - an outbound prompt's: main's « LANGUES PARLÉES : … » line (absent
//        without a spoken list) and the branch's « Langue : … » block, both
//        appended after a blank line;
//      the two sides must carry the SAME number of blocks (and the same
//      header lines); every other character stays compared;
//   2. the outbound legacy fields `temperature` and `reactivite` (VP Q3):
//      numbers on main, both absent on the branch, on the same object.
// Anything else is left in place for the suite to report.

const obj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

const INBOUND = /(LANGUE PAR DÉFAUT DU TENANT : [^\n]*)((?:\n(?!\n)[^\n]*)*)/g;
const OUTBOUND_MAIN = /\n\nLANGUES PARLÉES : [^\n]*/g;
const OUTBOUND_BRANCH = /\n\nLangue : (?:commence l'appel en|parle uniquement en) [^\n]*(?:\n- [^\n]*)*/g;
const BLOCK = "\u0000LANGUAGE_RULE\u0000";

function inboundBlocks(text, side) {
  const headers = [];
  const out = text.replace(INBOUND, (_m, header, rest) => {
    const ok = side === "main" ? /^\n- (Utilise cette langue|LANGUES PARLÉES)/.test(rest) : /^\nLangue : (commence l'appel en|parle uniquement en) /.test(rest);
    if (!ok) throw new Error(`voice v2 since the pin: the ${side}'s language block is not the documented one: ${JSON.stringify((header + rest).slice(0, 160))}`);
    headers.push(header);
    return `${header}${BLOCK}`;
  });
  return { out, headers };
}

/** The two `instructions` texts with their language blocks set aside (checked first). */
export function alignInstructions(main, branch) {
  const m = inboundBlocks(main, "main");
  const b = inboundBlocks(branch, "branch");
  if (JSON.stringify(m.headers) !== JSON.stringify(b.headers)) {
    throw new Error(`voice v2 since the pin: the receptionist header lines differ: ${JSON.stringify(m.headers)} ≠ ${JSON.stringify(b.headers)}`);
  }
  if (m.headers.length) return [m.out, b.out];
  // An outbound prompt: the branch carries exactly one rule block; main at most one old block.
  const bm = b.out.match(OUTBOUND_BRANCH) ?? [];
  const mm = m.out.match(OUTBOUND_MAIN) ?? [];
  if (bm.length === 0 && mm.length === 0) return [m.out, b.out];
  if (bm.length !== 1 || mm.length > 1) {
    throw new Error(`voice v2 since the pin: outbound language blocks main ${mm.length} / branch ${bm.length} (want ≤ 1 / 1)`);
  }
  // Both removed at their place (right after the campaign text, before any disclosure directive).
  return [m.out.replace(OUTBOUND_MAIN, ""), b.out.replace(OUTBOUND_BRANCH, "")];
}

/**
 * [main', branch']: both bodies with the voice v2 changes set aside on their
 * documented path only (see the header). Pure; throws on a failed check.
 */
export function alignVoiceV2SincePin(main, branch) {
  if (Array.isArray(main) && Array.isArray(branch) && main.length === branch.length) {
    const r = main.map((v, i) => alignVoiceV2SincePin(v, branch[i]));
    return [r.map((x) => x[0]), r.map((x) => x[1])];
  }
  if (!obj(main) || !obj(branch)) return [main, branch];
  const m = {};
  const b = {};
  const dead = ["temperature", "reactivite"];
  const dropDead = dead.every((k) => typeof main[k] === "number" && !(k in branch));
  if (!dropDead && dead.some((k) => k in main && !(k in branch))) {
    throw new Error(`voice v2 since the pin: temperature / reactivite must leave together (main ${JSON.stringify({ temperature: main.temperature, reactivite: main.reactivite })})`);
  }
  for (const k of new Set([...Object.keys(main), ...Object.keys(branch)])) {
    if (dropDead && dead.includes(k)) continue;
    if (k === "instructions" && typeof main[k] === "string" && typeof branch[k] === "string") {
      [m[k], b[k]] = alignInstructions(main[k], branch[k]);
      continue;
    }
    if (k in main && k in branch) [m[k], b[k]] = alignVoiceV2SincePin(main[k], branch[k]);
    else if (k in main) m[k] = main[k];
    else b[k] = branch[k];
  }
  return [m, b];
}
