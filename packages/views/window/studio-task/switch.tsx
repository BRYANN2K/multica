"use client";

import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "../../i18n";

/** A studio has two faces: the task in hand, and the map of its workflow. */
export function TaskMapSwitch({ mode, onMode }: { mode: "task" | "map"; onMode: (mode: "task" | "map") => void }) {
  const { t } = useT("window");
  return (
    <div role="group" aria-label={t(($) => $.task.view_switch)} className="flex shrink-0 items-center gap-0.5 rounded-lg bg-muted p-0.5">
      {(["task", "map"] as const).map((value) => (
        <Button
          key={value}
          variant="ghost"
          size="xs"
          aria-pressed={mode === value}
          onClick={() => mode !== value && onMode(value)}
          className={cn("h-6 px-2.5 text-muted-foreground", mode === value && "bg-background text-foreground hover:bg-background dark:bg-accent dark:hover:bg-accent")}
        >
          {t(($) => $.task[value])}
        </Button>
      ))}
    </div>
  );
}
