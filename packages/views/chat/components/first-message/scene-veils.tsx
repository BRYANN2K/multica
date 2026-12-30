import type { CSSProperties } from "react";
import { cn } from "@multica/ui/lib/utils";

/** A column of the frame narrower than this is only its margin. */
const LIST = 64;

/**
 * Over the place, when it fills the window: what keeps the words of the frame
 * readable, above and below, and under the lists once they are open.
 */
export function SceneVeils({ left, right, leaving }: { left: number; right: number; leaving: boolean }) {
  const sides = [
    ["left", left],
    ["right", right],
  ] as const;
  return (
    <div data-slot="first-veils" className="absolute inset-0">
      <div data-veil="edges" className="absolute inset-0" />
      {sides.map(([side, width]) => (
        <div
          key={side}
          data-veil={side}
          style={{ "--side": `${width}px` } as CSSProperties}
          className={cn(
            "absolute inset-y-0 transition-opacity duration-200 ease-ui-out motion-reduce:transition-none",
            side === "left" ? "left-0" : "right-0",
            (width < LIST || leaving) && "opacity-0",
          )}
        />
      ))}
    </div>
  );
}
