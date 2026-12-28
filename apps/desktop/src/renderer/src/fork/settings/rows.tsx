import { Switch } from "@multica/ui/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@multica/ui/components/ui/select";
import { SettingsRow } from "@multica/views/settings";
import type { ForkSettings } from "@shared/fork-settings";
import { changeForkSettings, useForkSettings } from "../shared/settings-store";

type KeyOf<T> = { [K in keyof ForkSettings]: ForkSettings[K] extends T ? K : never }[keyof ForkSettings];

interface RowProps {
  label: string;
  description?: string;
  anchor: string;
}

export function SwitchRow({ setting, ...row }: RowProps & { setting: KeyOf<boolean> }) {
  const checked = useForkSettings((state) => state[setting]);
  return (
    <SettingsRow {...row}>
      <Switch
        aria-label={row.label}
        checked={checked}
        onCheckedChange={(next) => changeForkSettings({ [setting]: next })}
      />
    </SettingsRow>
  );
}

export function ChoiceRow<K extends KeyOf<string | number>>({
  setting,
  options,
  ...row
}: RowProps & { setting: K; options: { value: ForkSettings[K]; label: string }[] }) {
  const value = useForkSettings((state) => state[setting]);
  const items = options.map((option) => ({ value: String(option.value), label: option.label }));
  return (
    <SettingsRow {...row} size="select">
      <Select
        items={items}
        value={String(value)}
        onValueChange={(next) => {
          const picked = options.find((option) => String(option.value) === next);
          if (picked) changeForkSettings({ [setting]: picked.value });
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
