// The wizard's number step, drawn (Task B, on #650's shape: propose answers
// up to OFFER_MAX_NUMBERS numbers + a signed offer token). The state and the
// requests are the store's (lib/connectors/client/wizard-store.ts): this
// file only draws them and hands the clicks back.
//   NumberList     the current proposal's numbers as the kit's choice rows
//                  (.vx-voices__row: radio semantics, one radio per number,
//                  never more than OFFER_MAX_NUMBERS), each number LTR; then
//                  the status sentence (VP 14/12: BEFORE the button, so the
//                  empty / error states read sentence then action); then
//                  « Voir d'autres numéros », or « Réessayer » after a failed
//                  search (the store's propose: every shown number excluded,
//                  a fresh token).
//   NumberSummary  the kit card with the picked number, still voice bars
//                  (nothing is live: the bars rest low) and « Prendre ce
//                  numéro » (the store's claim, which sends the proposal's
//                  token untouched), then ONE cost line from the account's
//                  real state (chosen on the server, absent when unclear).
// Hook-free (the ids and the words come from the caller), so the tests read
// the element tree and press its controls.
import type { ReactNode } from "react";

import type { NumberState } from "@/lib/connectors/client/wizard-store";
import { OFFER_MAX_NUMBERS } from "@/lib/connectors/offer-limits";
import { formatPhone } from "@/lib/format-phone";

import { Button } from "./Button";
import { Card } from "./Panel";
import { VoiceBars } from "./VoiceBars";

export type NumberListProps = {
  /** The radios' shared name (one group per wizard). */
  name: string;
  /** The id of the row label that names the group. */
  labelledBy: string;
  /** The current proposal's numbers still claimable (E.164, the API's order). */
  offers: readonly string[];
  /** The picked one (the store's `offer`). */
  value: string | null;
  disabled: boolean;
  onChoose: (e164: string) => void;
  /** « Voir d'autres numéros » is drawn (numbers open, not blocked). */
  canMore: boolean;
  moreBusy: boolean;
  onMore: () => void;
  moreLabel: string;
  /** The status sentence (the store's propose line), drawn between the rows and the button. */
  status?: ReactNode;
};

/** Rows are drawn (the « Numéros proposés » label is only shown with them). */
export function numberRowsShown(offers: readonly string[]): boolean {
  return offers.slice(0, OFFER_MAX_NUMBERS).length > 0;
}

/**
 * What the list draws from the store's number state (VP 14/12), as message
 * keys under account.wizard.number: the label only above drawn rows; the
 * status sentence (loading / none / the propose refusal, else none); the
 * button « Réessayer » after a failed search, else « Voir d'autres numéros »
 * (the EMPTY state included). Whether the button is drawn at all stays the
 * caller's canPropose. An empty result searched with a « contient » filter
 * says so (noneContains, #722), the plain empty state otherwise.
 */
export function numberListLook(n: Pick<NumberState, "offers" | "offerState" | "proposeError"> & Partial<Pick<NumberState, "searchedContains">>): {
  labelShown: boolean;
  statusKey: string | null;
  moreKey: "retry" | "another";
} {
  const statusKey = n.offerState === "loading" ? "loading" : n.offerState === "none" ? (n.searchedContains ? "noneContains" : "none") : n.proposeError ? `propose.${n.proposeError}` : null;
  return { labelShown: numberRowsShown(n.offers), statusKey, moreKey: n.proposeError || n.offerState === "none" ? "retry" : "another" };
}

export function NumberList({ name, labelledBy, offers, value, disabled, onChoose, canMore, moreBusy, onMore, moreLabel, status }: NumberListProps) {
  const rows = offers.slice(0, OFFER_MAX_NUMBERS);
  return (
    <>
      {rows.length ? (
        <div role="radiogroup" className="vx-voices vx-numbers" aria-labelledby={labelledBy} data-number-list="">
          {rows.map((e164) => (
            <div className="vx-voices__row" key={e164} data-number-row={e164}>
              <label className="vx-voices__choice">
                <input type="radio" name={name} value={e164} checked={value === e164} disabled={disabled} onChange={() => onChoose(e164)} />
                <span className="vx-numbers__num" dir="ltr">
                  {formatPhone(e164)}
                </span>
              </label>
            </div>
          ))}
        </div>
      ) : null}
      {status}
      {canMore ? (
        <div className="vx-editor__line vx-numbers__more">
          <Button variant="secondary" size="sm" onClick={onMore} disabled={moreBusy} data-another>
            {moreLabel}
          </Button>
        </div>
      ) : null}
    </>
  );
}

export type NumberSummaryProps = {
  title: ReactNode;
  e164: string;
  canTake: boolean;
  taking: boolean;
  onTake: () => void;
  takeLabel: string;
  /** ONE line under the take button: what taking it costs, from the account's real state; null = no line. */
  costLine?: string | null;
};

export function NumberSummary({ title, e164, canTake, taking, onTake, takeLabel, costLine }: NumberSummaryProps) {
  return (
    <Card title={title} className="vx-numsum" data-number-summary="">
      <div className="vx-numsum__line">
        <VoiceBars n={7} className="vx-numsum__bars" />
        <span className="vx-numsum__num" dir="ltr" data-offer>
          {formatPhone(e164)}
        </span>
      </div>
      {canTake ? (
        <div className="vx-editor__line">
          <Button onClick={onTake} disabled={taking} data-claim>
            {takeLabel}
          </Button>
        </div>
      ) : null}
      {canTake && costLine ? (
        <p className="vx-numsum__cost" data-number-cost="">
          {costLine}
        </p>
      ) : null}
    </Card>
  );
}
