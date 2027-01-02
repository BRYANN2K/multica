/**
 * The icons a step can carry, by the name the server keeps. A name this app
 * does not know falls back to the shape of the status category.
 */

import {
  Anchor, BookOpenText, Bolt, Brain, Bug, Camera, ClipboardCheck, Cloud, Code, Compass, Crown, Database, DoorOpen, Ear, Eye,
  Feather, FileText, Flag, Flame, FlaskConical, FolderGit, Gauge, Gem, Ghost, GitMerge, GraduationCap, Hammer, Inbox, KeyRound, Layers, Leaf, Lightbulb,
  ListChecks, ListFilter, Lock, Mail, Map, Megaphone, Moon, Package, Palette, Phone, Plus, Puzzle, RadioTower, Repeat, Rocket, Scale, Scan, ScanLine,
  Server, ShieldAlert, ShieldCheck, Skull, Sparkles, Stamp, Sun, Target, Terminal, Timer, Truck, Undo2, Wrench,
  type IconComponent,
} from "@multica/ui/icons";
import type { IssueStatusSymbol } from "@multica/core/types";

export const STEP_ICONS: Record<string, IconComponent> = {
  lightbulb: Lightbulb,
  "book-open-text": BookOpenText,
  "clipboard-check": ClipboardCheck,
  stamp: Stamp,
  code: Code,
  hammer: Hammer,
  "shield-check": ShieldCheck,
  "shield-alert": ShieldAlert,
  "scan-line": ScanLine,
  scan: Scan,
  inbox: Inbox,
  "file-text": FileText,
  "door-open": DoorOpen,
  "flask-conical": FlaskConical,
  bug: Bug,
  flame: Flame,
  "list-filter": ListFilter,
  "git-merge": GitMerge,
  rocket: Rocket,
  "radio-tower": RadioTower,
  "undo-2": Undo2,
  scale: Scale,
  "graduation-cap": GraduationCap,
  brain: Brain,
  eye: Eye,
  ear: Ear,
  map: Map,
  compass: Compass,
  feather: Feather,
  palette: Palette,
  camera: Camera,
  megaphone: Megaphone,
  mail: Mail,
  phone: Phone,
  truck: Truck,
  package: Package,
  wrench: Wrench,
  "key-round": KeyRound,
  lock: Lock,
  gauge: Gauge,
  timer: Timer,
  target: Target,
  flag: Flag,
  crown: Crown,
  gem: Gem,
  ghost: Ghost,
  skull: Skull,
  zap: Bolt,
  sparkles: Sparkles,
  anchor: Anchor,
  leaf: Leaf,
  sun: Sun,
  moon: Moon,
  cloud: Cloud,
  database: Database,
  server: Server,
  terminal: Terminal,
  puzzle: Puzzle,
  layers: Layers,
  repeat: Repeat,
  "folder-git": FolderGit,
  "list-checks": ListChecks,
  plus: Plus,
} satisfies Record<IssueStatusSymbol, IconComponent>;

export const STEP_ICON_NAMES = Object.keys(STEP_ICONS);

export const stepIcon = (name: string | null | undefined): IconComponent | null =>
  name && Object.hasOwn(STEP_ICONS, name) ? STEP_ICONS[name]! : null;
