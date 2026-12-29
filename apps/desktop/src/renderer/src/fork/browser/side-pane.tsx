import type { ReactNode } from "react";
import { X } from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useT } from "@multica/views/i18n";

/** Column beside the page, for its notes or its logs. */
export function SidePane({ title, tools, onClose, children }: {
  title: ReactNode;
  tools?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useT("workbench");
  return (
    <aside className="flex w-96 max-w-[50%] shrink-0 flex-col border-l">
      <div className="flex h-9 shrink-0 items-center gap-1 border-b pr-1.5 pl-3">
        <div className="mr-auto text-label font-medium">{title}</div>
        {tools}
        <IconButton size="icon-xs" label={t(($) => $.common.close)} onClick={onClose}>
          <X />
        </IconButton>
      </div>
      {children}
    </aside>
  );
}
