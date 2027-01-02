"use client";

import type { ReactNode } from "react";

export function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-h-5 items-center gap-2">
        <h3 className="text-label font-semibold">{title}</h3>
        {note != null && <div className="text-caption text-muted-foreground">{note}</div>}
      </div>
      {children}
    </section>
  );
}
