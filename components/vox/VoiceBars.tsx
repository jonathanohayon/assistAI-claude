// VoiceBars (J1): a static level meter (F4 .vb / .vb2 / .bars), decorative.
// Each bar's height is set in CSS; `data-vx-bars` is the hook J2 animates
// (under prefers-reduced-motion it stays this still picture).
export function VoiceBars({ n, className }: { n: number; className: string }) {
  return (
    <span className={`vx-bars ${className}`} data-vx-bars="" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}
