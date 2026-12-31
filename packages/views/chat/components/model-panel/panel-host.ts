"use client";

import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";

/** `closing` still draws the panel: the box keeps its open shape until it is gone. */
export type PanelPhase = "open" | "closing" | "closed";

export interface ModelPanelHost {
  /** Where the panel unfolds inside the message box. Null: it keeps its popover. */
  slot: HTMLElement | null;
  inline: boolean;
  /** The box belongs to a discussion: another runtime starts its session over. */
  inSession: boolean;
  /** The discussion whose model is chosen here: its id, null before its first
   *  message, undefined when the box is no discussion's. */
  discussionId?: string | null;
  contains: (node: Node) => boolean;
  focusText: () => void;
  setPhase: (phase: PanelPhase) => void;
  /** Calls back when a message leaves the box, until undone. */
  whenSent: (then: () => void) => () => void;
}

export const ModelPanelHostContext = createContext<ModelPanelHost | null>(null);

export function useModelPanelHost(): ModelPanelHost | null {
  return use(ModelPanelHostContext);
}

/** Left between an open box and the top of its surface. */
const HEADROOM = 24;

interface Frozen {
  /** The height the box had when closed, kept in the flow so nothing above moves. */
  height: number;
  /** The most the card may take, growing upwards from there. */
  room: number;
}

function measure(wrapper: HTMLElement | null): Frozen {
  if (!wrapper) return { height: 0, room: 0 };
  const box = wrapper.getBoundingClientRect();
  // The card may grow up to whatever would cut it off.
  let clip = wrapper.parentElement;
  while (clip && !/auto|hidden|scroll|clip/.test(getComputedStyle(clip).overflowY)) clip = clip.parentElement;
  return { height: box.height, room: box.bottom - (clip?.getBoundingClientRect().top ?? 0) - HEADROOM };
}

/** The message box's side of the model panel. */
export function useComposerPanel({ inline, inSession, discussionId, wrapperRef, focusText, onOpenChange }: {
  inline: boolean;
  inSession: boolean;
  discussionId?: string | null;
  wrapperRef: RefObject<HTMLDivElement | null>;
  focusText: () => void;
  onOpenChange?: (open: boolean) => void;
}) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [frozen, setFrozen] = useState<Frozen | null>(null);
  const open = useRef(false);
  const callbacks = useRef({ focusText, onOpenChange });
  useEffect(() => {
    callbacks.current = { focusText, onOpenChange };
  });

  const setPhase = useCallback((phase: PanelPhase) => {
    if (open.current !== (phase === "open")) {
      open.current = phase === "open";
      callbacks.current.onOpenChange?.(open.current);
    }
    if (phase === "closed") setFrozen(null);
    else if (phase === "open" && inline) {
      const next = measure(wrapperRef.current);
      setFrozen((current) => current ?? next);
    }
  }, [inline, wrapperRef]);

  const contains = useCallback(
    (node: Node) => !!wrapperRef.current?.querySelector('[data-slot="chat-input-surface"]')?.contains(node),
    [wrapperRef],
  );
  const focus = useCallback(() => callbacks.current.focusText(), []);
  const waiting = useRef(new Set<() => void>());
  const whenSent = useCallback((then: () => void) => {
    waiting.current.add(then);
    return () => void waiting.current.delete(then);
  }, []);
  const sent = useCallback(() => waiting.current.forEach((then) => then()), []);

  const host = useMemo<ModelPanelHost>(
    () => ({ slot, inline, inSession, discussionId, contains, focusText: focus, setPhase, whenSent }),
    [slot, inline, inSession, discussionId, contains, focus, setPhase, whenSent],
  );

  const wrapperStyle: CSSProperties | undefined = frozen?.height
    ? { height: frozen.height, maxHeight: "none", flexShrink: 0, justifyContent: "flex-end" }
    : undefined;
  // Not shrinking: the card overflows its frozen wrapper upwards.
  const cardStyle: CSSProperties | undefined = frozen?.room ? { maxHeight: frozen.room, flexShrink: 0 } : undefined;

  return { host, setSlot, sent, unfolded: frozen !== null, wrapperStyle, cardStyle };
}
