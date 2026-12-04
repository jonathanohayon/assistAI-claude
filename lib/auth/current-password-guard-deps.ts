// Production wiring of the set-password current-password guard
// (lib/auth/current-password-guard.ts). SERVER-ONLY. The route reads this
// object at call time, so a DB suite can swap one field (a compare spy, a
// failing consume) and drive the real route.
import bcrypt from "bcryptjs";

import type { CurrentPasswordGuardDeps } from "@/lib/auth/current-password-guard";
import { consumeRateLimit } from "@/lib/rate-limit-db";

export const currentPasswordGuardDeps: CurrentPasswordGuardDeps = {
  consume: (args) => consumeRateLimit(args),
  compare: (password, hash) => bcrypt.compare(password, hash),
};
