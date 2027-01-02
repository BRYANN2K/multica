// The place behind the whole window: an element under the frame for it to be
// drawn in, the order of the mode in front, the real events that move it, and
// the phase the chat in front is in. How the frame then looks is `place.css`.

import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { useCurrentWorkspace } from "@multica/core/paths";
import { setPlaceOrder, usePlaceStore, type PlaceOrder, type PlacePhase, type WindowMode } from "@multica/core/window";
import { cn } from "@multica/ui/lib/utils";
import { PlaceBeats, WindowPlace } from "@multica/views/common/place";
import { floorOfRank, StudioBeats } from "@multica/views/window/studio";
import { useActiveTabUrl } from "@/stores/tab-store";
import { modeOfUrl } from "./model";
import { useStudio } from "./studio";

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
function ModeOrder({ floor }: { floor?: PlaceOrder | null }) {
  const url = useActiveTabUrl();
  const mode = url ? modeOfUrl(url) : null;
  const order = floor ?? (mode ? ORDERS[mode] : null);
  useEffect(() => {
    if (order) setPlaceOrder(order);
  }, [order]);
  return null;
}

/** In the Studio frame, a studio in front has the floor of its rank. */
function Studios({ wsId }: { wsId: string }) {
  const { shown, lit } = useStudio(wsId);
  const rank = typeof lit === "object" && lit ? shown!.studios.findIndex((studio) => studio.key === lit.studio) : -1;
  return (
    <>
      <ModeOrder floor={rank < 0 ? null : floorOfRank(rank)} />
      {shown && <StudioBeats wsId={wsId} projectId={shown.projectId} />}
    </>
  );
}

/**
 * The color of the studio in front, said on the document for every page, dialog
 * and menu: without one the frame keeps its own accent (`place.css`).
 */
function StudioAccent({ wsId }: { wsId: string }) {
  const { shown, lit } = useStudio(wsId);
  const color = typeof lit === "object" && lit ? shown?.studios.find((studio) => studio.key === lit.studio)?.color : undefined;
  useLayoutEffect(() => {
    if (!color) return;
    const { style } = document.documentElement;
    style.setProperty("--studio-accent", color);
    return () => void style.removeProperty("--studio-accent");
  }, [color]);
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

function Beats({ studio }: { studio: boolean }) {
  const wsId = useCurrentWorkspace()?.id;
  return (
    <>
      {studio && wsId ? <Studios wsId={wsId} /> : <ModeOrder />}
      {wsId ? <PlaceBeats wsId={wsId} /> : null}
    </>
  );
}

export function PlaceFrame({ framed, studio = false, children }: { framed: boolean; studio?: boolean; children: ReactNode }) {
  const setHost = usePlaceStore((state) => state.setHost);
  const wsId = useCurrentWorkspace()?.id;
  const background = useChatLookStore((state) => state.firstScene);
  const place = useShownPhase(framed);
  const on = place !== "off";
  const matter = framed && background;
  // On the document, so that what opens over the frame has its colors too.
  useLayoutEffect(() => {
    if (!studio) return;
    const root = document.documentElement;
    root.setAttribute("data-window-frame", "studio");
    return () => root.removeAttribute("data-window-frame");
  }, [studio]);
  return (
    <div
      data-place-root=""
      data-frame={studio ? "studio" : undefined}
      data-place={on ? place : undefined}
      data-place-matter={matter ? "" : undefined}
      className={cn("flex h-screen", (on || matter) && "relative isolate")}
    >
      {framed ? (
        <div ref={setHost} data-slot="place-host">
          <WindowPlace whole={studio} />
        </div>
      ) : null}
      {studio && wsId ? <StudioAccent wsId={wsId} /> : null}
      {matter ? (
        <>
          <div aria-hidden data-slot="place-ground" />
          <Beats studio={studio} />
        </>
      ) : null}
      {children}
    </div>
  );
}
