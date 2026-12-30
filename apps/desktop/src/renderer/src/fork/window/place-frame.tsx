// The place behind the whole window: an element under the frame for the scene to
// be drawn in, and the frame wearing the phase the chat in front is in. How it
// then looks is `place.css`.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useCurrentWorkspace } from "@multica/core/paths";
import { usePlaceStore, type PlacePhase } from "@multica/core/window";
import { cn } from "@multica/ui/lib/utils";
import { usePlaceLight } from "@multica/views/window";

/** The last pane starts 240 ms late and takes 260 ms to be uncovered. */
const UNCOVER_MS = 500;

/** The phase the frame shows: the chat is done landing before the panes are. */
function useShownPhase(framed: boolean): PlacePhase {
  const phase = usePlaceStore((state) => state.phase);
  const [landing, setLanding] = useState(false);
  if (phase === "landing" && !landing) setLanding(true);
  else if ((phase === "first" || phase === "leaving") && landing) setLanding(false);
  useEffect(() => {
    if (!landing) return;
    const timer = setTimeout(() => setLanding(false), UNCOVER_MS);
    return () => clearTimeout(timer);
  }, [landing]);
  if (!framed) return "off";
  return phase === "off" && landing ? "landing" : phase;
}

function Light({ wsId, root }: { wsId: string; root: RefObject<HTMLDivElement | null> }) {
  const color = usePlaceLight(wsId);
  useLayoutEffect(() => {
    const node = root.current;
    node?.style.setProperty("--place-light", color);
    return () => void node?.style.removeProperty("--place-light");
  }, [color, root]);
  return null;
}

function WorkspaceLight({ root }: { root: RefObject<HTMLDivElement | null> }) {
  const wsId = useCurrentWorkspace()?.id;
  return wsId ? <Light wsId={wsId} root={root} /> : null;
}

export function PlaceFrame({ framed, children }: { framed: boolean; children: ReactNode }) {
  const setHost = usePlaceStore((state) => state.setHost);
  const place = useShownPhase(framed);
  const on = place !== "off";
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} data-place={on ? place : undefined} className={cn("flex h-screen", on && "first-place relative isolate")}>
      {framed ? <div ref={setHost} data-slot="place-host" /> : null}
      {on ? (
        <>
          <div aria-hidden data-slot="place-ground" />
          <div aria-hidden data-slot="place-veil" />
          <WorkspaceLight root={root} />
        </>
      ) : null}
      {children}
    </div>
  );
}
