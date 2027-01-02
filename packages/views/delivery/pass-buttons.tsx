"use client";

/** The doors to passing a task on and to asking back, absent where neither can be done. */

import { isDossier } from "@multica/core/dossier";
import type { Issue } from "@multica/core/types";
import { MessageCircle, Send } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import type { MenuPrimitives } from "../common/menu-primitives";
import { useT } from "../i18n";
import { openAskBack, openPassTask } from "./open";
import { usePassing } from "./use-passing";

type ButtonLook = Pick<React.ComponentProps<typeof Button>, "size" | "variant" | "className">;

/** What passing the task on is called where it stands, and whether it is offered. A dossier is decided on even where no other studio can take it: it can go back, aside or be dropped. */
export function usePassOffer(issue: Issue) {
  const { t } = useT("delivery");
  const { t: tDossier } = useT("dossier");
  const { canPass, canAskBack, guest, next } = usePassing(issue);
  const dossier = isDossier(issue.description) && !guest;
  const label = next
    ? dossier
      ? tDossier(($) => $.pass.go_to, { studio: next.name })
      : t(($) => $.pass.send, { studio: next.name })
    : dossier
      ? tDossier(($) => $.pass.open_dialog)
      : t(($) => $.pass.open_dialog);
  return { dossier, offered: canPass || dossier, canAskBack, label };
}

export function PassTaskButton({ issue, ...look }: { issue: Issue } & ButtonLook) {
  const { offered, label } = usePassOffer(issue);
  if (!offered) return null;
  return (
    <Button size="sm" variant="outline" {...look} onClick={() => openPassTask(issue.id)}>
      <Send />
      {label}
    </Button>
  );
}

export function AskBackButton({ issue, ...look }: { issue: Issue } & ButtonLook) {
  const { t } = useT("delivery");
  if (!usePassing(issue).canAskBack) return null;
  return (
    <Button size="sm" variant="outline" {...look} onClick={() => openAskBack(issue.id)}>
      <MessageCircle />
      {t(($) => $.ask.open_dialog)}
    </Button>
  );
}

export function PassMenuItems({
  issue,
  primitives: P,
  pass = true,
}: {
  issue: Issue;
  primitives: MenuPrimitives;
  /** Off where a button beside the menu passes it on. */
  pass?: boolean;
}) {
  const { t } = useT("delivery");
  const { offered, label, canAskBack } = usePassOffer(issue);
  return (
    <>
      {pass && offered && (
        <P.Item onClick={() => openPassTask(issue.id)}>
          <Send className="h-3.5 w-3.5" />
          {label}
        </P.Item>
      )}
      {canAskBack && (
        <P.Item onClick={() => openAskBack(issue.id)}>
          <MessageCircle className="h-3.5 w-3.5" />
          {t(($) => $.ask.open_dialog)}
        </P.Item>
      )}
    </>
  );
}
