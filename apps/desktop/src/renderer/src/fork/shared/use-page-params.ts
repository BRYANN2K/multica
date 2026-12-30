import { useCallback } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { useNavigation } from "@multica/views/navigation";

/**
 * The search params of the page, and how to change them.
 *
 * The router only shows the address of the active tab, and puts back any
 * address it did not get from that tab. So the setter of `useSearchParams` does
 * nothing in the app: the change has to go through the tab.
 */
export function usePageParams(): [URLSearchParams, (next: Record<string, string | undefined>) => void] {
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const { pathname: tabPathname, replace } = useNavigation();
  const setParams = useCallback(
    (next: Record<string, string | undefined>) => {
      // Another tab is already on screen: its address is not this page's to change.
      if (tabPathname !== pathname) return;
      const search = new URLSearchParams(Object.entries(next).filter((entry): entry is [string, string] => Boolean(entry[1])));
      replace(search.size > 0 ? `${pathname}?${search}` : pathname);
    },
    [pathname, tabPathname, replace],
  );
  return [params, setParams];
}
