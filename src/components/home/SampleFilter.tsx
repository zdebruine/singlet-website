import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { allKept, Checks, count, DIMS, keepAll, linkParams, type DimKey, type Kept } from "./table";

// The atlas's samples under five linked controls: the donors' ages as a histogram, and the called sex, the called ancestry, the
// sample's source and whether it held cells or nuclei as lists. Everything starts kept. Leaving a value out narrows the samples,
// and every number is counted again from the one table of samples (./table.tsx), so each is a true joint count.

const KEYS: DimKey[] = ["age", "sex", "anc", "src", "susp"];
const LISTS: DimKey[] = ["sex", "anc", "src", "susp"];
const fmt = (n: number) => n.toLocaleString("en-US");
/** The ages some sample has, as places in the age control (place 0 is "not stated"). */
const BINS = (() => {
  const seen = new Set(DIMS.age.of);
  return DIMS.age.options.map((_, j) => j).filter((j) => j > 0 && seen.has(j));
})();

export default function SampleFilter({ onCount }: { onCount: (n: number | null) => void }) {
  const [kept, setKept] = useState<Kept>(keepAll);
  const res = useMemo(() => count(kept, KEYS), [kept]);
  const whole = allKept(kept, KEYS);
  useEffect(() => onCount(whole ? null : res.n), [whole, res.n, onCount]);
  const set = (k: DimKey) => (next: boolean[]) => setKept((c) => ({ ...c, [k]: next }));
  const top = Math.max(1, ...BINS.map((j) => res.per.age[j]));
  const stated = BINS.reduce((a, j) => a + (kept.age[j] ? res.per.age[j] : 0), 0);
  return (
    <div className="sf">
      <div className="sf-hist">
        <p className="sf-t">
          Donor age, in years
          <span>{fmt(stated)} samples with a stated age in this selection</span>
        </p>
        <ol className="sf-bars" aria-label="Samples by donor age. Select a bar to leave that age out or bring it back.">
          {BINS.map((j) => (
            <li key={j}>
              <button
                type="button"
                className={kept.age[j] ? "" : "off"}
                aria-pressed={kept.age[j]}
                aria-label={`${DIMS.age.options[j].label} years: ${fmt(res.per.age[j])} samples`}
                onClick={() => set("age")(kept.age.map((v, i) => (i === j ? !v : v)))}
              >
                <em>{fmt(res.per.age[j])}</em>
                <i style={{ height: `${(100 * res.per.age[j]) / top}%` }} />
                <span>{DIMS.age.options[j].label}</span>
              </button>
            </li>
          ))}
        </ol>
        <label className={`sf-none${kept.age[0] ? "" : " off"}`}>
          <input type="checkbox" checked={kept.age[0]} onChange={() => set("age")(kept.age.map((v, i) => (i === 0 ? !v : v)))} />
          <span>Samples with no stated age</span>
          <em>{fmt(res.per.age[0])}</em>
        </label>
        <p className="hm-act">
          {res.n > 0 ? (
            <Link to={`/search?${linkParams(kept, KEYS)}`} className="hm-do">
              Search these cells
            </Link>
          ) : (
            <span className="hm-do off">No sample has all of these</span>
          )}
          {!whole && (
            <button type="button" className="lnk" onClick={() => setKept(keepAll())}>
              Select everything
            </button>
          )}
        </p>
      </div>
      <div className="sf-lists">
        {LISTS.map((k) => (
          <Checks key={k} dim={DIMS[k]} kept={kept[k]} counts={res.per[k]} unit="samples" onChange={set(k)} />
        ))}
      </div>
    </div>
  );
}
