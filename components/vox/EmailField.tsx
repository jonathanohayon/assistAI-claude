"use client";

// The e-mail field of the sign-in, sign-up, code and forgotten-password forms. The browser still checks the format before
// the form is sent; the sentence is ours, in the page's language, under the field, and the keyboard goes to the field.
import { useTranslations } from "next-intl";
import { useEffect, useState, type InputHTMLAttributes } from "react";

import { Field, Input } from "./Field";

export function EmailField({ id, onChange, ...rest }: { id: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "type" | "name" | "autoComplete" | "required" | "onInvalid">) {
  const t = useTranslations("Vox");
  /** A new object per refusal: the same one twice moves the keyboard twice. */
  const [refused, setRefused] = useState<object | null>(null);
  useEffect(() => {
    if (!refused) return;
    // After the browser's own move: with another field empty too, it goes to that one. This field comes first in each form.
    const later = setTimeout(() => document.getElementById(id)?.focus(), 0);
    return () => clearTimeout(later);
  }, [refused, id]);
  return (
    <Field id={id} label={t("auth.fields.email")} error={refused ? t("auth.fields.emailInvalid") : undefined}>
      <Input
        {...rest}
        name="email"
        type="email"
        autoComplete="email"
        required
        onInvalid={(e) => {
          e.preventDefault();
          setRefused({});
        }}
        onChange={(e) => {
          setRefused(null);
          onChange?.(e);
        }}
      />
    </Field>
  );
}
