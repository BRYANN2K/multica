// The place behind the whole window: an element under the frame for it to be
// drawn in, the order of the mode in front, the real events that move it, and
// the phase the chat in front is in. How the frame then looks is `place.css`.

import { useEffect, useState, type ReactNode } from "react";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { useCurrentWorkspace } from "@multica/core/paths";
import { setPlaceOrder, usePlaceStore, type PlaceOrder, type PlacePhase, type WindowMode } from "@multica/core/window";
import { cn } from "@multica/ui/lib/utils";
import { PlaceBeats, WindowPlace } from "@multica/views/common/place";
import { useActiveTabUrl } from "@/stores/tab-store";
import { modeOfUrl } from "./model";

/** The frame comes back 360 ms into the landing, over 260 ms. */
const LANDING_KEPT_MS = 640;

const ORDERS: Record<WindowMode, PlaceOrder> = {
  home: "home",
  pilot: "pilot",
  tasks: "tasks",
  talk: "chat",
  review: "review",
};

/** The floor is laid for the mode in front; a tool or a setting leaves it be. */
function ModeOrder() {
  const url = useActiveTabUrl();
  const mode = url ? modeOfUrl(url) : null;
  useEffect(() => {
    if (mode) setPlaceOrder(ORDERS[mode]);
  }, [mode]);
  return null;
}

/** The phase the frame shows: the chat is done landing before the frame is. */
function useShownPhase(framed: boolean): PlacePhase {
  const phase = usePlaceStore((state) => state.phase);
  const [landing, setLanding] = useState(false);
  if (phase === "landing" && !landing) setLanding(true);
  else if ((phase === "first" || phase === "leaving") && landing) setLanding(false);
  useEffect(() => {
    if (!landing) return;
    const timer = setTimeout(() => setLanding(false), LANDING_KEPT_MS);
    return () => clearTimeout(timer);
  }, [landing]);
  if (!framed) return "off";
  return phase === "off" && landing ? "landing" : phase;
}

function Beats() {
  const wsId = useCurrentWorkspace()?.id;
  return wsId ? <PlaceBeats wsId={wsId} /> : null;
}

export function PlaceFrame({ framed, children }: { framed: boolean; children: ReactNode }) {
  const setHost = usePlaceStore((state) => state.setHost);
  const background = useChatLookStore((state) => state.firstScene);
  const place = useShownPhase(framed);
  const on = place !== "off";
  const matter = framed && background;
  return (
    <div
      data-place-root=""
      data-place={on ? place : undefined}
      data-place-matter={matter ? "" : undefined}
      className={cn("flex h-screen", (on || matter) && "relative isolate")}
    >
      {framed ? (
        <div ref={setHost} data-slot="place-host">
          <WindowPlace />
        </div>
      ) : null}
      {matter ? (
        <>
          <div aria-hidden data-slot="place-ground" />
          <ModeOrder />
          <Beats />
        </>
      ) : null}
      {children}
    </div>
  );
}
