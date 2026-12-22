import type { AdminNumberCountries } from "@/lib/connectors/number-countries";
import { CLOSING_TESTS, type ClosingTest } from "@/lib/connectors/number-country-rule";

// The stored list of the countries that can sell us a number, and which test
// closed each of the others. Read-only; the page is admin-only on the server
// (requireAdminPage). Country codes, types and counts: no supplier text.

const TEST_FR: Record<ClosingTest, string> = {
  address: "Une adresse est demandée",
  regulation: "Une réglementation demande des papiers, ou n'est pas claire",
  price: "Trop cher",
  no_number: "Aucun numéro qui reçoit des appels",
  no_price: "Rien à vendre",
  unread: "Pas pu être lu",
};
const TYPE_FR = { local: "local", national: "national", mobile: "mobile" } as const;

const when = (at: number) =>
  new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Jerusalem" }).format(new Date(at));

export function NumberCountriesPanel({ list }: { list: AdminNumberCountries | null }) {
  return (
    <details className="mt-6 rounded-2xl border border-[var(--color-border)] bg-white px-4 py-3 text-xs leading-relaxed text-[var(--color-muted-foreground)] shadow-sm" data-number-countries>
      <summary className="cursor-pointer font-medium text-[var(--color-foreground)]">Pays où acheter un numéro</summary>
      {!list ? (
        <p className="mt-2">Aucune liste enregistrée, ou liste illisible.</p>
      ) : (
        <>
          <p className="mt-2">
            Lue le {when(list.at)} (heure d&apos;Israël){list.inUse ? "." : " : trop ancienne, seul Israël est proposé."}
          </p>
          <p className="mt-2">
            <strong>Ouverts ({list.open.length})</strong> : {list.open.map((o) => `${o.code} (${TYPE_FR[o.type]}, ${o.monthlyUsd} $/mois)`).join(", ") || "aucun, à part Israël"}
          </p>
          {CLOSING_TESTS.map((test) => {
            const rows = list.closed.filter((c) => c.test === test);
            return rows.length ? (
              <p key={test} className="mt-2">
                <strong>
                  {TEST_FR[test]} ({rows.length})
                </strong>{" "}
                :{" "}
                {rows
                  .map((c) => {
                    const r = c.rules;
                    const details = [c.type ? TYPE_FR[c.type] : "", r ? `demandent ${r.asking}, rien ${r.free}, pas clair ${r.unclear}` : ""].filter(Boolean).join(" ; ");
                    return details ? `${c.code} (${details})` : c.code;
                  })
                  .join(", ")}
              </p>
            ) : null;
          })}
          {list.closed.some((c) => !c.test) ? (
            <p className="mt-2">
              <strong>Fermés, cause pas encore enregistrée</strong> : {list.closed.filter((c) => !c.test).map((c) => c.code).join(", ")}
            </p>
          ) : null}
        </>
      )}
    </details>
  );
}
