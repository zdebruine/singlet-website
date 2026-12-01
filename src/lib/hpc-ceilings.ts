// Best possible steady state for the HPC dashboard, from the advisor's ceiling table (hpc-ceilings/1).
// The table lives on Clipper at state/hpc-ceilings.json; the collector passes it through into each snapshot as `ceilings`.
//
// Stages in series limit each other (download, decode, compute, shipping), so the steady state is the smallest of their ceilings.
// Stages that share a `group` work in parallel on different samples (the H100, V100S/RTX and big-memory lanes are all "compute"),
// so a group's ceiling is the sum of its members'. A table may state the answer itself in `best` ({ low, high, binding }).

export interface CeilStage { id: string; label?: string; group?: string; ceiling: number; ceiling_max?: number; ref_gbps?: number; note?: string }
export interface Ceilings { updated_at: string; source?: string; stages: CeilStage[]; best?: { low?: number; high?: number; binding?: string } | null }

export interface Unit { id: string; label: string; low: number; high: number; members: CeilStage[] }
export interface Best { low: number; high: number; binding: string; units: Unit[] }

const GROUP_LABEL: Record<string, string> = { compute: "Compute lanes" };

export function units(stages: CeilStage[]): Unit[] {
  const out: Unit[] = [];
  const byGroup = new Map<string, Unit>();
  for (const s of stages) {
    const hi = s.ceiling_max ?? s.ceiling;
    if (!s.group) {
      out.push({ id: s.id, label: s.label ?? s.id, low: s.ceiling, high: hi, members: [s] });
      continue;
    }
    let u = byGroup.get(s.group);
    if (!u) {
      u = { id: s.group, label: GROUP_LABEL[s.group] ?? s.group, low: 0, high: 0, members: [] };
      byGroup.set(s.group, u);
      out.push(u);
    }
    u.low += s.ceiling;
    u.high += hi;
    u.members.push(s);
  }
  return out;
}

export function bestSteadyState(c: Ceilings | null | undefined): Best | null {
  if (!c || !Array.isArray(c.stages) || c.stages.length === 0) return null;
  const us = units(c.stages);
  const binder = us.reduce((a, b) => (b.low < a.low ? b : a));
  const low = c.best?.low ?? binder.low;
  const high = c.best?.high ?? Math.min(...us.map((u) => u.high));
  const binding = c.best?.binding ?? binder.id;
  return { low, high: Math.max(high, low), binding, units: us };
}

/** The stage to highlight: the binding stage, or the biggest member of the binding group. */
export function bindingStageId(c: Ceilings, best: Best): string | null {
  const u = best.units.find((x) => x.id === best.binding) ?? best.units.find((x) => x.members.some((m) => m.id === best.binding));
  if (!u) return null;
  if (u.members.some((m) => m.id === best.binding)) return best.binding;
  return u.members.reduce((a, b) => (b.ceiling > a.ceiling ? b : a)).id;
}

/** Measured rate of one stage in M pairs/s: the download from its Gbit/s through the table's reference point, the rest as reported. */
export function measuredRate(stage: CeilStage, stages: Record<string, { m1h?: number; m6h?: number }> | undefined, downloadGbps1h: number | null | undefined): number | null {
  if (stage.id === "download") return downloadGbps1h != null && stage.ref_gbps ? (downloadGbps1h * stage.ceiling) / stage.ref_gbps : null;
  const m = stages?.[stage.id]?.m1h;
  return typeof m === "number" ? m : null;
}
