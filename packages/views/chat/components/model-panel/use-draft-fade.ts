"use client";

import { useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from "react";
import { useScrollFade } from "@multica/ui/hooks/use-scroll-fade";

/** Soft edges on a long draft, which keeps showing its last line when the box changes height. */
export function useDraftFade(ref: RefObject<HTMLElement | null>, capped: boolean): CSSProperties | undefined {
  const fade = useScrollFade(ref, 24);
  const atEnd = useRef(true);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => {
      atEnd.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
    };
    el.addEventListener("scroll", read, { passive: true });
    return () => el.removeEventListener("scroll", read);
  }, [ref]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [ref, capped]);

  return fade;
}
