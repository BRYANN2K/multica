import type { ReactNode } from "react";
import type { IconComponent } from "@multica/ui/icons";

/** Centered text for a view with nothing to draw. */
export function Message({
  icon: Icon,
  title,
  children,
  action,
}: {
  icon?: IconComponent;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-40 flex-1 flex-col items-center justify-center gap-1.5 p-6 text-center">
      {Icon ? <Icon className="mb-1 size-5 text-faint-foreground" /> : null}
      <p className="text-label font-medium">{title}</p>
      {children ? <p className="max-w-md text-caption text-muted-foreground">{children}</p> : null}
      {action ? <div className="mt-2 flex gap-2">{action}</div> : null}
    </div>
  );
}
