// A returning e-mail's account (#562, one trial per verified e-mail): it is
// created directly in the ended-trial state (trial_paused, trial_ends_at =
// now) and never had a trial of its own (loadVoxAccount's trialReused, from
// lib/trial-history.ts). The pages then say « Votre essai a déjà été utilisé
// avec cette adresse. » instead of any trial wording.
// Import-free on purpose (constants from policy modules): pages, components
// and tests read it without pulling a reader.

/** Read strictly: only `true` counts; false (also a read error, fail-open) → the pages are unchanged. */
export function voxTrialReused(data: { trialReused?: boolean } | null | undefined): boolean {
  return data?.trialReused === true;
}
