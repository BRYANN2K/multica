// The surface a page is drawn on. A page with a size of its own is shrunk to
// fit: Chrome only draws the part of it that is in view, so one that sticks out
// of the tab could not be captured whole.

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";
import type { ForkBrowserPointer, ForkBrowserSize, ForkDriver } from "@shared/fork-workbench";

const MARGIN = 16;

/** How much a page has to shrink to be seen whole. It never grows. */
export function fitScale(size: ForkBrowserSize, room: { width: number; height: number }): number {
  if (!size || !room.width || !room.height) return 1;
  return Math.min(1, (room.width - 2 * MARGIN) / size[0], (room.height - 2 * MARGIN) / size[1]);
}

export function PageStage({
  size,
  driver,
  pointer,
  children,
}: {
  size: ForkBrowserSize;
  driver: ForkDriver | null;
  pointer: ForkBrowserPointer | null;
  children: ReactNode;
}) {
  const { t } = useT("workbench");
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => setRoom({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const scale = fitScale(size, room);

  return (
    <div ref={stage} className={cn("absolute inset-0 grid place-items-center overflow-hidden", size && "bg-muted/40")}>
      <div
        className={cn("relative", size && "overflow-hidden rounded-lg bg-white shadow-surface ring-1 ring-border")}
        style={size ? { width: size[0] * scale, height: size[1] * scale } : { width: "100%", height: "100%" }}
      >
        <div
          className="flex origin-top-left"
          style={size ? { width: size[0], height: size[1], transform: `scale(${scale})` } : { width: "100%", height: "100%" }}
        >
          {children}
        </div>
        {driver && !driver.held ? <AgentAtWork name={driver.name} pointer={pointer} scale={scale} /> : null}
      </div>
      {size && scale < 1 ? (
        <span className="absolute right-2 bottom-2 rounded-md bg-surface-raised px-2 py-1 text-caption text-muted-foreground tabular-nums shadow-surface">
          {t(($) => $.browser.scaled, { size: `${size[0]} × ${size[1]}`, percent: Math.round(scale * 100) })}
        </span>
      ) : null}
    </div>
  );
}

/** Shows the agent's hand, and keeps the person's from getting in its way. */
function AgentAtWork({ name, pointer, scale }: { name: string; pointer: ForkBrowserPointer | null; scale: number }) {
  const { t } = useT("workbench");
  return (
    <div
      className="absolute inset-0 cursor-not-allowed ring-2 ring-brand ring-inset"
      title={t(($) => $.browser.in_use, { agent: name })}
    >
      {pointer ? (
        <div
          aria-hidden
          data-agent-pointer
          className="pointer-events-none absolute top-0 left-0 transition-transform duration-(--duration-ui-fast) ease-(--ease-ui-out) motion-reduce:transition-none"
          style={{ transform: `translate(${pointer.x * scale}px, ${pointer.y * scale}px)` }}
        >
          <svg width="18" height="18" viewBox="0 0 18 18" className={cn("text-brand", pointer.pressed && "scale-90")}>
            <path d="M1 1l5.5 15 2.6-6.4L15.5 7z" fill="currentColor" stroke="white" strokeWidth="1.5" strokeLinejoin="round" />
          </svg>
          <span className="absolute top-4 left-3 rounded-md bg-brand px-1.5 py-0.5 text-caption whitespace-nowrap text-brand-foreground">
            {name}
          </span>
        </div>
      ) : null}
    </div>
  );
}
