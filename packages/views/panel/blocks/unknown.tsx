"use client";

import { Info } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { BlockFrame, type BlockProps } from "./frame";

export function UnknownBlock({ block }: BlockProps) {
  const { t } = useT("panel");
  return (
    <BlockFrame block={block} title={t(($) => $.unknown.title)} icon={Info}>
      <p className="text-caption break-words text-muted-foreground">{t(($) => $.unknown.text, { type: block.type })}</p>
    </BlockFrame>
  );
}
