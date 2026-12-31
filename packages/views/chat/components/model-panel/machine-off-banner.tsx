import { Button } from "@multica/ui/components/ui/button";
import { WifiOff } from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../../i18n";
import { CHAT_COLUMN, CHAT_GUTTER } from "../chat-column";

/** Above the box: the chosen machine is off, what that does, and the way out. */
export function MachineOffBanner({ machine, onRevert }: { machine: string; onRevert: () => void }) {
  const { t } = useT("chat");
  return (
    <div className={cn(CHAT_GUTTER, "mb-2")}>
      <div role="status" className={cn(CHAT_COLUMN, "flex flex-wrap items-center gap-2 rounded-lg bg-warning-soft px-3 py-2 text-caption text-foreground ring-1 ring-warning/25")}>
        <WifiOff aria-hidden className="size-3.5 shrink-0 text-warning" />
        <span className="min-w-0 flex-1 leading-snug">{t(($) => $.model_menu.machine_off, { machine })}</span>
        <Button type="button" variant="outline" size="sm" onClick={onRevert}>
          {t(($) => $.model_menu.revert)}
        </Button>
      </div>
    </div>
  );
}
