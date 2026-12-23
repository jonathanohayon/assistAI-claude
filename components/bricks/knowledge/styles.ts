// The knowledge brick's field and buttons.
import { FOCUS } from "@/components/bricks/controls";

export const INPUT =
  "w-full rounded-xl border border-[#e2e8f0] bg-white px-3 text-sm text-[#18181b] placeholder:text-[#64748b] focus:border-[#0e7490] focus-visible:focus-ring";
export const BUTTON = `inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-xl bg-gradient-to-br from-[#be185d] to-[#db2777] px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`;
export const GHOST = `inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-[#e2e8f0] bg-white px-4 text-sm font-semibold text-[#18181b] hover:border-[#be185d]/40 ${FOCUS}`;
