import type { SupportContact } from "@/lib/support-contact";

export { ACCOUNT_GONE_PAYMENT, PAYMENT_FAILED, showsAccountGone, showsPaymentFailed } from "@/lib/payment-account-gone";

/** The notice: the catalogue sentence + the support link the public pages show (no link while unset). */
export function AccountGoneNotice({ text, contact }: { text: string; contact: SupportContact | null }) {
  return (
    <p
      role="status"
      data-login-account-gone
      className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
    >
      {text}
      {contact ? (
        <>
          {" "}
          <a
            href={contact.whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold underline underline-offset-2"
            data-login-account-gone-contact
          >
            {contact.label}
          </a>
        </>
      ) : null}
    </p>
  );
}
