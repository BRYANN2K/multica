import type { ComponentType } from "react";
import type { PanelBlockSize } from "@multica/core/panel";
import {
  AlarmClock,
  BarChart3,
  FileText,
  Folder,
  Gauge,
  GitMerge,
  GitPullRequest,
  History,
  LayoutGrid,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Package,
  Play,
  Server,
  SlidersHorizontal,
  Table2,
  Terminal,
  TriangleAlert,
  Users,
  Workflow,
  Zap,
  CircleCheck,
  Globe,
} from "@multica/ui/icons";
import type { BlockGroup, BlockType } from "../block-types";
import { AgentsBlock } from "./agents";
import { ButtonsBlock } from "./buttons";
import { ChartBlock } from "./chart";
import { CountsBlock } from "./counts";
import { CriteriaBlock } from "./criteria";
import { DeliverablesBlock } from "./deliverables";
import { FilesBlock } from "./files";
import type { BlockComponent } from "./frame";
import { LinkedBlock } from "./linked";
import { ListBlock } from "./list";
import { MachinesBlock } from "./machines";
import { NobodyBlock } from "./nobody";
import { NoteBlock } from "./note";
import { ProgressBlock } from "./progress";
import { PropertiesBlock } from "./properties";
import { PullRequestsBlock } from "./pull-requests";
import { QuotasBlock } from "./quotas";
import { RelationsBlock } from "./relations";
import { ReleaseBlock } from "./release";
import { RunsBlock } from "./runs";
import { StepsBlock } from "./steps";
import { TableBlock } from "./table";
import { TasksBlock } from "./tasks";
import { TerminalsBlock } from "./terminals";
import { TimeBlock } from "./time";
import { TrainBlock } from "./train";
import { TryBlock } from "./try";
import { WakeupsBlock } from "./wakeups";

export interface BlockKind {
  component: BlockComponent;
  group: BlockGroup;
  icon: ComponentType<{ className?: string }>;
  /** How it is added from the catalog. */
  size: PanelBlockSize;
}

const kind = (component: BlockComponent, group: BlockGroup, icon: BlockKind["icon"], size: PanelBlockSize = "full"): BlockKind => ({
  component,
  group,
  icon,
  size,
});

export const BLOCKS: Record<BlockType, BlockKind> = {
  pull_requests: kind(PullRequestsBlock, "work", GitPullRequest, "half"),
  try: kind(TryBlock, "work", Globe, "half"),
  properties: kind(PropertiesBlock, "work", SlidersHorizontal),
  linked: kind(LinkedBlock, "work", Link2),
  relations: kind(RelationsBlock, "work", Workflow),
  deliverables: kind(DeliverablesBlock, "work", Folder),
  wakeups: kind(WakeupsBlock, "work", AlarmClock),
  time: kind(TimeBlock, "work", History),
  criteria: kind(CriteriaBlock, "work", ListChecks),
  runs: kind(RunsBlock, "work", Play),
  tasks: kind(TasksBlock, "work", ListChecks),
  files: kind(FilesBlock, "work", FileText),
  counts: kind(CountsBlock, "workspace", LayoutGrid),
  agents: kind(AgentsBlock, "workspace", Users),
  nobody: kind(NobodyBlock, "workspace", TriangleAlert),
  machines: kind(MachinesBlock, "tools", Server, "half"),
  quotas: kind(QuotasBlock, "tools", Gauge, "half"),
  release: kind(ReleaseBlock, "tools", Package, "half"),
  train: kind(TrainBlock, "tools", GitMerge),
  terminals: kind(TerminalsBlock, "tools", Terminal, "half"),
  note: kind(NoteBlock, "free", FileText),
  list: kind(ListBlock, "free", List),
  table: kind(TableBlock, "free", Table2),
  chart: kind(ChartBlock, "free", BarChart3),
  progress: kind(ProgressBlock, "free", CircleCheck),
  steps: kind(StepsBlock, "free", ListOrdered),
  buttons: kind(ButtonsBlock, "free", Zap),
};
