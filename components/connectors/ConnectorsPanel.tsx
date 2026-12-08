"use client";

// The connectors list on the live Connect page (C1b). The server sends the
// page (lib/connectors/mount.ts, the same reader as GET
// /api/dashboard/connectors); this file DRAWS the list and the actions that
// have a real route today, and ONLY those. Their state, rules and requests
// are the headless hook's (./use-connectors.ts; requests:
// ./connector-actions.ts), so another site can draw its own markup over them:
//   the legacy (derived) card
//     switch   → PUT /api/dashboard/tools { tools: { clientAgent: { enabled } } },
//                the brick's own save request (clientAgentSwitchRequest).
//                Switched ON, then GET /api/dashboard/connectors: the card
//                shows the SERVER's state (B7: it may be setup_incomplete),
//                the switched state only while that read runs or when it
//                fails. Switched OFF: the switched "Éteint" card, no read. When
//                that save switched it on without a secret, the server returns
//                the generated one ONCE (#437): the editor opens and shows it
//                in the brick's own one-time box (#439), memory only;
//     Tester   → POST /api/dashboard/tools/client-agent/test, the brick's
//                test route, on the stored address and secret;
//     Modifier → opens today's "Votre agent IA" editor (ClientAgentBrick)
//                in place, under the list.
//   the empty card's "Commencer" → the same editor (VP, 24/11: until the
//     wizard exists, the first agent is connected there; once saved, the
//     setting comes back as the derived card).
//   a real connector card (none can exist yet): its actions have no route,
//     so they are disabled with one plain line (ConnectorsList.actionsSoon).
//   "+ Ajouter un agent": the wizard (C2) does not exist: drawn disabled
//     with "Les nouveaux agents se connectent sur Vox Tamara." (addSoon).
// ?asUserId on EVERY request in the admin tenant view. The door's deep link
// (/dashboard/agent#client-agent, the editor's anchor) opens the editor.

import { useTranslations } from "next-intl";

import { ClientAgentBrick } from "@/components/bricks/client-agent/ClientAgentBrick";
import { FOCUS } from "@/components/bricks/controls";
import { ConnectorsList, type CardActions } from "@/components/connectors/ConnectorsList";
import { useConnectors, type ConnectorsNote as Note } from "@/components/connectors/use-connectors";
import type { AddCheckout, ConnectorBasePrice, ConnectorCardView, ConnectorExtraPrice } from "@/lib/connectors/list-view";
import type { ConnectorsPageView } from "@/lib/connectors/types";

// The rules and the requests live in the headless hook (./use-connectors.ts);
// re-exported here for the callers and tests that import them from the panel.
export { cardActionsMode, EDITOR_HASH, LEGACY_ID, switchLegacyCard, withLegacyEnabled } from "@/components/connectors/use-connectors";

export type ConnectorsPanelProps = {
  page: ConnectorsPageView;
  extraPrice: ConnectorExtraPrice | null;
  basePrice: ConnectorBasePrice | null;
  /** Admin tenant view: every request carries ?asUserId. */
  asUserId?: string | null;
  /** The server's "now" for the relative dates (same text on the server and in the browser). */
  now?: string;
  /** Tests and captures: start with the editor open. */
  initialEditorOpen?: boolean;
  /** Admin tenant view only (set by its server page): show the admin-written number label. */
  showAdminLabel?: boolean;
  /** The plan checkout state for this account + the support link (server page); absent = open. */
  checkout?: AddCheckout;
};

const CLOSE = `inline-flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-sm font-semibold text-[#0e7490] underline-offset-2 hover:underline ${FOCUS}`;

export function ConnectorsPanel({ page: initial, extraPrice, basePrice, asUserId = null, now, initialEditorOpen = false, showAdminLabel = false, checkout }: ConnectorsPanelProps) {
  const t = useTranslations("ConnectorsList");
  const tAgent = useTranslations("ToolsBrick.agent");
  const tTools = useTranslations("ToolsBrick");
  const { page, busy, note, editorOpen, editorKey, handoff, editorRef, cardMode, toggle, test, edit, openEditor, closeEditor, onSaved } = useConnectors({
    page: initial,
    asUserId,
    initialEditorOpen,
  });

  const noteNode = (n: Note | null) => {
    if (!n) return undefined;
    if (n.kind === "switch") {
      return (
        <span className="font-semibold text-[#b91c1c]">{n.refused === "disabled" ? tAgent("refused.disabled") : tTools("saveError")}</span>
      );
    }
    if (n.words === "running") return <span className="text-[#475569]">{tAgent("testing")}</span>;
    const w = n.words;
    return (
      <span className={w.key === "ok" ? "font-semibold text-[#047857]" : "text-[#92400e]"}>
        {w.key === "ok" ? tAgent("test.ok", { ms: w.ms }) : tAgent(`test.${w.key}`)}
      </span>
    );
  };

  const actionsFor = (card: ConnectorCardView): CardActions => {
    const mode = cardMode(card);
    if (mode === "soon") return { mode };
    return { mode, busy, note: noteNode(note) };
  };

  return (
    <div className="space-y-5" data-connectors-panel>
      <ConnectorsList
        page={page}
        extraPrice={extraPrice}
        basePrice={basePrice}
        now={now}
        actionsFor={actionsFor}
        addSoon
        showAdminLabel={showAdminLabel}
        checkout={checkout}
        onToggle={(id, v) => void toggle(id, v)}
        onTest={(id) => void test(id)}
        onEdit={edit}
        onAdd={openEditor}
      />
      {editorOpen && (
        <div ref={editorRef} className="scroll-mt-24 space-y-2" data-connector-editor>
          <div className="flex justify-end">
            <button type="button" className={CLOSE} onClick={closeEditor} data-editor-close>
              {t("closeEditor")}
            </button>
          </div>
          <ClientAgentBrick key={editorKey} asUserId={asUserId} onSaved={onSaved} initialGenerated={handoff} />
        </div>
      )}
    </div>
  );
}
