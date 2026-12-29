import { toast } from "sonner";
import { Switch } from "@multica/ui/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { SettingsRow } from "@multica/views/settings";
import { useT } from "@multica/views/i18n";
import type { ForkSettings } from "@shared/fork-settings";
import { explain } from "../shared/known-errors";
import { changeForkSettings, useForkSettings } from "../shared/settings-store";

type KeyOf<T> = { [K in keyof ForkSettings]: ForkSettings[K] extends T ? K : never }[keyof ForkSettings];

interface RowProps {
  label: string;
  description?: string;
  anchor: string;
}

function useChange() {
  const { t } = useT("workbench");
  return (patch: Partial<ForkSettings>) =>
    void changeForkSettings(patch).catch((error: Error) =>
      toast.error(t(($) => $.settings.not_saved), { description: explain(t, error) }),
    );
}

export function SwitchRow({ setting, ...row }: RowProps & { setting: KeyOf<boolean> }) {
  const change = useChange();
  const checked = useForkSettings((state) => state[setting]);
  return (
    <SettingsRow {...row}>
      <Switch
        aria-label={row.label}
        checked={checked}
        onCheckedChange={(next) => change({ [setting]: next })}
      />
    </SettingsRow>
  );
}

export function ChoiceRow<K extends KeyOf<string | number>>({
  setting,
  options,
  ...row
}: RowProps & { setting: K; options: { value: ForkSettings[K]; label: string }[] }) {
  const change = useChange();
  const value = useForkSettings((state) => state[setting]);
  const items = options.map((option) => ({ value: String(option.value), label: option.label }));
  return (
    <SettingsRow {...row} size="select">
      <Select
        items={items}
        value={String(value)}
        onValueChange={(next) => {
          const picked = options.find((option) => String(option.value) === next);
          if (picked) change({ [setting]: picked.value });
        }}
      >
        <SelectTrigger size="sm" className="w-full" aria-label={row.label}>
          <SelectValue>{items.find((item) => item.value === String(value))?.label}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end">
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}
