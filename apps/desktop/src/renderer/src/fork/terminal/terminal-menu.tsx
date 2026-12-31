// Where to open a terminal. Hosts and saved commands show at once; pods are
// looked up on the side, since an unreachable cluster can take seconds.

import { useState, type ReactElement } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Plus, Terminal, Trash2 } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { Input } from "@multica/ui/components/ui/input";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { useT } from "@multica/views/i18n";
import type { ForkTerminalTarget, ForkTerminalTargetKind } from "@shared/fork-workbench";
import { openTerminal } from "../shared/open-tab";
import { Picker, type PickerGroup } from "../shared/picker";
import { useSource } from "../shared/use-source";

export const TERMINAL_TARGETS = ["fork", "terminal", "targets"] as const;
const PODS = ["fork", "terminal", "pods"] as const;
const PROJECT = "__project__";

/** `trigger` and `lead` turn it into the menu of everything that opens in a tab. */
export function TerminalMenu({
  trigger,
  lead,
  label,
  onPickLead,
  open,
  onOpenChange,
}: {
  trigger?: ReactElement;
  lead?: PickerGroup;
  label?: string;
  onPickLead?: (value: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  const { t } = useT("workbench");
  const api = window.desktopAPI.forkWorkbench;
  const client = useQueryClient();
  const { source } = useSource();
  const [opened, setOpened] = useState(false);
  const targets = useQuery({
    queryKey: TERMINAL_TARGETS,
    queryFn: () => api.listTerminalTargets(),
    enabled: opened,
    staleTime: 5000,
  });
  const pods = useQuery({
    queryKey: PODS,
    queryFn: () => api.listTerminalPods(),
    enabled: opened,
    staleTime: 60_000,
  });
  const all = [...(targets.data ?? []), ...(pods.data ?? [])];
  const folder = source && !source.isBare ? source : null;

  const remove = async (id: string) => {
    await api.removeTerminalTarget(id);
    await client.invalidateQueries({ queryKey: TERMINAL_TARGETS });
  };
  /** The one place every Mac has. The others carry a name of their own. */
  const nameOf = (target: ForkTerminalTarget) =>
    target.id === "local" ? t(($) => $.terminal.home_folder) : target.label;
  const group = (heading: string, kind: ForkTerminalTargetKind): PickerGroup => ({
    heading,
    items: all
      .filter((target) => target.kind === kind)
      .map((target: ForkTerminalTarget) => ({
        value: target.id,
        label: nameOf(target),
        detail: target.detail,
        action:
          kind === "custom" ? (
            <IconButton
              size="icon-xs"
              label={t(($) => $.common.remove_name, { name: target.label })}
              onClick={(event) => {
                event.stopPropagation();
                void remove(target.id);
              }}
            >
              <Trash2 />
            </IconButton>
          ) : undefined,
      })),
  });
  const local = group(t(($) => $.terminal.this_mac), "local");
  if (folder) {
    local.items.unshift({ value: PROJECT, label: t(($) => $.terminal.project_folder), detail: folder.path, keywords: [folder.name] });
  }

  return (
    <Picker
      label={label ?? t(($) => $.terminal.open)}
      align="end"
      open={open}
      onOpenChange={onOpenChange}
      trigger={
        trigger ?? (
          <IconButton label={t(($) => $.tab.terminal)} tooltipSide="bottom" className="size-7 text-faint-foreground">
            <Terminal className="size-3.5" />
          </IconButton>
        )
      }
      onOpen={() => setOpened(true)}
      placeholder={t(($) => $.terminal.open_on)}
      empty={targets.isPending ? t(($) => $.terminal.looking) : t(($) => $.common.nothing_found)}
      groups={[
        ...(lead ? [lead] : []),
        local,
        group(t(($) => $.terminal.saved_commands), "custom"),
        group(t(($) => $.terminal.ssh_hosts), "ssh"),
        group(pods.isFetching ? t(($) => $.terminal.pods_looking) : t(($) => $.terminal.pods), "k8s"),
      ]}
      onPick={(id) => {
        if (lead?.items.some((item) => item.value === id)) return onPickLead?.(id);
        if (id === PROJECT && folder) {
          return openTerminal({ targetId: "local", title: folder.name, cwd: folder.path });
        }
        const target = all.find((candidate) => candidate.id === id);
        if (target) openTerminal({ targetId: target.id, title: nameOf(target) });
      }}
      footer={(close) => (
        <AddTarget
          onAdded={async (target) => {
            close();
            openTerminal({ targetId: target.id, title: target.label });
            await client.invalidateQueries({ queryKey: TERMINAL_TARGETS });
          }}
        />
      )}
    />
  );
}

export function AddTarget({
  submitLabel,
  onAdded,
}: {
  submitLabel?: string;
  onAdded: (target: ForkTerminalTarget) => Promise<void>;
}) {
  const { t } = useT("workbench");
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [command, setCommand] = useState("");
  if (!open) {
    return (
      <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
        <Plus />
        {t(($) => $.terminal.save_command)}
      </Button>
    );
  }
  return (
    <form
      className="flex w-full flex-col gap-1.5 p-1"
      onSubmit={(event) => {
        event.preventDefault();
        if (!command.trim()) return;
        window.desktopAPI.forkWorkbench
          .addTerminalTarget(label.trim() || command.trim(), command.trim())
          .then(
            async (target) => {
              await onAdded(target);
              setOpen(false);
              setLabel("");
              setCommand("");
            },
            (error: Error) => toast.error(t(($) => $.terminal.not_saved), { description: error.message }),
          );
      }}
    >
      <Input
        autoFocus
        value={command}
        onChange={(event) => setCommand(event.target.value)}
        aria-label={t(($) => $.terminal.command)}
        placeholder={t(($) => $.terminal.command_example)}
        className="h-7 font-mono text-caption md:text-caption"
      />
      <div className="flex gap-1.5">
        <Input
          value={label}
          onChange={(event) => setLabel(event.target.value)}
          aria-label={t(($) => $.terminal.name)}
          placeholder={t(($) => $.terminal.name_optional)}
          className="h-7 text-label md:text-label"
        />
        <Button type="submit" size="sm" disabled={!command.trim()}>
          {submitLabel ?? t(($) => $.terminal.save_and_open)}
        </Button>
      </div>
    </form>
  );
}
