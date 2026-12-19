import { useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import SNAP from "@/generated/home-snapshot.json";
import type { HomeSnapshot } from "@/lib/home-snapshot";
import { compactCells, share } from "./Showcase";

// The donors' ages by the sex called from each cell's own reads, drawn as a population pyramid: the oldest at the top, female cells
// to the left and male cells to the right. Counted at build (src/lib/home-snapshot.ts) from the atlas the search page loads; only
// cells whose donor has a stated age are in it. Hovering a bar reads it out; a click asks /search for those cells.

const life = (SNAP as unknown as HomeSnapshot).life;
type Sex = "female" | "male";
type Bin = HomeSnapshot["life"]["bins"][number];

/** The address that asks the search page for one bar: a sex, and the ages the bar covers. */
export function barHref(b: Bin, sex: Sex): string {
  const hi = b.hi >= 200 ? 200 : b.hi - 0.0001;
  const p = new URLSearchParams({ f: "1", sex, age: `${b.lo}_${hi}`, no_age: "0" });
  p.set("q", b.hi <= 0 ? `${sex} cells from before birth` : b.hi >= 200 ? `${sex} cells from donors aged ${b.lo} and over` : `${sex} cells from donors aged ${b.lo} to ${b.hi - 1}`);
  return `/search?${p}`;
}

export default function LifePyramid() {
  const [hot, setHot] = useState<{ k: number; sex: Sex } | null>(null);
  // ages nobody in the atlas has are not drawn at the ends
  let bins = life.bins;
  while (bins.length && !(bins[0].female + bins[0].male)) bins = bins.slice(1);
  while (bins.length && !(bins[bins.length - 1].female + bins[bins.length - 1].male)) bins = bins.slice(0, -1);
  const max = Math.max(1, ...bins.flatMap((b) => [b.female, b.male]));
  const rows = [...bins].reverse();
  const at = hot ? bins[hot.k] : null;
  const bar = (b: Bin, k: number, sex: Sex) => (
    <Link
      to={barHref(b, sex)}
      className={`lp-bar ${sex}${hot ? (hot.k === k && hot.sex === sex ? " on" : " off") : ""}`}
      style={{ "--v": b[sex] / max } as CSSProperties}
      aria-label={`${sex}, ${b.label} years: ${compactCells(b[sex])} cells`}
      onPointerEnter={(e) => e.pointerType !== "touch" && setHot({ k, sex })}
      onFocus={() => setHot({ k, sex })}
      onBlur={() => setHot(null)}
    >
      <i />
      <em>{compactCells(b[sex])}</em>
    </Link>
  );
  return (
    <div className="lp" onPointerLeave={() => setHot(null)}>
      <p className="lp-read" aria-live="polite">
        {at && hot ? (
          <>
            <b>
              {hot.sex}, {at.label}
              {at.hi > 0 ? " years" : ""}
            </b>
            <span>
              {compactCells(at[hot.sex])} cells · {share(at[hot.sex], life.known)} of the cells with a stated age
            </span>
          </>
        ) : (
          <span>
            {compactCells(life.known)} cells with a stated age, of {compactCells(life.cells)}
          </span>
        )}
      </p>
      <div className="lp-head" aria-hidden="true">
        <span>female</span>
        <span>age</span>
        <span>male</span>
      </div>
      <ol className="lp-rows" aria-label="Cells by donor age and sex, oldest first">
        {rows.map((b) => {
          const k = bins.indexOf(b);
          return (
            <li key={b.label}>
              {bar(b, k, "female")}
              <span className="lp-age">{b.label}</span>
              {bar(b, k, "male")}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
