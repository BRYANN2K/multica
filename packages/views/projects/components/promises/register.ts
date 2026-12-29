"use client";

import { useMemo } from "react";
import { queryOptions, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@multica/core/api";
import { docKeys, isDocNotFound, isDocRevisionConflict } from "@multica/core/docs";
import { projectListOptions } from "@multica/core/projects";
import { usePlanStore } from "@multica/core/projects/plan-store";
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

/** The register of a project, wherever people moved it and whatever they called it. */
async function findRegister(projectId: string): Promise<Doc | null> {
  const { registers, setRegister } = usePlanStore.getState();
  const known = registers[projectId];
  if (known) {
    const doc = await api.getDoc(known).catch((error: unknown) => {
      if (isDocNotFound(error)) return null;
      throw error;
    });
    // A second one would hide what the first still says.
    if (doc && !readRegister(doc.content)) throw new Error(doc.title);
    if (doc) return doc;
  }
  const { docs } = await api.searchDocs({ q: projectId, limit: HITS });
  // Two computers may have made one each: the older one is it, for both.
  for (const { id } of docs.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const doc = await api.getDoc(id);
    if (!isRegisterOf(doc.content, projectId)) continue;
    setRegister(projectId, id);
    return doc;
  }
  return null;
}

export interface ProjectRegister extends Register {
  docId: string;
}

const registerOptions = (wsId: string, projectId: string) =>
  queryOptions({
    // Under the documents, so a change of one refreshes it.
    queryKey: [...docKeys.all(wsId), "promises", projectId] as const,
    queryFn: async (): Promise<ProjectRegister | null> => {
      const doc = await findRegister(projectId);
      return doc && { docId: doc.id, ...readRegister(doc.content)! };
    },
    enabled: wsId !== "",
    staleTime: FRESH_MS,
  });

/** Writes the register of a project, made first when `words` say how. */
export async function changeRegister(
  qc: QueryClient,
  wsId: string,
  project: Pick<Project, "id" | "title">,
  change: (content: string) => string,
  create?: RegisterWords & { title: string },
): Promise<void> {
  for (let tries = TRIES; ; tries--) {
    const doc = await findRegister(project.id);
    if (!doc) {
      if (!create) return;
      const made = await api.createDoc({ title: create.title, content: change(newRegister(project, create)) });
      usePlanStore.getState().setRegister(project.id, made.id);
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

/** The registers of the workspace. Those that could not be read are missing, and `failed` says so. */
export function useRegisters(wsId: string, enabled = true) {
  const { data: projects = NO_PROJECTS } = useQuery({ ...projectListOptions(wsId), enabled: enabled && !!wsId });
  const read = useQueries({
    queries: projects.map(({ id }) => ({ ...registerOptions(wsId, id), enabled: enabled && !!wsId })),
    combine: (results) => ({
      registers: results.map(({ data }) => data),
      ready: results.every(({ isPending }) => !isPending),
      failed: results.some(({ isError, data }) => isError && data === undefined),
    }),
  });
  const all = useMemo(
    () => projects.flatMap((project, i): ProjectPromises[] => (read.registers[i] ? [{ project, register: read.registers[i] }] : [])),
    [projects, read.registers],
  );
  return { all, projects, ready: read.ready, failed: read.failed };
}
