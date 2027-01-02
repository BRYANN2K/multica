"use client";

/**
 * A form over something others can change: untouched it follows what is
 * stored; edited it keeps the person's words and says when theirs changed.
 */

import { useState } from "react";

export function useFollowed<T>(stored: T) {
  const now = JSON.stringify(stored);
  const [state, setState] = useState(() => ({ base: now, value: stored }));
  let { base, value } = state;
  const dirty = JSON.stringify(value) !== base;
  if (now !== base && !dirty) {
    base = now;
    value = stored;
    setState({ base, value });
  }
  const changed = now !== base && now !== JSON.stringify(value);
  return {
    value,
    dirty: JSON.stringify(value) !== now,
    /** Someone else saved another version while this one was being edited. */
    changed,
    set: (next: T | ((before: T) => T)) =>
      setState((s) => ({ ...s, value: typeof next === "function" ? (next as (before: T) => T)(s.value) : next })),
    takeTheirs: () => setState({ base: now, value: stored }),
  };
}
