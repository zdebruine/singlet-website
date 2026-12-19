import { useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import SNAP from "@/generated/home-contrasts.json";
import { contrastHref, type ContrastRow, type HomeContrasts } from "@/lib/home-snapshot";
import { compactCells, useNarrow } from "./Showcase";

// The comparisons that more than one study makes, a condition against its control (src/lib/home-snapshot.ts takes them ahead of time
// from the curated contrasts the search page serves). Each row is one comparison: the condition's cells to the left of the
// middle, the control's to the right, and between them the studies that make it. Pointing at a row reads it out; selecting it
// opens /search with both groups side by side.

const snap = SNAP as unknown as HomeContrasts;
const fmt = (n: number) => n.toLocaleString("en-US");
/** How many rows a screen has room for. */
export const ROWS = { wide: 14, narrow: 8 };

/** The comparisons drawn, and each side's length as a share of the longest side among them. */
export function contrastBars(rows: ContrastRow[], count: number): { row: ContrastRow; test: number; reference: number }[] {
  const shown = rows.slice(0, count);
  const most = Math.max(1, ...shown.flatMap((r) => r.cells));
  return shown.map((row) => ({ row, test: row.cells[0] / most, reference: row.cells[1] / most }));
}

export default function ContrastPairs() {
  const nav = useNavigate();
  const narrow = useNarrow();
  const [lit, setLit] = useState<string | null>(null);
  const finger = useRef(false);
  const before = useRef<string | null>(null);
  const bars = contrastBars(snap.rows, narrow ? ROWS.narrow : ROWS.wide);
  const hot = bars.find((b) => b.row.key === lit)?.row;
  const down = (e: PointerEvent) => {
    finger.current = e.pointerType === "touch";
    before.current = lit;
  };
  // a mouse reads a row on hover and opens it on click; a finger reads on the first tap and opens on the second
  const choose = (row: ContrastRow) => (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    if (finger.current && before.current !== row.key) setLit(row.key);
    else nav(contrastHref(snap, row));
  };
  const len = (share: number): CSSProperties => ({ width: `max(2px, ${(100 * share).toFixed(2)}%)` });

  return (
    <div className="vs" onPointerDownCapture={down} onPointerLeave={(e) => e.pointerType !== "touch" && setLit(null)}>
      <div className="sd-top">
        <p className="sd-read" aria-live="polite">
          {hot ? (
            <>
              <b>
                {hot.test} <i>vs</i> {hot.reference}
              </b>
              <span>
                {fmt(hot.studies)} studies · {compactCells(hot.cells[0])} cells against {compactCells(hot.cells[1])}
              </span>
              <em>Select to compare these cells.</em>
            </>
          ) : (
            <>
              <b>A condition against its control</b>
              <span>the comparisons made by the most studies</span>
              <em>
                <Link className="vs-all" to="/contrasts">
                  All {fmt(snap.recurring)} comparisons that recur
                </Link>
              </em>
            </>
          )}
        </p>
        <ul className="sd-key vs-key" aria-label="What the bars are">
          <li>
            <i />
            <span>condition</span>
          </li>
          <li>
            <i className="vs-r" />
            <span>control</span>
          </li>
          <li>
            <span>length is cells</span>
          </li>
        </ul>
      </div>
      <ol className="vs-rows" aria-label="Comparisons made by more than one study">
        {bars.map(({ row, test, reference }) => (
          <li key={row.key} className={lit && lit !== row.key ? "off" : ""}>
            <a
              href={contrastHref(snap, row)}
              onClick={choose(row)}
              onPointerEnter={(e) => e.pointerType !== "touch" && setLit(row.key)}
              onFocus={() => setLit(row.key)}
              onBlur={() => setLit(null)}
              aria-label={`${row.test} vs ${row.reference}: ${fmt(row.studies)} studies`}
            >
              <span className="vs-name vs-t">{row.test}</span>
              <span className="vs-bar vs-t">
                <i style={len(test)} />
              </span>
              <span className="vs-n">
                <b>{fmt(row.studies)}</b> studies
              </span>
              <span className="vs-bar vs-r">
                <i style={len(reference)} />
              </span>
              <span className="vs-name vs-r">{row.reference}</span>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}
