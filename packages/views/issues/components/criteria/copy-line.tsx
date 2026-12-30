"use client";

import { useEffect, useState } from "react";
import { CopyCheckIcon } from "@multica/ui/components/common/copy-check-icon";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { copyText } from "@multica/ui/lib/clipboard";
import { useT } from "../../../i18n";

const SHOWN_MS = 1500;

export function CopyLine({ text }: { text: string }) {
  const { t } = useT("plan");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <IconButton size="icon-xs" label={t(($) => $.proof.copy)} onClick={() => void copyText(text).then((ok) => ok && setCopied(true))}>
      <CopyCheckIcon copied={copied} className="size-3.5" />
    </IconButton>
  );
}
