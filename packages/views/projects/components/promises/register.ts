"use client";

import { useMemo, useState } from "react";
import { queryOptions, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { docKeys, isDocNotFound, isDocRevisionConflict } from "@multica/core/docs";
import { projectListOptions } from "@multica/core/projects";
import { usePlanStore } from "@multica/core/projects/plan-store";
import { useGradual } from "../../../common/use-gradual";
import {
  isRegisterOf,
  newRegister,
  notePromise,
  readRegister,
  type PromiseNote,
  type Register,
  type RegisterWords,
} from "@multica/core/projects/promises";
import type { Doc, Project } from "@multica/core/types";

const FRESH_MS = 60_000;
/** Someone else may write at the same time: read it again, and write again. */
const TRIES = 4;
const HITS = 20;

/** A document the app finds by what it holds, wherever people moved it and whatever they called it. */
export interface KeptDoc {
  /** What it is about. Its text holds it. */
  about: string;
  isIt: (content: string) => boolean;
}

export async function findKeptDoc({ about, isIt }: KeptDoc): Promise<Doc | null> {
  const { registers, setRegister } = usePlanStore.getState();
  const known = registers[about];
  if (known) {
    const doc = await api.getDoc(known).catch((error: unknown) => {
      if (isDocNotFound(error)) return null;
      throw error;
    });
    // A second one would hide what the first still says.
    if (doc && !isIt(doc.content)) throw new Error(doc.title);
    if (doc) return doc;
  }
  const { docs } = await api.searchDocs({ q: about, limit: HITS });
  // Two computers may have made one each: the older one is it, for both.
  for (const { id } of docs.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const doc = await api.getDoc(id);
    if (!isIt(doc.content)) continue;
    setRegister(about, id);
    return doc;
  }
  return null;
}

/** Changes it, made first when `create` says how. */
export async function changeKeptDoc(
  qc: QueryClient,
  wsId: string,
  kept: KeptDoc,
  change: (content: string) => string,
  create?: { title: string; content: () => string },
): Promise<void> {
  for (let tries = TRIES; ; tries--) {
    const doc = await findKeptDoc(kept);
    if (!doc) {
      if (!create) return;
      const made = await api.createDoc({ title: create.title, content: change(create.content()) });
      usePlanStore.getState().setRegister(kept.about, made.id);
      break;
    }
    const content = change(doc.content);
    if (content === doc.content) return;
    try {
      await api.updateDoc(doc.id, { baseRevision: doc.revision, content });
      break;
    } catch (error) {
      if (!isDocRevisionConflict(error) || tries <= 1) throw error;
    }
  }
  await qc.invalidateQueries({ queryKey: docKeys.all(wsId) });
}

const registerOf = (projectId: string): KeptDoc => ({ about: projectId, isIt: (content) => isRegisterOf(content, projectId) });

export interface ProjectRegister extends Register {
  docId: string;
}

const registerOptions = (wsId: string, projectId: string) =>
  queryOptions({
    // Under the documents, so a change of one refreshes it.
    queryKey: [...docKeys.all(wsId), "promises", projectId] as const,
    queryFn: async (): Promise<ProjectRegister | null> => {
      const doc = await findKeptDoc(registerOf(projectId));
      return doc && { docId: doc.id, ...readRegister(doc.content)! };
    },
    enabled: wsId !== "",
    staleTime: FRESH_MS,
  });

/** Writes the register of a project, made first when `words` say how. */
export const changeRegister = (
  qc: QueryClient,
  wsId: string,
  project: Pick<Project, "id" | "title">,
  change: (content: string) => string,
  words?: RegisterWords & { title: string },
): Promise<void> =>
  changeKeptDoc(qc, wsId, registerOf(project.id), change, words && { title: words.title, content: () => newRegister(project, words) });

export function useNotePromise(wsId: string, project: Project) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, note }: { key: string; note: PromiseNote }) => changeRegister(qc, wsId, project, (content) => notePromise(content, key, note)),
  });
}

export interface ProjectPromises {
  project: Project;
  register: ProjectRegister;
}

const NO_PROJECTS: Project[] = [];

/**
 * The registers of the workspace. Those that could not be read are missing, and
 * `failed` says so. `after` is for a watch no screen waits for: each project is
 * a search, so they then start late and go a few at a time.
 */
export function useRegisters(wsId: string, enabled = true, after = 0) {
  const { data: projects = NO_PROJECTS } = useQuery({ ...projectListOptions(wsId), enabled: enabled && !!wsId });
  const [finished, setFinished] = useState(0);
  const gradual = useGradual(finished, after);
  const limit = after > 0 ? gradual : projects.length;
  const read = useQueries({
    queries: projects.map(({ id }, i) => ({ ...registerOptions(wsId, id), enabled: enabled && !!wsId && i < limit })),
    combine: (results) => ({
      finished: results.filter(({ isPending }) => !isPending).length,
      registers: results.map(({ data }) => data),
      ready: results.every(({ isPending }) => !isPending),
      failed: results.some(({ isError, data }) => isError && data === undefined),
    }),
  });
  if (read.finished !== finished) setFinished(read.finished);
  const all = useMemo(
    () => projects.flatMap((project, i): ProjectPromises[] => (read.registers[i] ? [{ project, register: read.registers[i] }] : [])),
    [projects, read.registers],
  );
  return { all, projects, ready: read.ready, failed: read.failed };
}
