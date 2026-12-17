/**
 * The comparisons under the filter bar: one row each, A against B, with the filters that set each group apart and the cells each holds.
 * The bar above holds for every group. A row is chosen by a click; the counts, the studies and the download follow the chosen one.
 */
import { ArrowLeftRight, Plus, X } from "lucide-react";
import type { Cube, Recount, Tally } from "@/lib/cube";
import { hasChoices, type Contrast, type SideKey } from "@/lib/contrasts";
import { filterText, Pill, setFilters, titleOf } from "./Filters";
import { fmt, fmtK } from "./parts";

export function Badge({ side }: { side: SideKey }) {
  return (
    <span className={`ab ${side}`} aria-hidden="true">
      {side.toUpperCase()}
    </span>
  );
}

export interface CountedContrast {
  a: Tally;
  b: Tally;
  /** studies with cells in both groups */
  both: number;
}

interface Props {
  cube: Cube;
  rc?: Recount;
  xs: Contrast[];
  counts: Map<number, CountedContrast>;
  active: number;
  max: number;
  signedIn: boolean;
  /** the pill whose panel is open */
  open: string | null;
  onActive: (id: number) => void;
  onOpen: (id: number, side: SideKey, field: string) => void;
  onClear: (id: number, side: SideKey, field: string) => void;
  onSwap: (id: number) => void;
  onRemove: (id: number) => void;
  onAdd: () => void;
  onSignIn: () => void;
}

export function Contrasts({ cube, rc, xs, counts, active, max, signedIn, open, onActive, onOpen, onClear, onSwap, onRemove, onAdd, onSignIn }: Props) {
  if (!xs.length) return null;
  const many = xs.length > 1;
  return (
    <section className="cts" aria-label="Comparisons">
      {xs.map((x, i) => {
        const n = counts.get(x.id);
        const on = x.id === active;
        const side = (k: SideKey) => {
          const s = x[k];
          const set = setFilters(s.c).filter((f) => f !== "keep");
          const base = `c${x.id}.${k}.`;
          const empty = !hasChoices(s.c);
          return (
            <div className="cside">
              <Badge side={k} />
              {s.c.keep && (
                <span className={`pill on${k === "b" ? " pb" : ""}`}>
                  <span className="pt">
                    <b>{s.name ?? "Named samples"}</b> {fmt(s.c.keep.size)} {s.c.keep.size === 1 ? "sample" : "samples"}
                  </span>
                  <button type="button" className="px" aria-label={`Clear the samples of group ${k.toUpperCase()}`} onClick={() => onClear(x.id, k, "keep")}>
                    <X size={13} aria-hidden="true" />
                  </button>
                </span>
              )}
              {set.map((f) => (
                <Pill key={f} id={`${base}${f}`} title={titleOf(f)} text={filterText(cube, s.c, f, rc)} tone={k} open={open === `${base}${f}`} onOpen={() => onOpen(x.id, k, f)} onClear={() => onClear(x.id, k, f)} />
              ))}
              <Pill id={`${base}more`} title={`Add a filter to group ${k.toUpperCase()}`} label={empty ? `Choose group ${k.toUpperCase()}` : "Filter"} tone={k} open={open === `${base}more`} onOpen={() => onOpen(x.id, k, "more")} />
              {n && <span className="cn">{empty ? "same cells as the bar" : `${fmtK(n[k].cells)} cells`}</span>}
            </div>
          );
        };
        return (
          <div key={x.id} className={`ct${on ? " on" : ""}${many ? " many" : ""}`} aria-current={many && on ? "true" : undefined}>
            {many && (
              <label className="cr">
                <input type="radio" name="contrast" checked={on} onChange={() => onActive(x.id)} aria-label={`Show comparison ${i + 1}`} />
                {i + 1}
              </label>
            )}
            {side("a")}
            <button type="button" className="ibtn swap" title="Swap A and B" aria-label="Swap A and B" onClick={() => onSwap(x.id)}>
              <ArrowLeftRight size={14} aria-hidden="true" />
            </button>
            {side("b")}
            <span className="cb2">{n && `${n.both ? fmt(n.both) : "no"} shared ${n.both === 1 ? "study" : "studies"}`}</span>
            <button type="button" className="ibtn" title="Remove this comparison" aria-label={`Remove comparison ${i + 1}`} onClick={() => onRemove(x.id)}>
              <X size={15} aria-hidden="true" />
            </button>
          </div>
        );
      })}
      <p className="cadd">
        {xs.length < max ? (
          <button type="button" className="lnk" onClick={onAdd}>
            <Plus size={14} aria-hidden="true" /> Add a comparison
          </button>
        ) : signedIn ? (
          <>{max} comparisons is the most at once.</>
        ) : (
          <>
            {max} comparisons without an account.{" "}
            <button type="button" className="lnk" onClick={onSignIn}>
              Sign in
            </button>{" "}
            to add more.
          </>
        )}
        <span>The filters above hold for both groups.</span>
      </p>
    </section>
  );
}
