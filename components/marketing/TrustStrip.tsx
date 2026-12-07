"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { Reveal, Stagger, StaggerItem } from "./Reveal";

/**
 * Compact trust strip (~120-160px desktop), replacing the old Security
 * section: centred kicker + one row of four badges (title only). Only
 * present facts (VP, 07/12): no certification, audit or benchmark badge.
 */

type BadgeKey = "hosting" | "passwords" | "https" | "noAds";

const ICONS: Record<BadgeKey, ReactNode> = {
  hosting: (
    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  ),
  passwords: (
    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden>
      <path
        d="M12 3 4 6v6c0 4.5 3.4 8.4 8 9 4.6-.6 8-4.5 8-9V6l-8-3Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="m9 12 2 2 4-4"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  ),
  https: (
    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden>
      <rect
        x="4"
        y="10"
        width="16"
        height="11"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M8 10V7a4 4 0 0 1 8 0v3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="12" cy="15" r="1.3" fill="currentColor" />
    </svg>
  ),
  noAds: (
    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="m5.6 5.6 12.8 12.8"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  ),
};

const TRUST_BADGE_KEYS: readonly BadgeKey[] = ["hosting", "passwords", "https", "noAds"];

export function TrustStrip() {
  const t = useTranslations("Security");

  return (
    <section id="security" className="relative bg-[#faf7f2] py-12 sm:py-14">
      <div className="mx-auto w-full max-w-6xl px-6">
        <Reveal className="text-center">
          <p className="text-xs font-semibold uppercase tracking-widest text-[#0e7490]">
            {t("kicker")}
          </p>
        </Reveal>

        <Stagger className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:gap-4">
          {TRUST_BADGE_KEYS.map((key) => (
            <StaggerItem key={key}>
              <span className="inline-flex items-center gap-2 rounded-full border border-white/60 bg-white/70 px-4 py-2 text-xs font-bold uppercase tracking-wider text-[#18181b] shadow-sm backdrop-blur transition-shadow hover:shadow-md">
                <span className="text-[#0e7490]" aria-hidden>
                  {ICONS[key]}
                </span>
                {t(`badges.${key}.title`)}
              </span>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}
