// The small « Bientôt » / "Coming soon" tag: what is announced but cannot be
// used or ordered yet. One look (.vx-feat__badge) and one string (the feature
// grid's). Server-side copy: rendered by server components only.
import { voxT } from "./i18n";
import type { VoxLocale } from "./locales";

export function SoonTag({ locale }: { locale: VoxLocale }) {
  return (
    <span className="vx-feat__badge vx-soon" data-vx-soon="">
      {voxT(locale)("home.features.meeting.badge")}
    </span>
  );
}
