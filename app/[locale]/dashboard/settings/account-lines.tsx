// The settings page's two lines that used to print RAW values to owners (VP 18/12):
//   - the profile's « Rôle » row printed `me.role` (« user », capitalized into « User » on every locale):
//     an owner's role is always « user » and tells them nothing, so the row is ADMIN-only;
//   - the subscription line printed `me.subscriptionStatus` (« · trialing »): now the status's existing
//     catalogue word (billing/status-label.ts), and an unknown status is omitted, never printed.
// Presentational: the page resolves the words; this component only decides what may show.
import { statusLabelKey, type StatusLabelKey } from "../billing/status-label";

/** The profile's role row: admins only (they see « admin »). */
export function RoleRow({ role, label }: { role: string | null; label: string }) {
  if (role !== "admin") return null;
  return (
    <div className="flex justify-between gap-4" data-settings-role>
      <dt className="text-[var(--color-muted-foreground)]">{label}</dt>
      <dd className="text-right text-[var(--color-foreground)]">admin</dd>
    </div>
  );
}

/** « Formule actuelle : <plan> · <status word> », the status part omitted when unknown. */
export function SubscriptionLine({
  currentPlanLabel,
  planName,
  status,
  statusWord,
}: {
  currentPlanLabel: string;
  planName: string;
  status: string | null;
  statusWord: (key: StatusLabelKey) => string;
}) {
  const key = statusLabelKey(status);
  return (
    <p className="mt-1 text-xs text-[var(--color-muted-foreground)]" data-settings-plan-line>
      {currentPlanLabel} <span className="font-medium text-[var(--color-foreground)]">{planName}</span>
      {key ? <> · {statusWord(key)}</> : null}
    </p>
  );
}
