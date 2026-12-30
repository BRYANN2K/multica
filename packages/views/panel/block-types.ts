/** The blocks this app knows. An agent writes these names in a view. */
export const BLOCK_TYPES = [
  "pull_requests",
  "try",
  "properties",
  "linked",
  "relations",
  "deliverables",
  "wakeups",
  "time",
  "criteria",
  "runs",
  "tasks",
  "files",
  "counts",
  "agents",
  "nobody",
  "machines",
  "quotas",
  "release",
  "train",
  "terminals",
  "note",
  "list",
  "table",
  "chart",
  "progress",
  "steps",
  "buttons",
] as const;

export type BlockType = (typeof BLOCK_TYPES)[number];

export const isBlockType = (type: string): type is BlockType => (BLOCK_TYPES as readonly string[]).includes(type);

export const BLOCK_GROUPS = ["work", "workspace", "tools", "free"] as const;
export type BlockGroup = (typeof BLOCK_GROUPS)[number];
