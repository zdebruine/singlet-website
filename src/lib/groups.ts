/**
 * The groups a visitor has kept: named sets of cells, each a filter, held in this browser so they survive moving
 * between questions. Two or more make a comparison; all of them leave together as one download.
 */
import { useCallback, useEffect, useState } from "react";

export interface Group {
  id: string;
  name: string;
  where: unknown;
  /** Cells the filter matched when the group was kept; refreshed when its answer is read again. */
  cells: number;
}

const KEY = "singlet.groups.v1";
const CHANGED = "singlet:groups";
export const MAX_GROUPS = 6;
/** A group's color is its place in the list (src/styles/landing.css --g1 to --g6, light and dark). */
export const GROUP_COLORS = ["var(--g1)", "var(--g2)", "var(--g3)", "var(--g4)", "var(--g5)", "var(--g6)"];
export const groupColor = (i: number): string => GROUP_COLORS[((i % GROUP_COLORS.length) + GROUP_COLORS.length) % GROUP_COLORS.length];

function read(): Group[] {
  try {
    const v = JSON.parse(window.localStorage.getItem(KEY) ?? "[]") as unknown;
    return Array.isArray(v) ? (v as Group[]).filter((g) => g && typeof g.id === "string" && typeof g.name === "string").slice(0, MAX_GROUPS) : [];
  } catch {
    return [];
  }
}

function write(groups: Group[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(groups));
  } catch {
    /* private mode: the groups last for this page only */
  }
  window.dispatchEvent(new CustomEvent(CHANGED, { detail: groups }));
}

const newId = (): string => Math.random().toString(36).slice(2, 10);

/** A name no other group has: "Healthy", then "Healthy 2". */
function distinct(name: string, taken: string[]): string {
  if (!taken.includes(name)) return name;
  for (let i = 2; ; i++) if (!taken.includes(`${name} ${i}`)) return `${name} ${i}`;
}

export function useGroups() {
  // Starts empty and fills after mount, so the first render matches the page as it was built.
  const [groups, setGroups] = useState<Group[]>([]);
  useEffect(() => {
    setGroups(read());
    const onChange = (e: Event) => setGroups((e as CustomEvent<Group[]>).detail ?? read());
    const onStorage = (e: StorageEvent) => e.key === KEY && setGroups(read());
    window.addEventListener(CHANGED, onChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(CHANGED, onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const add = useCallback((drafts: { name: string; where: unknown; cells?: number }[]) => {
    const now = read();
    const next = [...now];
    for (const d of drafts) {
      if (next.length >= MAX_GROUPS) break;
      next.push({ id: newId(), name: distinct(d.name, next.map((g) => g.name)), where: d.where, cells: d.cells ?? 0 });
    }
    write(next);
  }, []);
  const remove = useCallback((id: string) => write(read().filter((g) => g.id !== id)), []);
  const rename = useCallback((id: string, name: string) => write(read().map((g) => (g.id === id ? { ...g, name } : g))), []);
  const update = useCallback((id: string, patch: Partial<Pick<Group, "where" | "cells">>) => write(read().map((g) => (g.id === id ? { ...g, ...patch } : g))), []);
  const replaceAll = useCallback((next: Group[]) => write(next.slice(0, MAX_GROUPS)), []);
  const clear = useCallback(() => write([]), []);

  return { groups, add, remove, rename, update, replaceAll, clear };
}
