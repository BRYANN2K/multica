"use client";

import { useRef, type ReactNode } from "react";
import { useScrollFade } from "@multica/ui/hooks/use-scroll-fade";
import { cn } from "@multica/ui/lib/utils";
import { CHAT_COLUMN, CHAT_GUTTER } from "../../../chat/components/chat-column";

/** The page over the box, on the same column as the chat's. */
export function PilotScroll({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Text going under the box fades out; at the end there is room to read the last line.
  const fade = useScrollFade(ref, 32);
  return (
    <div ref={ref} style={fade} className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn(CHAT_GUTTER, "pt-6 pb-10")}>
        <div className={cn(CHAT_COLUMN, "flex flex-col gap-6")}>{children}</div>
      </div>
    </div>
  );
}
