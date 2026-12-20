/**
 * What the Get cells panel takes: the selection, or a comparison's groups (src/components/find/GetCells.tsx, src/lib/local-plan.ts).
 */
import type { Choices, Tally } from "./cube";

/** One set of cells to take: the whole selection, or one group of a comparison. */
export interface Take {
  name: string;
  choices: Choices;
  t: Tally;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "group";
/** A folder or file name for each group, never the same twice. */
export const groupSlugs = (names: string[]): string[] => names.map((n, i) => (names.findIndex((m) => slug(m) === slug(n)) < i ? `${slug(n)}-${i + 1}` : slug(n)));
