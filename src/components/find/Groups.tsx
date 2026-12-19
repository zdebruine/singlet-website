/**
 * The groups of a comparison, as lines: "A  microglial cell, brain", then "B  is A, but in Alzheimer disease". Each line carries its
 * letter in the group's color and its cells, samples and studies. A click on a line puts that group in the rail ("Filters for B");
 * the shared line sets what holds for both. The table under them follows the comparison that is chosen.
 */
import type { Cube, Recount } from "@/lib/cube";
import { describeChoices } from "@/lib/choices";
import { hasChoices, merge, type Contrast, type SideKey } from "@/lib/contrasts";
import type { Choices } from "@/lib/cube";
import type { CountedContrast } from "./Contrasts";
import { fmt } from "./parts";

export type Focus = { id: number | null; side: SideKey };

/** A group's letter, in its color. */
export function Letter({ side, className }: { side: SideKey; className?: string }) {
  return (
    <span className={`gl g${side}${className ? ` ${className}` : ""}`} aria-hidden="true">
      {side.toUpperCase()}
    </span>
  );
}

const words = (cube: Cube, c: Choices, rc?: Recount) => describeChoices(cube, c, 2, rc).join(" · ");

interface Props {
  cube: Cube;
  shared: Choices;
  xs: Contrast[];
  counts: Map<number, CountedContrast>;
  active: number;
  focus: Focus;
  max: number;
  signedIn: boolean;
  onFocus: (f: Focus) => void;
  onSwap: (id: number) => void;
  onRemove: (id: number) => void;
  onAdd: () => void;
  onSignIn: () => void;
}

export function Groups({ cube, shared, xs, counts, active, focus, max, signedIn, onFocus, onSwap, onRemove, onAdd, onSignIn }: Props) {
  if (!xs.length) return null;
  const many = xs.length > 1;
  const both = words(cube, shared);
  return (
    <section className="grs" aria-label="Groups">
      <div className="grh">
        <span>Groups</span>
        <span className="r">Cells</span>
        <span className="r">Samples</span>
        <span className="r">Studies</span>
        <span />
      </div>
      <button type="button" className={`gr shared${focus.id === null ? " on" : ""}`} aria-pressed={focus.id === null} title={both || undefined} onClick={() => onFocus({ id: null, side: "a" })}>
        <span className="gl" aria-hidden="true" />
        <span className="gd">
          <span className="gw">Both groups:</span> {both ? "as read above" : "every cell"}
        </span>
        <span className="r" />
        <span className="r" />
        <span className="r" />
        <span className="act">{focus.id === null ? "editing" : "edit"}</span>
      </button>
      {xs.map((x, i) => {
        const n = counts.get(x.id);
        const own = (k: SideKey) => (x[k].name ? x[k].name! : words(cube, x[k].c));
        const line = (k: SideKey) => {
          const on = focus.id === x.id && focus.side === k;
          const a = own("a");
          const text =
            k === "a"
              ? a || "every cell of both"
              : !hasChoices(x.a.c) && !x.a.name
                ? `is A, but ${own("b") || "the same"}`
                : own("b") || "every cell of both";
          const t = n?.[k];
          return (
            <button key={k} type="button" className={`gr${on ? " on" : ""}${x.id === active ? "" : " dim"}`} aria-pressed={on} title={words(cube, merge(shared, x[k].c))} onClick={() => onFocus({ id: x.id, side: k })}>
              <Letter side={k} />
              <span className="gd">{text}</span>
              <span className="r">{t ? fmt(t.cells) : "…"}</span>
              <span className="r">{t ? fmt(t.samples) : ""}</span>
              <span className="r">{t ? fmt(t.studies) : ""}</span>
              <span className="act">{on ? "editing" : "edit"}</span>
            </button>
          );
        };
        const n2 = counts.get(x.id);
        return (
          <div key={x.id} className={`gp${x.id === active && many ? " cur" : ""}`}>
            {many && <p className="gpn">Comparison {i + 1}</p>}
            {line("a")}
            {line("b")}
            <p className="gpf">
              {n2 && <span>{n2.both ? `${fmt(n2.both)} ${n2.both === 1 ? "study holds" : "studies hold"} both groups` : "No study holds both groups"}</span>}
              <button type="button" className="lnk" onClick={() => onSwap(x.id)}>
                Swap A and B
              </button>
              <button type="button" className="lnk" onClick={() => onRemove(x.id)}>
                Remove{many ? " this comparison" : " the comparison"}
              </button>
            </p>
          </div>
        );
      })}
      <p className="gpf">
        {xs.length < max ? (
          <button type="button" className="lnk" onClick={onAdd}>
            Add a comparison
          </button>
        ) : signedIn ? (
          <span>{max} comparisons is the most at once.</span>
        ) : (
          <span>
            {max} comparisons without an account.{" "}
            <button type="button" className="lnk" onClick={onSignIn}>
              Sign in
            </button>{" "}
            to add more.
          </span>
        )}
      </p>
    </section>
  );
}
