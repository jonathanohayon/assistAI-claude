"use client";

// « Supprimer le compte » on "/compte/parametres" (VP decision): a red text
// action (the kit's destructive trigger, 44 px, like an agent's « Supprimer »)
// opens an INLINE confirm, never a browser dialog. The confirm says what is
// deleted, that it cannot be undone and that the trial cannot be started
// again with this address; the customer retypes the address, then
// « Supprimer définitivement » (the kit's red confirm, disabled while the
// field is empty) or « Annuler ». The request and every answer live in
// delete-account-client.ts; a refusal keeps the confirm open, its sentence
// in an alert and the focus back on the field (a 5xx / network error says
// the deletion could not be confirmed, never that nothing was deleted). On success: a FULL
// navigation to the vox home (the session is gone).
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { AuthNotice } from "./AuthPanel";
import { Button } from "./Button";
import { deleteConfirmDisabled, runDeleteAccount, type DeleteAccountError } from "./delete-account-client";
import { Field, Input } from "./Field";
import type { VoxLocale } from "./locales";

export const DELETE_FIELD_ID = "vx-delete-email";

/** The confirm itself, stateless (the unit suite renders it in each state). */
export function DeleteAccountConfirm({
  typed,
  error,
  pending,
  onTyped,
  onSubmit,
  onCancel,
}: {
  typed: string;
  error: DeleteAccountError | null;
  pending: boolean;
  onTyped: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("Vox.account.settings.delete");
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!deleteConfirmDisabled(typed, pending)) onSubmit();
  };
  return (
    <form className="vx-acct-form vx-acct-settings__delete" onSubmit={submit} noValidate data-delete-confirm>
      <p className="vx-note" data-delete-what>
        {t("what")}
      </p>
      <p className="vx-note" data-delete-trial>
        {t("trial")}
      </p>
      {error ? (
        <AuthNotice tone="error" id={`${DELETE_FIELD_ID}-alert`}>
          <span data-delete-error={error}>{t(`errors.${error}`)}</span>
        </AuthNotice>
      ) : null}
      <Field id={DELETE_FIELD_ID} label={t("field")}>
        <Input
          name="confirmEmail"
          type="email"
          dir="ltr"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => onTyped(e.currentTarget.value)}
          required
        />
      </Field>
      <div className="vx-acct-settings__actions">
        <Button type="submit" variant="danger" size="sm" disabled={deleteConfirmDisabled(typed, pending)} aria-busy={pending || undefined}>
          {pending ? t("pending") : t("confirm")}
        </Button>
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={pending}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

export function DeleteAccountSection({ locale }: { locale: VoxLocale }) {
  const t = useTranslations("Vox.account.settings.delete");
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<DeleteAccountError | null>(null);
  const [pending, setPending] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const reopened = useRef(false);

  // Opening, and every refusal, puts the focus on the field.
  useEffect(() => {
    if (open && !pending) document.getElementById(DELETE_FIELD_ID)?.focus();
  }, [open, pending, error]);
  // « Annuler » gives the focus back to the trigger.
  useEffect(() => {
    if (!open && reopened.current) trigger.current?.focus();
  }, [open]);

  const cancel = () => {
    reopened.current = true;
    setOpen(false);
    setTyped("");
    setError(null);
  };

  const submit = async () => {
    setPending(true);
    setError(null);
    const outcome = await runDeleteAccount(typed, locale, {
      fetch: (u, i) => fetch(u, i),
      navigate: (href) => window.location.assign(href),
    });
    if (outcome === "ok") return; // leaving: keep the button busy
    setError(outcome);
    setPending(false);
  };

  if (!open) {
    return (
      <button ref={trigger} type="button" className="vx-acct-textaction vx-acct-textaction--danger" onClick={() => setOpen(true)} data-delete-open>
        {t("button")}
      </button>
    );
  }
  return (
    <DeleteAccountConfirm
      typed={typed}
      error={error}
      pending={pending}
      onTyped={setTyped}
      onSubmit={() => void submit()}
      onCancel={cancel}
    />
  );
}
