"use client";

/** The doors to passing a task on and to asking back, absent where neither can be done. */

import { isDossier } from "@multica/core/dossier";
import type { Issue } from "@multica/core/types";
import { ArrowRight, MessageCircle } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import type { MenuPrimitives } from "../common/menu-primitives";
import { useT } from "../i18n";
import { openAskBack, openPassTask } from "./open";
import { usePassing } from "./use-passing";

type ButtonLook = Pick<React.ComponentProps<typeof Button>, "size" | "variant" | "className">;

/** A dossier is decided on even where no other studio can take it: it can go back, aside or be dropped. */
function useDecision(issue: Issue) {
  const { canPass, canAskBack, guest, next } = usePassing(issue);
  const dossier = isDossier(issue.description) && !guest;
  return { dossier, offered: canPass || dossier, canAskBack, next };
}

export function PassTaskButton({ issue, ...look }: { issue: Issue } & ButtonLook) {
  const { t } = useT("delivery");
  const { t: tDossier } = useT("dossier");
  const { dossier, offered, next } = useDecision(issue);
  if (!offered) return null;
  return (
    <Button size="sm" variant="outline" {...look} onClick={() => openPassTask(issue.id)}>
      <ArrowRight />
      {next
        ? dossier
          ? tDossier(($) => $.pass.go_to, { studio: next.name })
          : t(($) => $.pass.send, { studio: next.name })
        : dossier
          ? tDossier(($) => $.pass.open_dialog)
          : t(($) => $.pass.open_dialog)}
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

export function PassMenuItems({ issue, primitives: P }: { issue: Issue; primitives: MenuPrimitives }) {
  const { t } = useT("delivery");
  const { t: tDossier } = useT("dossier");
  const { dossier, offered, canAskBack } = useDecision(issue);
  return (
    <>
      {offered && (
        <P.Item onClick={() => openPassTask(issue.id)}>
          <ArrowRight className="h-3.5 w-3.5" />
          {dossier ? tDossier(($) => $.pass.open_dialog) : t(($) => $.pass.open_dialog)}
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
