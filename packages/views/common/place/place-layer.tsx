"use client";

import { useEffect, useRef } from "react";
import { useReducedMotion } from "@multica/core/appearance";
import { useChatLookStore } from "@multica/core/chat/look-store";
import { onPlaceBeat, onPlaceDive, skipPlaceDive, usePlaceSettings, usePlaceStore, PLACE_SPEED, type PlaceHome, type PlaceOrder } from "@multica/core/window";
import { cn } from "@multica/ui/lib/utils";
import { mountPlace, type Place, type PlaceInput } from "./engine";

/** The pane the window's place shows in, and what is read over it. */
const PANE = '[data-slot="main-canvas"]';

/**
 * One canvas and what it draws. `framed`: behind the whole window, clipped to
 * its pane until a message is sent through it. `whole`: that pane is the window
 * itself, top bar included. Otherwise it fills its parent.
 */
function Surface({
  framed,
  whole = false,
  order,
  shrine,
  home,
  className,
}: {
  framed: boolean;
  whole?: boolean;
  order: PlaceOrder;
  shrine: boolean;
  home: PlaceHome | null;
  className?: string;
}) {
  const strength = usePlaceSettings((state) => state.strength);
  const speed = usePlaceSettings((state) => state.speed);
  const still = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const place = useRef<Place | null>(null);
  const input: PlaceInput = { order, shrine, home, strength: strength / 100, speed: speed / PLACE_SPEED.initial };
  const latest = useRef(input);

  useEffect(() => {
    latest.current = input;
    place.current?.update(input);
  });

  useEffect(() => onPlaceBeat((beat) => place.current?.beat(beat)), []);
  useEffect(() => onPlaceDive((go) => place.current?.dive(go)), []);

  useEffect(() => {
    const element = ref.current!;
    const pane = () => {
      const root = element.closest("[data-place-root]");
      return (whole ? root : root?.querySelector(PANE)) ?? null;
    };
    // In a task of its own: a cold GPU takes its time, and it must not lengthen
    // the one that shows the message box.
    const next = setTimeout(() => {
      place.current = mountPlace(element, latest.current, {
        page: framed ? pane : undefined,
        read: framed ? pane : () => element.parentElement,
        self: element,
        still,
        onLive: (live) => usePlaceStore.getState().setLive(live),
        onSlow: () => {
          usePlaceStore.setState({ lagged: true });
          skipPlaceDive();
        },
      });
    });
    return () => {
      clearTimeout(next);
      place.current?.dispose();
      place.current = null;
    };
  }, [framed, whole, still]);

  return (
    <div
      ref={ref}
      aria-hidden
      data-slot={framed ? "place-lens" : "first-scene"}
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
    />
  );
}

/** The place behind the whole full window: every mode, and the home's shrine. */
export function WindowPlace({ whole }: { whole?: boolean }) {
  const on = useChatLookStore((state) => state.firstScene);
  const order = usePlaceStore((state) => state.order);
  const home = usePlaceStore((state) => state.home);
  if (!on) return null;
  return <Surface framed whole={whole} order={order} shrine={order === "home"} home={home} />;
}

/** The place inside a chat, where no window lends one. */
export function InlinePlace({ home, className }: { home: PlaceHome; className?: string }) {
  return <Surface framed={false} order="home" shrine home={home} className={className} />;
}
