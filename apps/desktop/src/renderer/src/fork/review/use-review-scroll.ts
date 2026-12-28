// Ties the review's scroll position to the file list: which file is being read,
// and going to one whose neighbours have not been drawn yet.

import { useCallback, useEffect, useRef, type RefObject } from "react";

const sections = (scroller: HTMLElement) =>
  [...scroller.querySelectorAll<HTMLElement>(":scope > div > [data-review-path]")];

export function useReviewScroll(
  scrollerRef: RefObject<HTMLElement | null>,
  onRead: (path: string) => void,
  /** Changes when the files listed do. */
  revision: unknown,
) {
  // Files above the target are drawn on arrival and change height, so the
  // target is held in place until the reader takes over.
  const held = useRef<string | null>(null);
  const read = useRef(onRead);
  read.current = onRead;

  const align = useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || held.current === null) return;
    const target = sections(scroller).find((section) => section.dataset.reviewPath === held.current);
    if (target) scroller.scrollTop = target.offsetTop;
  }, [scrollerRef]);

  const goTo = useCallback(
    (path: string) => {
      held.current = path;
      read.current(path);
      align();
    },
    [align],
  );

  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = scroller?.firstElementChild;
    if (!scroller || !content) return;
    let frame = 0;
    const release = () => {
      held.current = null;
    };
    const spy = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (held.current !== null) return;
        const top = scroller.scrollTop + 8;
        const reading = sections(scroller).findLast((section) => section.offsetTop <= top);
        if (reading) read.current(reading.dataset.reviewPath!);
      });
    };
    const observer = new ResizeObserver(align);
    observer.observe(content);
    scroller.addEventListener("scroll", spy, { passive: true });
    scroller.addEventListener("wheel", release, { passive: true });
    scroller.addEventListener("pointerdown", release);
    scroller.addEventListener("keydown", release);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scroller.removeEventListener("scroll", spy);
      scroller.removeEventListener("wheel", release);
      scroller.removeEventListener("pointerdown", release);
      scroller.removeEventListener("keydown", release);
    };
  }, [scrollerRef, align, revision]);

  return goTo;
}
