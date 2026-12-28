import { cn } from "@multica/ui/lib/utils";

/** Compact either/or control for the workbench toolbars. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 rounded-md bg-muted p-0.5">
      {options.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={cn(
            "h-5 rounded-sm px-2 text-caption text-muted-foreground outline-none transition-colors duration-150 ease-ui-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
            key === value && "bg-background text-foreground shadow-surface",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}
