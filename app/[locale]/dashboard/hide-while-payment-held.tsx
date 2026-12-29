"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";

import { paymentHold } from "@/lib/payment-return-state";

/**
 * The dashboard's banners sit above the billing page the payment returns to:
 * while it says « do not pay a second time », their « Subscribe / Renew » goes.
 */
export function HideWhilePaymentHeld({ children }: { children: ReactNode }) {
  return paymentHold(useSearchParams()?.get("payment")) ? null : <>{children}</>;
}
