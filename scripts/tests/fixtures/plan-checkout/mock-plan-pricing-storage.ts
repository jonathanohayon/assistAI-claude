// Test double for @/lib/plan-pricing-storage: the default grid, no DB.
import { DEFAULT_PLAN_PRICING } from "../../../../lib/plan-pricing";
import { record } from "./state";
export async function getPlanPricingMap() {
  record("getPlanPricingMap");
  return DEFAULT_PLAN_PRICING;
}
