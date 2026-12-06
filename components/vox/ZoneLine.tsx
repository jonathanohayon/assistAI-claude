// F4: the one calm line that names the zone a list or a detail shows its
// times in (« Heures affichées : Europe/Paris »): the ACCOUNT's display zone,
// its IANA id as the server resolved it. One per page section, never per
// row. The kit's mono caption (.vx-cap); the id always LTR.
// `dates` (VP 05/12): a page that shows only DATES (billing) says
// « Dates affichées : » instead; the lists with times keep « Heures affichées ».
import type { voxT } from "./i18n";

export function ZoneLine({ zone, t, dates = false }: { zone: string; t: ReturnType<typeof voxT>; dates?: boolean }) {
  return (
    <p className="vx-cap" data-zone-line={zone}>
      {t(dates ? "account.zone.datesShown" : "account.zone.shown")}{" "}
      <bdi dir="ltr">{zone}</bdi>
    </p>
  );
}
