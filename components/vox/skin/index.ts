// The vox skin slots: the four pieces a re-skin (or the coming animated,
// "living" technical figures) replaces. Every page and section imports them
// from HERE only (test-enforced in scripts/tests/vox-tokens.test.ts), so a
// new version = change one import line below; the rest of the look is the
// token sheet (app/vox-site/vox.css section 1).
//   Hero        the landing's hero (h1, lede, actions, its figure: J1 the
//               phone scene; V2 the limits figure)
//   SignalPath  § Technologie's signal path (fig. 2)
//   LimitRule   the contract's limits on one time axis (the hero's figure)
//   Wordmark    the header and footer mark
// A replacement keeps the props and the accessible content of the current
// one (its tests pin them) and stays a server component unless it needs
// motion; motion honours prefers-reduced-motion.
// Direction C (13/12, board « Accueil C »): the try-first hero. J1's promise
// hero stays in ../PromiseHero, V2's in ../Hero (swap back = this line).
export { Hero } from "../HomeHero";
export { LimitRule } from "../LimitRule";
export { SignalPath } from "../SignalPath";
export { Wordmark } from "../Wordmark";
