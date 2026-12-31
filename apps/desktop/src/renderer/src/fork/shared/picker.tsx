// A searchable menu behind a compact button: folders, branches, commits.

import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { ChevronDown, type IconComponent } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@multica/ui/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@multica/ui/components/ui/popover";
import { cn } from "@multica/ui/lib/utils";
import { useT } from "@multica/views/i18n";

export interface PickerItem {
  value: string;
  label: string;
  detail?: string;
  /** Extra words the search finds it by. */
  keywords?: string[];
  mono?: boolean;
  /** A small control at the end of the row, e.g. to remove a saved entry. */
  action?: ReactNode;
}

export interface PickerGroup {
  heading?: string;
  items: PickerItem[];
}

/** cmdk draws every item it is given; a repository can have thousands of branches. */
const MAX_ITEMS = 200;

export function Picker({
  label,
  icon: Icon,
  text,
  prefix,
  groups,
  value,
  onPick,
  placeholder,
  empty,
  onOpen,
  footer,
  className,
  align = "start",
  trigger,
  open: controlled,
  onOpenChange,
}: {
  /** Names the control for assistive technology. */
  label: string;
  icon?: IconComponent;
  text?: ReactNode;
  /** Muted word before the value, e.g. "base". */
  prefix?: string;
  groups: PickerGroup[];
  value?: string;
  onPick: (value: string) => void;
  placeholder: string;
  empty?: string;
  onOpen?: () => void;
  footer?: (close: () => void) => ReactNode;
  className?: string;
  align?: "start" | "end";
  /** Replaces the default button. */
  trigger?: ReactElement;
  /** Given, the caller decides when the menu is open. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const setOpen = (next: boolean) => {
    setOwn(next);
    onOpenChange?.(next);
  };
  const { t } = useT("workbench");
  const [query, setQuery] = useState("");
  // Opened by the caller, the popover does not say so itself.
  useEffect(() => {
    if (controlled) {
      setQuery("");
      onOpen?.();
    }
  }, [controlled]); // eslint-disable-line react-hooks/exhaustive-deps
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (item: PickerItem) => {
    const text = [item.label, item.detail, ...(item.keywords ?? [])].join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const close = () => setOpen(false);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery("");
          onOpen?.();
        }
      }}
    >
      {trigger ? (
        <PopoverTrigger render={trigger} />
      ) : (
        <PopoverTrigger
          render={
            <Button
              variant="outline"
              size="xs"
              aria-label={label}
              className={cn("min-w-0 max-w-72 shrink justify-start font-normal", className)}
            />
          }
        >
          {Icon ? <Icon className="text-muted-foreground" /> : null}
          {prefix ? <span className="text-muted-foreground">{prefix}</span> : null}
          <span className="min-w-0 truncate">{text}</span>
          <ChevronDown className="ml-auto text-muted-foreground" />
        </PopoverTrigger>
      )}
      <PopoverContent align={align} className="w-96 gap-0 p-0">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={placeholder} autoFocus />
          <CommandList>
            <CommandEmpty>{empty ?? t(($) => $.common.nothing_found)}</CommandEmpty>
            {groups.map((group, index) => {
              const items = group.items.filter(matches).slice(0, MAX_ITEMS);
              return items.length === 0 ? null : (
                <CommandGroup key={group.heading ?? index} heading={group.heading}>
                  {items.map((item) => (
                    <CommandItem
                      key={item.value}
                      value={item.value}
                      data-checked={item.value === value}
                      onSelect={() => {
                        onPick(item.value);
                        close();
                      }}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className={cn("truncate text-label", item.mono && "font-mono text-caption")}>
                          {item.label}
                        </span>
                        {item.detail ? (
                          <span className="truncate text-micro text-muted-foreground">{item.detail}</span>
                        ) : null}
                      </span>
                      {item.action}
                    </CommandItem>
                  ))}
                </CommandGroup>
              );
            })}
          </CommandList>
        </Command>
        {footer ? <div className="flex items-center gap-1 border-t p-1">{footer(close)}</div> : null}
      </PopoverContent>
    </Popover>
  );
}
