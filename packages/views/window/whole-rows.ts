/**
 * A ref for a scrolling list that must not end in the middle of a row: when the
 * content does not fit, the list is shortened by what is left of the row it
 * would cut. Rows are marked `data-line`, the content is the only child, and
 * what is given up goes under the next element, so that one stays against the
 * last row.
 */
export function wholeRows(scroller: HTMLElement | null) {
  if (!scroller || typeof ResizeObserver === "undefined") return;
  const under = scroller.nextElementSibling as HTMLElement | null;
  const content = scroller.firstElementChild;
  if (!under || !content) return;
  let cut = 0;
  let frame = 0;
  const fit = () => {
    frame = 0;
    // Scrolled, the rows above may not be mounted: the end set at rest stays.
    if (scroller.scrollTop > 0) return;
    const room = scroller.clientHeight + cut;
    let next = 0;
    if (scroller.scrollHeight > room + 1) {
      const top = scroller.getBoundingClientRect().top;
      let end = 0;
      for (const row of scroller.querySelectorAll("[data-line]")) {
        const bottom = row.getBoundingClientRect().bottom - top;
        if (bottom <= room + 0.5 && bottom > end) end = bottom;
      }
      if (end > 0) next = Math.floor(room - end);
    }
    if (next === cut) return;
    cut = next;
    under.style.marginBottom = cut ? `${cut}px` : "";
  };
  // After the rows are in place: a virtual list mounts and moves them late.
  const later = () => void (frame ||= requestAnimationFrame(fit));
  const sizes = new ResizeObserver(later);
  sizes.observe(scroller);
  sizes.observe(content);
  const rows = new MutationObserver(later);
  rows.observe(content, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
  return () => {
    cancelAnimationFrame(frame);
    sizes.disconnect();
    rows.disconnect();
    under.style.marginBottom = "";
  };
}
