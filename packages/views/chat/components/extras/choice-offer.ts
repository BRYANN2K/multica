"use client";

import { use, useEffect, useRef, useState } from "react";
import { ChatStageContext } from "./chat-stage-context";

/** The choices on screen, as the message box needs them. */
export interface ChoiceOffer {
  count: number;
  pick: (index: number) => void;
}

/** The choice named by a message that is one digit and nothing else. */
export const typedChoice = (content: string) => (/^[1-9]$/.test(content) ? Number(content) - 1 : null);

/** A choice the person cannot see must not be what Enter answers. */
function useOnScreen(node: Element | null) {
  const [onScreen, setOnScreen] = useState(false);
  useEffect(() => {
    if (!node) return;
    if (typeof IntersectionObserver === "undefined") {
      setOnScreen(true);
      return () => setOnScreen(false);
    }
    const observer = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)?.isIntersecting ?? false));
    observer.observe(node);
    return () => {
      observer.disconnect();
      setOnScreen(false);
    };
  }, [node]);
  return onScreen;
}

/** Offers `count` choices to the message box, and says which one it names. */
export function useChoiceOffer(node: Element | null, count: number, pick: (index: number) => void) {
  const stage = use(ChatStageContext);
  const offerRef = stage?.offerRef;
  const onScreen = useOnScreen(node);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const offering = onScreen && count > 0;

  useEffect(() => {
    if (!offerRef || !offering) return;
    const offer = { count, pick: (index: number) => pickRef.current(index) };
    offerRef.current = offer;
    return () => {
      if (offerRef.current === offer) offerRef.current = null;
    };
  }, [offerRef, offering, count]);

  const typed = stage?.typed ?? null;
  return offering && typed !== null && typed < count ? typed : null;
}
