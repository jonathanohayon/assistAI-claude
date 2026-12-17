// A subscription status as owner copy: its DashboardBilling catalogue key, never the raw value
// (« trialing » printed on the settings page, VP 18/12). One map for every owner page that names the
// status (billing, settings). An unknown status → null: the caller omits it rather than print it.
export const STATUS_LABEL_KEY = {
  trialing: "statusTrialing",
  trial_paused: "statusPaused",
  active: "statusActive",
  cancelled: "statusCancelled",
  expired: "statusExpired",
} as const;

export type StatusLabelKey = (typeof STATUS_LABEL_KEY)[keyof typeof STATUS_LABEL_KEY];

export function statusLabelKey(status: unknown): StatusLabelKey | null {
  return typeof status === "string" && Object.prototype.hasOwnProperty.call(STATUS_LABEL_KEY, status)
    ? STATUS_LABEL_KEY[status as keyof typeof STATUS_LABEL_KEY]
    : null;
}
