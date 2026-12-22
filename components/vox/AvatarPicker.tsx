"use client";

// « Choisir un avatar »: the kit's Dialog over ONE native radio group (the
// 20 pictures, then « Sans avatar »), so the arrow keys, Escape and the focus
// going back to the button are the browser's. A choice is applied with
// « Choisir » and saved by the page's ONE save bar; Escape / « Annuler »
// changes nothing. The pictures are rendered, so loaded, only while open.
import { useEffect, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";

import { CONNECTOR_AVATARS, connectorAvatarPath } from "@/lib/connectors/avatars";

import { AgentAvatar } from "./AgentAvatar";
import { Button } from "./Button";
import { Dialog } from "./Dialog";

function Choices({ group, name, value, onPick }: { group: RefObject<HTMLDivElement | null>; name: string; value: string | null; onPick: (v: string | null) => void }) {
  const t = useTranslations("Vox.account.agent.avatar");
  return (
    <div ref={group} role="radiogroup" aria-label={t("choose")} data-avatar-group="">
      <div className="vx-avatars">
        {CONNECTOR_AVATARS.map((id) => (
          <label key={id} className="vx-avatars__item">
            <input type="radio" name="vx-avatar" value={id} checked={value === id} onChange={() => onPick(id)} />
            <img src={connectorAvatarPath(id)} width={256} height={256} alt={t("alt", { n: Number(id) })} decoding="async" />
          </label>
        ))}
      </div>
      <label className="vx-avatars__none">
        <input type="radio" name="vx-avatar" value="" checked={value === null} onChange={() => onPick(null)} />
        <AgentAvatar avatar={null} name={name} alt={() => ""} size="row" />
        <span>{t("none")}</span>
      </label>
    </div>
  );
}

export function AvatarPicker({ open, name, value, onChoose, onClose }: { open: boolean; name: string; value: string | null; onChoose: (v: string | null) => void; onClose: () => void }) {
  const t = useTranslations("Vox.account.agent");
  // undefined = nothing picked in this opening yet (the page's value is the checked one).
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const current = picked === undefined ? value : picked;
  const group = useRef<HTMLDivElement>(null);
  // Focus starts on the checked choice, not on the close button. HERE, not in Choices: a child's effect
  // runs before Dialog's showModal(), when nothing in the dialog can take the focus yet.
  useEffect(() => {
    if (open) group.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
  }, [open]);
  const close = () => {
    setPicked(undefined);
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={close}
      title={t("avatar.choose")}
      actions={
        <>
          <Button variant="secondary" onClick={close}>
            {t("cancel")}
          </Button>
          <Button
            onClick={() => {
              onChoose(current);
              close();
            }}
            data-avatar-apply=""
          >
            {t("avatar.apply")}
          </Button>
        </>
      }
    >
      {open ? <Choices group={group} name={name} value={current} onPick={setPicked} /> : null}
    </Dialog>
  );
}
