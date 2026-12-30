import type { ReactNode } from "react";

export const CELL = "px-3 py-1.5 text-right tabular-nums whitespace-nowrap";
export const HEAD = "px-3 py-2 text-right align-bottom font-normal text-muted-foreground";

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div>
        <h2 className="text-body font-medium">{title}</h2>
        {hint ? <p className="text-label text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}
