"use client";

import { useState, type FocusEvent, type PointerEvent } from "react";

/**
 * A choice that does not change under the pointer or the keyboard: while the
 * person is on it, what is listed stays listed. `resetOn` names what the person
 * did themselves, which applies at once.
 */
export function useHeld<T>(value: T, resetOn: unknown) {
  const [over, setOver] = useState(false);
  const [within, setWithin] = useState(false);
  const held = over || within;
  const [kept, setKept] = useState({ value, resetOn });
  if (kept.resetOn !== resetOn || (!held && kept.value !== value)) setKept({ value, resetOn });
  return {
    value: held && kept.resetOn === resetOn ? kept.value : value,
    hold: {
      onPointerEnter: (event: PointerEvent) => {
        // A finger has no hover: it would hold the list until the next tap elsewhere.
        if (event.pointerType !== "touch") setOver(true);
      },
      onPointerLeave: () => setOver(false),
      onFocus: () => setWithin(true),
      onBlur: (event: FocusEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setWithin(false);
      },
    },
  };
}
