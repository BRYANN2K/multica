"use client";

import { useCallback } from "react";
import { useNavigation } from "../navigation";

/** Where the factory page is, kept in its address so it can be linked and restored. */
export function useFactoryUrl() {
  const { pathname, searchParams, push, replace } = useNavigation();
  const href = useCallback(
    (params: Record<string, string | null>, path = pathname) => {
      const next = new URLSearchParams(searchParams);
      for (const [key, value] of Object.entries(params)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      const query = next.toString();
      return query ? `${path}?${query}` : path;
    },
    [pathname, searchParams],
  );
  return {
    params: searchParams,
    href,
    go: useCallback((params: Record<string, string | null>, path?: string) => push(href(params, path)), [push, href]),
    swap: useCallback((params: Record<string, string | null>, path?: string) => replace(href(params, path)), [replace, href]),
  };
}
